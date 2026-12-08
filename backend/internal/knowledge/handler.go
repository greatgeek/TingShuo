// 知识关联页骨架：跨词/语法搜索 + 出现于课次、生词本、影视本的索引。
// 关系边（AI 关联）后续接入；本包先提供可用的导航数据。
package knowledge

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strings"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/llmclient"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	pool   *pgxpool.Pool
	client *llmclient.Client
}

func NewHandler(pool *pgxpool.Pool) *Handler {
	model := os.Getenv("KNOWLEDGE_LLM_MODEL")
	if model == "" {
		model = "MiniMax-M4"
	}
	return &Handler{
		pool: pool,
		client: llmclient.New(
			os.Getenv("LLM_BASE_URL"), os.Getenv("LLM_API_KEY"), model),
	}
}

type searchWord struct {
	Type    string `json:"type"`
	Key     string `json:"key"`
	Title   string `json:"title"`
	Reading string `json:"reading"`
	Sub     string `json:"sub"`
}

type searchGrammar struct {
	Type  string `json:"type"`
	Key   string `json:"key"`
	Title string `json:"title"`
	Sub   string `json:"sub"`
}

func wordKey(surface, reading string) string { return surface + "|" + reading }

func normPattern(p string) string {
	p = strings.ReplaceAll(p, "～", "")
	p = strings.ReplaceAll(p, "~", "")
	p = strings.ReplaceAll(p, " ", "")
	p = strings.ReplaceAll(p, "　", "")
	return strings.TrimSpace(p)
}

// Search GET /knowledge/search?q=
func (h *Handler) Search(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || len([]rune(q)) > 50 {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"words": []any{}, "grammar": []any{}})
		return
	}
	like := "%" + q + "%"
	prefix := q + "%"
	ctx := r.Context()

	words := []searchWord{}
	seen := map[string]bool{}
	addWord := func(surface, reading, pos, meaning string) {
		k := wordKey(surface, reading)
		lk := strings.ToLower(k)
		if surface == "" || seen[lk] || len(words) >= 8 {
			return
		}
		seen[lk] = true
		sub := strings.TrimSpace(strings.Join([]string{pos, meaning}, " "))
		words = append(words, searchWord{Type: "word", Key: k, Title: surface, Reading: reading, Sub: sub})
	}

	rows, err := h.pool.Query(ctx, `
		SELECT surface, COALESCE(reading, ''), COALESCE(pos, ''), COALESCE(meaning, '')
		FROM word
		WHERE user_id = $1
		  AND (surface ILIKE $2 OR reading ILIKE $2 OR meaning ILIKE $2)
		ORDER BY (surface ILIKE $3) DESC, length(surface), surface
		LIMIT 12`, uid, like, prefix)
	if err == nil {
		for rows.Next() {
			var surface, reading, pos, meaning string
			if rows.Scan(&surface, &reading, &pos, &meaning) == nil {
				addWord(surface, reading, pos, meaning)
			}
		}
		rows.Close()
	}
	if len(words) < 8 {
		rows, err = h.pool.Query(ctx, `
			SELECT word, COALESCE(reading, ''), COALESCE(pos, ''), COALESCE(meaning, '')
			FROM video_word
			WHERE word ILIKE $1 OR reading ILIKE $1 OR meaning ILIKE $1
			ORDER BY cnt DESC, length(word), word
			LIMIT 12`, like)
		if err == nil {
			for rows.Next() {
				var surface, reading, pos, meaning string
				if rows.Scan(&surface, &reading, &pos, &meaning) == nil {
					addWord(surface, reading, pos, meaning)
				}
			}
			rows.Close()
		}
	}

	grammar := []searchGrammar{}
	gseen := map[string]bool{}
	addGrammar := func(pattern, sub string) {
		if pattern == "" || gseen[normPattern(pattern)] || len(grammar) >= 8 {
			return
		}
		gseen[normPattern(pattern)] = true
		grammar = append(grammar, searchGrammar{Type: "grammar", Key: pattern, Title: pattern, Sub: sub})
	}
	rows, err = h.pool.Query(ctx, `
		SELECT pattern, COALESCE(formation, ''),
		       COALESCE((SELECT string_agg(e->>'text', E'\n\n')
		                 FROM jsonb_array_elements(body) e WHERE e ? 'text'), '')
		FROM grammar_point
		WHERE pattern ILIKE $1 OR body::text ILIKE $1
		ORDER BY (pattern ILIKE $2) DESC, lesson_no, seq
		LIMIT 12`, like, prefix)
	if err == nil {
		for rows.Next() {
			var pattern, formation, body string
			if rows.Scan(&pattern, &formation, &body) == nil {
				sub := formation
				if sub == "" {
					sub = body
				}
				if len([]rune(sub)) > 60 {
					sub = string([]rune(sub)[:60])
				}
				addGrammar(pattern, sub)
			}
		}
		rows.Close()
	}
	if len(grammar) < 8 {
		rows, err = h.pool.Query(ctx, `
			SELECT DISTINCT ON (pattern) pattern, COALESCE(explanation, '')
			FROM video_grammar
			WHERE pattern ILIKE $1 OR explanation ILIKE $1
			ORDER BY pattern, episode_id
			LIMIT 12`, like)
		if err == nil {
			for rows.Next() {
				var pattern, explanation string
				if rows.Scan(&pattern, &explanation) == nil {
					if len([]rune(explanation)) > 60 {
						explanation = string([]rune(explanation)[:60])
					}
					addGrammar(pattern, explanation)
				}
			}
			rows.Close()
		}
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"words": words, "grammar": grammar})
}

