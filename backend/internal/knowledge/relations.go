package knowledge

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/llmclient"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
)

var (
	relLim   = httpx.NewLimiter(3, 10)  // 每用户 3/分钟（仅缓存未命中时计）
	relDaily = httpx.NewDailyQuota(120) // 每用户 120/天
)

var relLabels = map[string]string{
	"synonym":         "近义",
	"antonym":         "反义",
	"confusable":      "易混",
	"topic":           "同主题",
	"similar":         "相似",
	"contrast":        "对比",
	"same_connection": "接续相同",
	"prerequisite":    "前提",
}

var wordRels = map[string]bool{"synonym": true, "antonym": true, "confusable": true, "topic": true}
var grammarRels = map[string]bool{"similar": true, "contrast": true, "same_connection": true, "prerequisite": true, "confusable": true}

type targetMeta struct {
	Type      string      `json:"type"`
	Key       string      `json:"key"`
	Title     string      `json:"title"`
	Reading   string      `json:"reading,omitempty"`
	POS       string      `json:"pos,omitempty"`
	Meaning   string      `json:"meaning,omitempty"`
	Formation string      `json:"formation,omitempty"`
	DictID    int64       `json:"dict_entry_id,omitempty"`
	Origin    *originInfo `json:"origin,omitempty"`
}

type relItem struct {
	ID        string      `json:"id"`
	Rel       string      `json:"rel"`
	Label     string      `json:"label"`
	Direction string      `json:"direction"`
	Reason    string      `json:"reason"`
	Evidence  any         `json:"evidence,omitempty"`
	Target    *targetMeta `json:"target"`
}

type llmLink struct {
	Rel           string `json:"rel"`
	Target        string `json:"target"`
	TargetReading string `json:"target_reading"`
	Reason        string `json:"reason"`
	ExampleJP     string `json:"example_jp"`
	ExampleZH     string `json:"example_zh"`
}

func clipRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n]) + "…"
}

func linkID(srcType, srcKey, dstType, dstKey, rel string) string {
	sum := md5.Sum([]byte(srcType + "\x1f" + srcKey + "\x1f" + dstType + "\x1f" + dstKey + "\x1f" + rel))
	return "kl-" + hex.EncodeToString(sum[:])
}

func (h *Handler) resolveWordTarget(ctx context.Context, uid, target, reading string) *targetMeta {
	target = strings.TrimSpace(target)
	if target == "" {
		return nil
	}
	var surface, rd, pos, meaning string
	err := h.pool.QueryRow(ctx, `
		SELECT surface, COALESCE(reading, ''), COALESCE(pos, ''), COALESCE(meaning, '')
		FROM word
		WHERE user_id = $1 AND surface = $2
		ORDER BY (COALESCE(reading, '') = $3) DESC, length(COALESCE(reading,'')) LIMIT 1`, uid, target, reading).
		Scan(&surface, &rd, &pos, &meaning)
	if err != nil {
		err = h.pool.QueryRow(ctx, `
			SELECT word, COALESCE(reading, ''), COALESCE(pos, ''), COALESCE(meaning, '')
			FROM video_word
			WHERE word = $1
			ORDER BY (COALESCE(reading, '') = $2) DESC, cnt DESC LIMIT 1`, target, reading).
			Scan(&surface, &rd, &pos, &meaning)
	}
	if err == nil {
		return &targetMeta{
			Type: "word", Key: wordKey(surface, rd), Title: surface, Reading: rd,
			POS: pos, Meaning: meaning, Origin: h.lookupOrigin(ctx, surface, rd),
		}
	}
	// 教材/影视本里没有，但词典真实收录的常用词也允许作为关联目标（点击走查词）。
	var entryID int64
	err = h.pool.QueryRow(ctx, `
		SELECT de.id FROM dict_form f JOIN dict_entry de ON de.id = f.entry_id
		WHERE f.form = $1 ORDER BY f.common DESC, de.common DESC LIMIT 1`, target).Scan(&entryID)
	if err != nil {
		return nil
	}
	return h.resolveDictTarget(ctx, entryID)
}