type videoApp struct {
	EpisodeID   string `json:"episode_id"`
	Title       string `json:"title"`
	Seq         int    `json:"seq"`
	Text        string `json:"text"`
	Translation string `json:"translation"`
	ClipURL     string `json:"clip_url"`
	StartMS     int    `json:"start_ms"`
}

type dirApp struct {
	Notebook string `json:"notebook"`
	Dir      string `json:"dir"`
}

type lessonApp struct {
	ID   string `json:"id"`
	Date string `json:"date"`
}

type exampleApp struct {
	Pattern     string          `json:"pattern"`
	Book        string          `json:"book"`
	LessonNo    int             `json:"lesson_no"`
	Text        string          `json:"text"`
	Translation string          `json:"translation"`
	Ruby        json.RawMessage `json:"ruby_tokens"`
}

type originInfo struct {
	Surface   string `json:"surface"`
	Reading   string `json:"reading"`
	Lang      string `json:"lang"`
	LangLabel string `json:"lang_label"`
	Origin    string `json:"origin"`
	Kind      string `json:"kind"`
	Note      string `json:"note"`
}

func (h *Handler) lookupOrigin(ctx context.Context, surface, reading string) *originInfo {
	var o originInfo
	err := h.pool.QueryRow(ctx, `
		SELECT surface, reading, lang, lang_label, origin, kind, note
		FROM word_origin
		WHERE surface = $1
		ORDER BY (reading = $2) DESC, (reading = '') DESC
		LIMIT 1`, surface, reading).
		Scan(&o.Surface, &o.Reading, &o.Lang, &o.LangLabel, &o.Origin, &o.Kind, &o.Note)
	if err != nil {
		return nil
	}
	return &o
}

// Node GET /knowledge/node?type=word|grammar&key=...
func (h *Handler) Node(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	typ := r.URL.Query().Get("type")
	key := r.URL.Query().Get("key")
	if key == "" {
		httpx.Err(w, httpx.BadRequest("BAD_REQUEST", "缺少知识点"))
		return
	}
	if typ == "grammar" {
		h.nodeGrammar(w, r, key)
		return
	}
	h.nodeWord(w, r, uid, key)
}