func (h *Handler) resolveDictTarget(ctx context.Context, entryID int64) *targetMeta {
	var form, reading, zh string
	err := h.pool.QueryRow(ctx, `
		SELECT f.form,
		       COALESCE((SELECT f2.form FROM dict_form f2
		                 WHERE f2.entry_id = $1 AND f2.kind = 'r'
		                   AND f2.form ~ '^[ぁ-ゖァ-ヺー・]+$'
		                 ORDER BY f2.common DESC LIMIT 1), ''),
		       COALESCE(z.payload->'senses'->0->'zh'->>0, '')
		FROM dict_form f
		JOIN dict_entry de ON de.id = f.entry_id
		LEFT JOIN dict_zh z ON z.entry_id = de.id
		WHERE de.id = $1
		ORDER BY (f.kind = 'k') DESC, f.common DESC
		LIMIT 1`, entryID).Scan(&form, &reading, &zh)
	if err != nil {
		return nil
	}
	return &targetMeta{
		Type: "word", Key: fmt.Sprintf("dict:%d", entryID), Title: form, Reading: reading,
		Meaning: zh, DictID: entryID,
	}
}

func (h *Handler) resolveGrammarTarget(ctx context.Context, target string) *targetMeta {
	target = strings.TrimSpace(target)
	if target == "" {
		return nil
	}
	var pattern, formation, body string
	err := h.pool.QueryRow(ctx, `
		SELECT pattern, COALESCE(formation, ''),
		       COALESCE((SELECT string_agg(e->>'text', E'\n\n') FROM jsonb_array_elements(body) e WHERE e ? 'text'), '')
		FROM grammar_point
		WHERE pattern = $1 OR replace(pattern, '～', '') = replace($1, '～', '')
		ORDER BY (pattern = $1) DESC LIMIT 1`, target).
		Scan(&pattern, &formation, &body)
	if err != nil {
		var explanation string
		err = h.pool.QueryRow(ctx, `
			SELECT pattern, COALESCE(explanation, '')
			FROM video_grammar
			WHERE pattern = $1 OR replace(pattern, '～', '') = replace($1, '～', '')
			ORDER BY (pattern = $1) DESC, episode_id LIMIT 1`, target).
			Scan(&pattern, &explanation)
		if err != nil {
			return nil
		}
		body = explanation
	}
	return &targetMeta{
		Type: "grammar", Key: pattern, Title: pattern,
		Formation: formation, Meaning: clipRunes(body, 100),
	}
}

func (h *Handler) sourceInfo(ctx context.Context, uid, typ, key string) (string, string, string, string, string, bool) {
	if typ == "grammar" {
		pattern := key
		var formation, body string
		err := h.pool.QueryRow(ctx, `
			SELECT pattern, COALESCE(formation, ''),
			       COALESCE((SELECT string_agg(e->>'text', E'\n\n') FROM jsonb_array_elements(body) e WHERE e ? 'text'), '')
			FROM grammar_point
			WHERE pattern = $1 OR replace(pattern, '～', '') = replace($1, '～', '')
			ORDER BY (pattern = $1) DESC LIMIT 1`, pattern).
			Scan(&pattern, &formation, &body)
		if err != nil {
			var explanation string
			if h.pool.QueryRow(ctx, `SELECT pattern, COALESCE(explanation, '') FROM video_grammar WHERE pattern = $1 ORDER BY episode_id LIMIT 1`, pattern).Scan(&pattern, &explanation) != nil {
				return "", "", "", "", "", false
			}
			body = explanation
		}
		return "grammar", pattern, formation, clipRunes(body, 300), "", true
	}
	surface, reading := key, ""
	if i := strings.Index(key, "|"); i >= 0 {
		surface, reading = key[:i], key[i+1:]
	}
	var pos, meaning string
	err := h.pool.QueryRow(ctx, `
		SELECT COALESCE(pos, ''), COALESCE(meaning, '')
		FROM word WHERE user_id = $1 AND surface = $2 AND ($3 = '' OR COALESCE(reading, '') = $3)
		ORDER BY (COALESCE(reading, '') = $3) DESC LIMIT 1`, uid, surface, reading).
		Scan(&pos, &meaning)
	if err != nil {
		if h.pool.QueryRow(ctx, `SELECT COALESCE(pos, ''), COALESCE(meaning, '') FROM video_word WHERE word = $1 AND ($2 = '' OR COALESCE(reading, '') = $2) ORDER BY cnt DESC LIMIT 1`, surface, reading).Scan(&pos, &meaning) != nil {
			return "", "", "", "", "", false
		}
	}
	origin := ""
	if o := h.lookupOrigin(ctx, surface, reading); o != nil {
		origin = o.Origin
	}
	return "word", surface, pos, meaning, origin, true
}

func (h *Handler) grammarCatalog(ctx context.Context) string {
	rows, err := h.pool.Query(ctx, `
		SELECT pattern FROM (
			SELECT pattern FROM grammar_point
			UNION
			SELECT pattern FROM video_grammar
		) t
		WHERE length(pattern) <= 32
		GROUP BY pattern
		ORDER BY min(length(pattern)), pattern
		LIMIT 500`)
	if err != nil {
		return ""
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var p string
		if rows.Scan(&p) == nil && p != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, "、")
}

func (h *Handler) generateLinks(ctx context.Context, uid, typ, key string) ([]relItem, int, int, error) {
	st, surface, pos, meaning, extra, ok := h.sourceInfo(ctx, uid, typ, key)
	if !ok {
		return nil, 0, 0, fmt.Errorf("知识点不存在")
	}
	var prompt string
	if st == "grammar" {
		catalog := h.grammarCatalog(ctx)
		prompt = fmt.Sprintf(`你是日语学习助手。给定一个日语语法点，请给出与它相关的知识点，帮助中文学习者建立语法网络。
目标语法：%s
接续：%s
说明：%s
可选目标清单（target 必须从以下清单里原样复制，不能改写、不能编造；没有合适的就不输出该条）：
%s
要求：
1. rel 只能是 similar（相似语法）、contrast（对比/相反用法）、same_connection（接续相同）、prerequisite（目标语法是当前语法的前置知识）、confusable（容易混淆）；
2. target 只能从上面的清单里选，原样复制，不要输出清单外的词或中文；
3. reason 用 20~60 字中文讲清区别或联系，零基础能懂；
4. 可选给 example_jp / example_zh（≤35 字），不确定就留空；
5. 最多 5 条，不要重复，不要当前语法本身。
只输出 JSON：{"links":[{"rel":"similar","target":"...","reason":"...","example_jp":"...","example_zh":"..."}]}`,
			surface, pos, meaning, catalog)
	} else {
		prompt = fmt.Sprintf(`你是日语学习助手。给定一个日语词，请给出与它相关的日语词，帮助中文学习者建立词汇网络。
目标词：%s（%s） %s %s %s
要求：
1. rel 只能是 synonym（近义）、antonym（反义）、confusable（同音/同汉字/形近/用法易混）、topic（同主题/同场景）；
2. target 必须是日语常用词（辞书形），给 target_reading（平假名，片假名词可用片假名）；
3. reason 用 20~60 字中文讲清联系或区别；可选 example_jp / example_zh（≤35 字），不确定就留空；
4. 最多 6 条，排除目标词本身及活用形、人名地名、中文词；
只输出 JSON：{"links":[{"rel":"synonym","target":"...","target_reading":"...","reason":"...","example_jp":"...","example_zh":"..."}]}`,
			surface, key, pos, meaning, extra)
	}

	raw, pt, ct, err := h.client.ChatJSON(ctx, prompt)
	if err != nil {
		return nil, 0, 0, err
	}
	var parsed struct {
		Links []llmLink `json:"links"`
	}
	if err := json.Unmarshal([]byte(llmclient.ExtractJSON(raw)), &parsed); err != nil {
		return nil, pt, ct, fmt.Errorf("关联结果解析失败: %w", err)
	}

	out := []relItem{}
	seen := map[string]bool{}
	for _, l := range parsed.Links {
		rel := strings.TrimSpace(l.Rel)
		if st == "word" && !wordRels[rel] {
			continue
		}
		if st == "grammar" && !grammarRels[rel] {
			continue
		}
		reason := strings.TrimSpace(l.Reason)
		if utf8.RuneCountInString(reason) < 6 || utf8.RuneCountInString(reason) > 160 {
			continue
		}
		var target *targetMeta
		if st == "grammar" {
			target = h.resolveGrammarTarget(ctx, l.Target)
		} else {
			target = h.resolveWordTarget(ctx, uid, l.Target, l.TargetReading)
		}
		if target == nil || target.Key == key || seen[target.Key+"|"+rel] {
			continue
		}
		seen[target.Key+"|"+rel] = true

		evidence := map[string]any{}
		if strings.TrimSpace(l.ExampleJP) != "" && strings.TrimSpace(l.ExampleZH) != "" &&
			utf8.RuneCountInString(l.ExampleJP) <= 80 && utf8.RuneCountInString(l.ExampleZH) <= 80 {
			evidence["jp"] = l.ExampleJP
			evidence["zh"] = l.ExampleZH
			evidence["source"] = "llm"
		}
		srcType, srcKey, dstType, dstKey := typ, key, target.Type, target.Key
		if rel != "prerequisite" && srcKey > dstKey {
			srcType, srcKey, dstType, dstKey = dstType, dstKey, srcType, srcKey
		}
		out = append(out, relItem{
			ID: linkID(srcType, srcKey, dstType, dstKey, rel), Rel: rel, Label: relLabels[rel],
			Reason: reason, Evidence: evidence, Target: target, Direction: "out",
		})
	}
	if len(out) > 6 {
		out = out[:6]
	}
	return out, pt, ct, nil
}