func (h *Handler) nodeWord(w http.ResponseWriter, r *http.Request, uid, key string) {
	ctx := r.Context()
	surface, reading := key, ""
	if i := strings.Index(key, "|"); i >= 0 {
		surface, reading = key[:i], key[i+1:]
	}
	if surface == "" {
		httpx.Err(w, httpx.BadRequest("BAD_REQUEST", "词条为空"))
		return
	}

	meta := struct {
		Surface string
		Reading string
		Pos     string
		Meaning string
	}{Surface: surface, Reading: reading}
	err := h.pool.QueryRow(ctx, `
		SELECT surface, COALESCE(reading, ''), COALESCE(pos, ''), COALESCE(meaning, '')
		FROM word
		WHERE user_id = $1 AND surface = $2 AND ($3 = '' OR COALESCE(reading, '') = $3)
		LIMIT 1`, uid, surface, reading).
		Scan(&meta.Surface, &meta.Reading, &meta.Pos, &meta.Meaning)
	if err != nil {
		err = h.pool.QueryRow(ctx, `
			SELECT word, COALESCE(reading, ''), COALESCE(pos, ''), COALESCE(meaning, '')
			FROM video_word
			WHERE word = $1 AND ($2 = '' OR COALESCE(reading, '') = $2)
			ORDER BY cnt DESC LIMIT 1`, surface, reading).
			Scan(&meta.Surface, &meta.Reading, &meta.Pos, &meta.Meaning)
	}
	if err != nil {
		var o originInfo
		if e := h.pool.QueryRow(ctx, `
			SELECT surface, reading, lang, lang_label, origin, kind, note
			FROM word_origin WHERE surface = $1
			ORDER BY (reading = $2) DESC, (reading = '') DESC LIMIT 1`, surface, reading).
			Scan(&o.Surface, &o.Reading, &o.Lang, &o.LangLabel, &o.Origin, &o.Kind, &o.Note); e != nil {
			httpx.Err(w, httpx.NotFound("知识点不存在"))
			return
		}
		meta.Surface, meta.Reading = o.Surface, o.Reading
	}

	videos := []videoApp{}
	rows, err := h.pool.Query(ctx, `
		SELECT vs.episode_id, ve.title, vs.seq, vs.text, COALESCE(vs.translation, ''), vs.clip_path, vs.start_ms
		FROM video_sentence vs
		JOIN video_episode ve ON ve.id = vs.episode_id
		WHERE vs.words @> jsonb_build_array(jsonb_build_object('word', $1::text))
		   OR vs.words @> jsonb_build_array(jsonb_build_object('surface', $1::text))
		ORDER BY vs.episode_id, vs.seq
		LIMIT 30`, surface)
	if err == nil {
		for rows.Next() {
			var v videoApp
			var clip string
			if rows.Scan(&v.EpisodeID, &v.Title, &v.Seq, &v.Text, &v.Translation, &clip, &v.StartMS) == nil {
				v.ClipURL = "/media/" + clip
				videos = append(videos, v)
			}
		}
		rows.Close()
	}

	dirs := []dirApp{}
	rows, err = h.pool.Query(ctx, `
		SELECT DISTINCT n.name, d.name
		FROM notebook_word nw
		JOIN notebook_dir d ON d.id = nw.dir_id
		JOIN notebook n ON n.id = nw.notebook_id
		JOIN word w ON w.id = nw.word_id
		WHERE n.user_id = $1 AND w.surface = $2 AND ($3 = '' OR COALESCE(w.reading, '') = $3)
		ORDER BY n.name, d.name
		LIMIT 20`, uid, surface, reading)
	if err == nil {
		for rows.Next() {
			var d dirApp
			if rows.Scan(&d.Notebook, &d.Dir) == nil {
				dirs = append(dirs, d)
			}
		}
		rows.Close()
	}

	lessons := []lessonApp{}
	rows, err = h.pool.Query(ctx, `
		SELECT DISTINCT l.id, to_char(l.lesson_date, 'YYYY-MM-DD')
		FROM lesson_word lw
		JOIN daily_lesson l ON l.id = lw.lesson_id
		JOIN word w ON w.id = lw.word_id
		WHERE l.user_id = $1 AND w.surface = $2 AND ($3 = '' OR COALESCE(w.reading, '') = $3)
		ORDER BY 2 DESC
		LIMIT 20`, uid, surface, reading)
	if err == nil {
		for rows.Next() {
			var l lessonApp
			if rows.Scan(&l.ID, &l.Date) == nil {
				lessons = append(lessons, l)
			}
		}
		rows.Close()
	}

	examples := []exampleApp{}
	rows, err = h.pool.Query(ctx, `
		SELECT gp.pattern, gp.book, gp.lesson_no, ge.text, COALESCE(ge.translation, ''),
		       COALESCE(ge.ruby_tokens, '[]'::jsonb)
		FROM grammar_example ge
		JOIN grammar_point gp ON gp.id = ge.point_id
		WHERE strpos(ge.text, $1) > 0
		ORDER BY gp.book, gp.lesson_no, ge.seq
		LIMIT 10`, surface)
	if err == nil {
		for rows.Next() {
			var e exampleApp
			var ruby []byte
			if rows.Scan(&e.Pattern, &e.Book, &e.LessonNo, &e.Text, &e.Translation, &ruby) == nil {
				e.Ruby = json.RawMessage(ruby)
				examples = append(examples, e)
			}
		}
		rows.Close()
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"type": "word", "key": wordKey(meta.Surface, meta.Reading),
		"title": meta.Surface, "reading": meta.Reading, "pos": meta.Pos, "meaning": meta.Meaning,
		"origin": h.lookupOrigin(ctx, meta.Surface, meta.Reading),
		"videos": videos, "dirs": dirs, "lessons": lessons, "examples": examples,
		"relations": []any{},
	})
}

func (h *Handler) nodeGrammar(w http.ResponseWriter, r *http.Request, pattern string) {
	ctx := r.Context()
	meta := struct {
		ID        string
		Pattern   string
		Formation string
		Body      string
		Book      string
		LessonNo  int
	}{Pattern: pattern}
	var pointID string
	err := h.pool.QueryRow(ctx, `
		SELECT id, pattern, COALESCE(formation, ''),
		       COALESCE((SELECT string_agg(e->>'text', E'\n\n')
		                 FROM jsonb_array_elements(body) e WHERE e ? 'text'), ''),
		       book, lesson_no
		FROM grammar_point WHERE pattern = $1 LIMIT 1`, pattern).
		Scan(&pointID, &meta.Pattern, &meta.Formation, &meta.Body, &meta.Book, &meta.LessonNo)
	if err != nil {
		var explanation string
		var epID string
		err = h.pool.QueryRow(ctx, `
			SELECT pattern, COALESCE(explanation, ''), episode_id
			FROM video_grammar WHERE pattern = $1 ORDER BY episode_id LIMIT 1`, pattern).
			Scan(&meta.Pattern, &explanation, &epID)
		if err != nil {
			httpx.Err(w, httpx.NotFound("语法点不存在"))
			return
		}
		meta.Body = explanation
	}

	examples := []exampleApp{}
	if pointID != "" {
		rows, err := h.pool.Query(ctx, `
			SELECT gp.pattern, gp.book, gp.lesson_no, ge.text, COALESCE(ge.translation, ''),
			       COALESCE(ge.ruby_tokens, '[]'::jsonb)
			FROM grammar_example ge JOIN grammar_point gp ON gp.id = ge.point_id
			WHERE ge.point_id = $1 ORDER BY ge.seq LIMIT 20`, pointID)
		if err == nil {
			for rows.Next() {
				var e exampleApp
				var ruby []byte
				if rows.Scan(&e.Pattern, &e.Book, &e.LessonNo, &e.Text, &e.Translation, &ruby) == nil {
					e.Ruby = json.RawMessage(ruby)
					examples = append(examples, e)
				}
			}
			rows.Close()
		}
	}

	videos := []videoApp{}
	rows, err := h.pool.Query(ctx, `
		SELECT vs.episode_id, ve.title, vs.seq, vs.text, COALESCE(vs.translation, ''), vs.clip_path, vs.start_ms
		FROM video_sentence vs
		JOIN video_episode ve ON ve.id = vs.episode_id
		WHERE vs.grammar @> jsonb_build_array(jsonb_build_object('pattern', $1::text))
		ORDER BY vs.episode_id, vs.seq
		LIMIT 30`, pattern)
	if err == nil {
		for rows.Next() {
			var v videoApp
			var clip string
			if rows.Scan(&v.EpisodeID, &v.Title, &v.Seq, &v.Text, &v.Translation, &clip, &v.StartMS) == nil {
				v.ClipURL = "/media/" + clip
				videos = append(videos, v)
			}
		}
		rows.Close()
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"type": "grammar", "key": meta.Pattern, "title": meta.Pattern,
		"formation": meta.Formation, "body": meta.Body, "book": meta.Book, "lesson_no": meta.LessonNo,
		"videos": videos, "examples": examples, "dirs": []any{}, "lessons": []any{},
		"relations": []any{},
	})
}