// Relations GET /knowledge/relations?type=word|grammar&key=...
func (h *Handler) Relations(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	typ := r.URL.Query().Get("type")
	key := r.URL.Query().Get("key")
	if key == "" || (typ != "word" && typ != "grammar") {
		httpx.Err(w, httpx.BadRequest("BAD_REQUEST", "缺少知识点"))
		return
	}
	ctx := r.Context()

	var generatedCount int
	genErr := h.pool.QueryRow(ctx, `SELECT count FROM knowledge_link_gen WHERE node_type=$1 AND node_key=$2`, typ, key).Scan(&generatedCount)
	cached := genErr == nil
	if !cached {
		if h.client == nil || !relLim.Allow(uid) || !relDaily.Allow(uid) {
			httpx.Err(w, httpx.NewError(http.StatusTooManyRequests, "QUOTA", "关联请求过于频繁，请稍后再试（每日上限 120 次）"))
			return
		}
		start := time.Now()
		items, pt, ct, err := h.generateLinks(ctx, uid, typ, key)
		if err != nil {
			httpx.Err(w, httpx.BadGateway("关联生成失败: "+err.Error()))
			return
		}
		for _, it := range items {
			var ev []byte
			if it.Evidence != nil {
				ev, _ = json.Marshal(it.Evidence)
			}
			srcType, srcKey, dstType, dstKey := typ, key, it.Target.Type, it.Target.Key
			if it.Rel != "prerequisite" && srcKey > dstKey {
				srcType, srcKey, dstType, dstKey = dstType, dstKey, srcType, srcKey
			}
			_, _ = h.pool.Exec(ctx, `
				INSERT INTO knowledge_link (id, src_type, src_key, dst_type, dst_key, rel, reason, confidence, evidence, source, status)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'llm','active')
				ON CONFLICT DO NOTHING`,
				linkID(srcType, srcKey, dstType, dstKey, it.Rel), srcType, srcKey, dstType, dstKey, it.Rel,
				it.Reason, 0.75, ev)
		}
		_, _ = h.pool.Exec(ctx, `
			INSERT INTO knowledge_link_gen (node_type,node_key,model,count,generated_at)
			VALUES ($1,$2,$3,$4,now())
			ON CONFLICT (node_type,node_key) DO UPDATE SET count=EXCLUDED.count, model=EXCLUDED.model, generated_at=now()`,
			typ, key, "auto", len(items))
		_, _ = h.pool.Exec(ctx, `
			INSERT INTO llm_call_log (id, user_id, lesson_id, model, prompt_tokens, output_tokens, duration_ms)
			VALUES ($1, $2, NULL, $3, $4, $5, $6)`,
			ulid.MustNew(), uid, "knowledge_link", pt, ct, time.Since(start).Milliseconds())
	}

	rows, err := h.pool.Query(ctx, `
		SELECT id, src_type, src_key, dst_type, dst_key, rel, reason, evidence
		FROM knowledge_link
		WHERE status='active' AND ((src_type=$1 AND src_key=$2) OR (dst_type=$1 AND dst_key=$2))
		ORDER BY updated_at DESC`, typ, key)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	// 先读完并释放连接，避免解析目标时再占用一条连接。
	type node struct{ typ, key string }
	type relationRow struct {
		src, dst        node
		id, rel, reason string
		evidence        []byte
	}
	var links []relationRow
	for rows.Next() {
		var link relationRow
		if err := rows.Scan(&link.id, &link.src.typ, &link.src.key, &link.dst.typ, &link.dst.key,
			&link.rel, &link.reason, &link.evidence); err != nil {
			rows.Close()
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		links = append(links, link)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}

	items := make([]relItem, 0, len(links))
	resolved := make(map[node]*targetMeta)
	for _, link := range links {
		other, direction := link.src, "in"
		if link.src.typ == typ && link.src.key == key {
			other, direction = link.dst, "out"
		}
		target := resolved[other]
		if target == nil {
			switch {
			case other.typ == "grammar":
				target = h.resolveGrammarTarget(ctx, other.key)
			case strings.HasPrefix(other.key, "dict:"):
				var id int64
				if _, e := fmt.Sscanf(other.key, "dict:%d", &id); e == nil {
					target = h.resolveDictTarget(ctx, id)
				}
			default:
				s, rd, _ := strings.Cut(other.key, "|")
				target = h.resolveWordTarget(ctx, uid, s, rd)
			}
			if target == nil {
				continue
			}
			resolved[other] = target
		}
		label := relLabels[link.rel]
		if link.rel == "prerequisite" && direction == "in" {
			label = "进阶"
		}
		var ev any
		if len(link.evidence) > 0 {
			_ = json.Unmarshal(link.evidence, &ev)
		}
		items = append(items, relItem{
			ID: link.id, Rel: link.rel, Label: label, Direction: direction, Reason: link.reason, Evidence: ev, Target: target,
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items": items, "generated": true, "cached": cached,
	})
}

// HideRelation POST /knowledge/relations/hide {"id":"..."}
func (h *Handler) HideRelation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || strings.TrimSpace(req.ID) == "" {
		httpx.Err(w, httpx.BadRequest("BAD_REQUEST", "缺少关联 ID"))
		return
	}
	_, _ = h.pool.Exec(r.Context(), `UPDATE knowledge_link SET status='hidden', updated_at=now() WHERE id=$1`, req.ID)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}
