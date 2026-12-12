// 语法点影视原声离线生成管线。
//
// 语法点 → LLM 设计检索串（必含形 / 排除陷阱）→ Nadeshiko 搜索 → 原文严格子串校验
// → LLM 精选 1–3 条并翻中文 → 每点结果落盘 → 汇总输出 UTF-8 SQL。
//
// 用法（在 backend/ 下）：
//
//	go run ./cmd/grammarclipfill -limit 10      # 小批试点
//	go run ./cmd/grammarclipfill                # 全量（已生成的点自动跳过）
//	go run ./cmd/grammarclipfill -only gp-zs-L26-01,gp-zs-L26-02
//	go run ./cmd/grammarclipfill -expand -picks 6  # 补充：保留已有片段，从候选补足到 6 条
//
// 搜索配额（10000/月）按 query 落盘缓存，重跑不重复消耗；结果 JSON 在
// tools/grammarclips/out/points/，SQL 输出同名目录下 grammar-clip.sql。
package main

import (
	"context"
	"crypto/sha1"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/wordclip"
	"github.com/greatgeek/TingShuo/backend/pkg/envcfg"
	"github.com/greatgeek/TingShuo/backend/pkg/llmclient"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	planGroupSize = 5  // 每次 LLM 调用处理 5 个语法点（查询设计 / 精选都按这个组）
	searchTake    = 10 // 每个检索串取回条数
	searchGap     = 450 * time.Millisecond
	maxCands      = 10 // 每点给 LLM 精选的候选上限
)

type point struct {
	ID        string
	Seq       int
	Book      string
	LessonNo  int
	Section   string
	Pattern   string
	Formation string
	BodyText  string
	Examples  []example
}

type example struct {
	Text        string `json:"text"`
	Translation string `json:"translation"`
}

type querySpec struct {
	S     string   `json:"s"`
	Must  []string `json:"must"`
	Avoid []string `json:"avoid"`
}

// SegCache 是搜索结果里落盘所需的最小字段集。
type SegCache struct {
	SegmentID    string `json:"segment_id"`
	TextJa       string `json:"text_ja"`
	TextEn       string `json:"text_en"`
	StartMs      int    `json:"start_ms"`
	EndMs        int    `json:"end_ms"`
	MediaID      string `json:"media_id"`
	MediaName    string `json:"media_name"`
	Episode      int    `json:"episode"`
	EpisodeTitle string `json:"episode_title"`
	ImageURL     string `json:"image_url"`
	AudioURL     string `json:"audio_url"`
	VideoURL     string `json:"video_url"`
}

type CandJSON struct {
	SegCache
	Matched    string  `json:"matched"`
	MatchStart int     `json:"match_start"`
	MatchEnd   int     `json:"match_end"`
	Score      float64 `json:"score"`
}

type ClipJSON struct {
	SegCache
	TextZh     string  `json:"text_zh"`
	ZhSource   string  `json:"zh_source"`
	MatchStart int     `json:"match_start"`
	MatchEnd   int     `json:"match_end"`
	MatchText  string  `json:"match_text"`
	Score      float64 `json:"score"`
	SortOrder  int     `json:"sort_order"`
}

type PointResult struct {
	PointID  string      `json:"point_id"`
	Pattern  string      `json:"pattern"`
	Book     string      `json:"book"`
	LessonNo int         `json:"lesson_no"`
	Seq      int         `json:"seq"`
	Section  string      `json:"section"`
	Queries  []querySpec `json:"queries"`
	Cands    []CandJSON  `json:"candidates"`
	Clips    []ClipJSON  `json:"clips"`
	Done     bool        `json:"done"`
	Error    string      `json:"error,omitempty"`
}

type searchCacheFile struct {
	Query    string     `json:"query"`
	Segments []SegCache `json:"segments"`
}

type app struct {
	pool       *pgxpool.Pool
	llm        *llmclient.Client
	nade       *wordclip.Client
	outDir     string
	force      bool
	pickCount  int
	lastSearch time.Time
	searches   int
	llmCalls   int
	llmTokens  int
}

func main() {
	outDir := flag.String("out", "../tools/grammarclips/out", "输出目录")
	limit := flag.Int("limit", 0, "只处理前 N 个语法点（0=全部）")
	only := flag.String("only", "", "只处理指定 point id（逗号分隔）")
	book := flag.String("book", "", "只处理某册（如 中级上）")
	force := flag.Bool("force", false, "忽略已生成结果重新生成（搜索仍走缓存）")
	picks := flag.Int("picks", 3, "每点最多保留片段数")
	expand := flag.Bool("expand", false, "补充模式：保留已有片段，从已存候选里补足到 picks 条（不重新搜索）")
	allowLowQuota := flag.Bool("allow-low-quota", false, "配额不足预估时仍继续")
	sqlOnly := flag.Bool("sqlonly", false, "不跑生成，只按现有结果文件输出 SQL")
	flag.Parse()

	if *sqlOnly {
		if err := os.MkdirAll(*outDir, 0o755); err != nil {
			fatal("建输出目录: %v", err)
		}
		a := &app{outDir: *outDir}
		if err := a.emitSQL(); err != nil {
			fatal("输出 SQL: %v", err)
		}
		return
	}

	_ = envcfg.Load(".env.dev", ".env")
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		fatal("DATABASE_URL 未设置（backend/.env.dev）")
	}
	llm := llmclient.New(strings.TrimSuffix(os.Getenv("LLM_BASE_URL"), "/"),
		os.Getenv("LLM_API_KEY"), os.Getenv("LLM_MODEL"))
	if os.Getenv("LLM_API_KEY") == "" {
		fatal("LLM_API_KEY 未设置")
	}
	nade := wordclip.NewClient()
	if nade == nil {
		fatal("NADE_API_KEY 未设置")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		fatal("连接数据库: %v", err)
	}
	defer pool.Close()

	a := &app{pool: pool, llm: llm, nade: nade, outDir: *outDir, force: *force, pickCount: *picks}
	for _, d := range []string{*outDir, filepath.Join(*outDir, "points"), filepath.Join(*outDir, "search-cache")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			fatal("建输出目录: %v", err)
		}
	}

	all, err := a.loadPoints(ctx)
	if err != nil {
		fatal("读取语法点: %v", err)
	}
	selected := filterPoints(all, *only, *book, *limit)
	fmt.Printf("语法点共 %d，本次处理 %d\n", len(all), len(selected))

	quota, err := nade.Me(ctx)
	if err != nil {
		fmt.Printf("!! 配额查询失败：%v\n", err)
	} else {
		fmt.Printf("Nadeshiko 配额：已用 %d / %d，剩 %d\n", quota.Used, quota.Limit, quota.Remaining)
		// 补充模式只读已存候选，不消耗搜索配额，跳过预估熔断
		if need := len(selected) * 3; !*expand && quota.Remaining < need && !*allowLowQuota {
			fatal("剩余配额 %d 小于预估需求 %d（可用 -allow-low-quota 强制继续）", quota.Remaining, need)
		}
	}

	if *expand {
		for i := 0; i < len(selected); i += planGroupSize {
			end := i + planGroupSize
			if end > len(selected) {
				end = len(selected)
			}
			if err := a.expandGroup(ctx, selected[i:end]); err != nil {
				fmt.Printf("!! 补充组（%s 起）失败：%v\n", selected[i].ID, err)
			}
		}
		if err := a.emitSQL(); err != nil {
			fatal("输出 SQL: %v", err)
		}
		a.printClipDist(selected)
		fmt.Printf("LLM %d 次 / %d tokens\n", a.llmCalls, a.llmTokens)
		return
	}

	failed := 0
	for i := 0; i < len(selected); i += planGroupSize {
		end := i + planGroupSize
		if end > len(selected) {
			end = len(selected)
		}
		group := selected[i:end]
		if err := a.processGroup(ctx, group); err != nil {
			failed++
			fmt.Printf("!! 组（%s 起）失败：%v\n", group[0].ID, err)
			if errors.Is(err, errQuota) {
				fmt.Println("!! 配额耗尽，停止。已生成结果保存在 points/，配额恢复后重跑可继续。")
				break
			}
		}
	}

	if err := a.emitSQL(); err != nil {
		fatal("输出 SQL: %v", err)
	}
	a.printReport(selected)
	fmt.Printf("搜索 %d 次（含缓存命中时不计），LLM %d 次 / %d tokens\n", a.searches, a.llmCalls, a.llmTokens)
	if failed > 0 {
		os.Exit(1)
	}
}

func fatal(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}

func filterPoints(pts []point, only, book string, limit int) []point {
	if only != "" {
		want := map[string]bool{}
		for _, id := range strings.Split(only, ",") {
			want[strings.TrimSpace(id)] = true
		}
		out := make([]point, 0, len(pts))
		for _, p := range pts {
			if want[p.ID] {
				out = append(out, p)
			}
		}
		return out
	}
	out := pts
	if book != "" {
		out = make([]point, 0, len(pts))
		for _, p := range pts {
			if p.Book == book {
				out = append(out, p)
			}
		}
	}
	if limit > 0 && limit < len(out) {
		out = out[:limit]
	}
	return out
}

func (a *app) loadPoints(ctx context.Context) ([]point, error) {
	rows, err := a.pool.Query(ctx, `
		SELECT gp.id, gp.seq, gp.book, gp.lesson_no, gp.section, gp.pattern, gp.formation,
		       gp.body,
		       COALESCE((
		         SELECT json_agg(json_build_object('text', ge.text, 'translation', ge.translation) ORDER BY ge.seq)
		         FROM grammar_example ge WHERE ge.point_id = gp.id
		       ), '[]'::json)
		FROM grammar_point gp
		ORDER BY CASE gp.book WHEN '初级上' THEN 0 WHEN '初级下' THEN 1
		                      WHEN '中级上' THEN 2 WHEN '中级下' THEN 3 ELSE 4 END,
		         gp.lesson_no, gp.seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []point
	for rows.Next() {
		var p point
		var body, exs []byte
		if err := rows.Scan(&p.ID, &p.Seq, &p.Book, &p.LessonNo, &p.Section,
			&p.Pattern, &p.Formation, &body, &exs); err != nil {
			return nil, err
		}
		p.BodyText = flattenBody(body)
		_ = json.Unmarshal(exs, &p.Examples)
		out = append(out, p)
	}
	return out, rows.Err()
}

func flattenBody(raw []byte) string {
	var blocks []struct {
		Type  string `json:"type"`
		Text  string `json:"text"`
		Title string `json:"title"`
	}
	_ = json.Unmarshal(raw, &blocks)
	var parts []string
	for _, b := range blocks {
		s := strings.TrimSpace(b.Text)
		if s == "" {
			s = strings.TrimSpace(b.Title)
		}
		if s != "" {
			parts = append(parts, s)
		}
		if len(parts) >= 4 {
			break
		}
	}
	s := strings.Join(parts, " / ")
	return truncateRunes(s, 220)
}

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

func runeLen(s string) int { return utf8.RuneCountInString(s) }

// ---- 组处理：查询设计 → 搜索 → 精选翻译 ----

func (a *app) processGroup(ctx context.Context, group []point) error {
	// 1) 查询设计：已有结果文件里的 query 优先复用
	results := make([]*PointResult, len(group))
	var needPlan []int
	for i, p := range group {
		r := a.loadResult(p.ID)
		if r != nil && r.Done && !a.force {
			results[i] = r
			continue
		}
		if r != nil && len(r.Queries) > 0 && !a.force {
			results[i] = r
			continue
		}
		results[i] = &PointResult{PointID: p.ID, Pattern: p.Pattern, Book: p.Book,
			LessonNo: p.LessonNo, Seq: p.Seq, Section: p.Section}
		needPlan = append(needPlan, i)
	}
	if len(needPlan) > 0 {
		plans, err := a.generateQueries(ctx, group, needPlan)
		if err != nil {
			return fmt.Errorf("查询设计: %w", err)
		}
		for i, r := range results {
			if qs, ok := plans[i]; ok && len(qs) > 0 {
				r.Queries = qs
				a.saveResult(r)
			}
		}
	}

	// 2) 搜索 + 严格校验；零命中的点走一次「救场」：只给语法形式本身的超短检索串重试
	for i, p := range group {
		r := results[i]
		if r.Done {
			continue
		}
		if len(r.Queries) == 0 {
			r.Error = "LLM 未给出可用的检索串"
			r.Done = true // 无检索串视为已处理（零覆盖），避免反复重试
			a.saveResult(r)
			continue
		}
		if len(r.Cands) == 0 {
			cands, err := a.collectCandidates(ctx, p, r.Queries)
			if err != nil {
				return fmt.Errorf("搜索 %s: %w", p.ID, err)
			}
			r.Cands = cands
			a.saveResult(r)
		}
	}
	var rescue []int
	for i, r := range results {
		if !r.Done && len(r.Cands) == 0 && len(r.Queries) > 0 {
			rescue = append(rescue, i)
		}
	}
	if len(rescue) > 0 {
		fmt.Printf("  （%d 个点零命中，换短检索串重试）\n", len(rescue))
		extra, err := a.rescueQueries(ctx, group, results, rescue)
		if err != nil {
			return fmt.Errorf("救场检索串: %w", err)
		}
		for _, i := range rescue {
			qs := extra[i]
			if len(qs) == 0 {
				continue
			}
			cands, err := a.collectCandidates(ctx, group[i], qs)
			if err != nil {
				return fmt.Errorf("救场搜索 %s: %w", group[i].ID, err)
			}
			results[i].Queries = append(results[i].Queries, qs...)
			results[i].Cands = append(results[i].Cands, cands...)
			a.saveResult(results[i])
		}
	}

	// 3) 精选 + 翻译
	var pickIdx []int
	for i, r := range results {
		if !r.Done && len(r.Cands) > 0 {
			pickIdx = append(pickIdx, i)
		} else if !r.Done {
			r.Error = "没有通过校验的候选台词"
			r.Done = true
			a.saveResult(r)
		}
	}
	if len(pickIdx) > 0 {
		clips, err := a.pickClips(ctx, group, results, pickIdx)
		if err != nil {
			return fmt.Errorf("精选翻译: %w", err)
		}
		for _, i := range pickIdx {
			results[i].Clips = clips[i]
			results[i].Done = true
			a.saveResult(results[i])
		}
	}

	for _, r := range results {
		fmt.Printf("  %-14s %-2d 条  %s\n", r.PointID, len(r.Clips), truncateRunes(r.Pattern, 30))
	}
	return nil
}

func (a *app) generateQueries(ctx context.Context, group []point, idxs []int) (map[int][]querySpec, error) {
	var b strings.Builder
	b.WriteString(`你是日语教材语法编辑。为下列语法点设计影视台词（日剧/动画）检索串，供 Nadeshiko 台词库全文检索。
检索串越短越容易命中；整句检索几乎检不到。

`)
	for n, i := range idxs {
		p := group[i]
		fmt.Fprintf(&b, "第 %d 个语法点：\n册/课：%s 第%d课（%s）\n名称：%s\n接续：%s\n讲解摘要：%s\n",
			n, p.Book, p.LessonNo, sectionLabel(p.Section), p.Pattern, orNone(p.Formation), orNone(p.BodyText))
		if len(p.Examples) > 0 {
			b.WriteString("教材例句：")
			for k, e := range p.Examples {
				if k >= 2 {
					break
				}
				fmt.Fprintf(&b, "「%s」(%s)", e.Text, truncateRunes(e.Translation, 30))
			}
			b.WriteString("\n")
		}
		b.WriteString("\n")
	}
	b.WriteString(`输出 JSON：{"plans":[{"p":0,"q":[{"s":"检索串","must":["必含子串"],"avoid":["排除子串"]}]}]}
规则：
- 每点 2–3 组 q；
- s 只写「语法形式本身」或极短搭配，2–10 个日文字符，例如：ではありません / じゃない / ですか / ですね / ながら / たばかり；
  名词句类语法要带一个具体名词做锚点，例如：学生です / 日本人です / 会社員じゃない——绝对不要写主语、人名、完整句子或带标点的句子，整句检索在台词库几乎零命中；
- s 和 must 只能用日文（假名/汉字），不要出现 〜 符号、中文、英文、数字、空格、标点、占位符（Ｎ/句子/…）；
- must 至少 1 个：台词原文必须逐字包含的子串，且必须是 s 的一部分；形式有多种常用活用时给多个 must（如 なければならない / なくてはならない / なきゃ）；
- 注意区别「形式」与「碰巧同形的词」：weak 子串（如 はです）会把 実はですね 这类无关句带进来，must 要尽量贴着语法形式；
- avoid 最多 3 个：包含这些子串就丢弃——词内碰巧同形、词汇化/惯用表达、明显不同用法；
- 如果语法点只是整课概念说明（如「日语中的主语」「本课常用表达」），没有可检索的具体形式，就把 q 输出为空数组 []；
- 只输出 JSON，不要解释。`)

	content, err := a.callLLM(ctx, b.String())
	if err != nil {
		return nil, err
	}
	var raw struct {
		Plans []struct {
			P int         `json:"p"`
			Q []querySpec `json:"q"`
		} `json:"plans"`
	}
	if err := json.Unmarshal([]byte(llmclient.ExtractJSON(content)), &raw); err != nil {
		return nil, fmt.Errorf("解析 JSON: %w（%s）", err, truncateRunes(content, 200))
	}
	out := map[int][]querySpec{}
	for _, pl := range raw.Plans {
		if pl.P < 0 || pl.P >= len(idxs) {
			continue
		}
		out[idxs[pl.P]] = sanitizeQueries(pl.Q)
	}
	return out, nil
}

func sectionLabel(s string) string {
	if s == "expression" {
		return "表达扩展"
	}
	return "语法"
}

// rescueQueries 给零命中的点重新要一轮更短的检索串（只写语法形式本身）。
func (a *app) rescueQueries(ctx context.Context, group []point, results []*PointResult, idxs []int) (map[int][]querySpec, error) {
	var b strings.Builder
	b.WriteString(`你是日语教材语法编辑。下列语法点此前的检索串在日剧/动画台词库零命中。
检索串必须极短：只写「语法形式本身」2–10 个字符；也可以是「一个常见名词/形容词 + 形式」的短搭配，
例如 学生で / 日本人で / きれいで / ではありません / じゃない / ですか / ですね / ながら / たばかり / そういえば。
禁止：主语、人名、完整句子、标点、空格、〜 符号、英文、中文。每个语法点给 1–2 个新检索串（不要重复之前的）。
同时给 must 子串（台词原文必须逐字包含、必须出现在检索串里的日文形式）。

`)
	for n, i := range idxs {
		p := group[i]
		var prev []string
		for _, q := range results[i].Queries {
			prev = append(prev, q.S)
		}
		fmt.Fprintf(&b, "第 %d 个语法点：%s（%s，%s 第%d课）\n接续：%s\n之前零命中的检索串：%s\n\n",
			n, p.Pattern, sectionLabel(p.Section), p.Book, p.LessonNo, orNone(p.Formation), strings.Join(prev, " / "))
	}
	b.WriteString(`输出 JSON：{"plans":[{"p":0,"q":[{"s":"检索串","must":["必含子串"],"avoid":["排除子串"]}]}]}，只输出 JSON。`)

	content, err := a.callLLM(ctx, b.String())
	if err != nil {
		return nil, err
	}
	var raw struct {
		Plans []struct {
			P int         `json:"p"`
			Q []querySpec `json:"q"`
		} `json:"plans"`
	}
	if err := json.Unmarshal([]byte(llmclient.ExtractJSON(content)), &raw); err != nil {
		return nil, fmt.Errorf("解析 JSON: %w（%s）", err, truncateRunes(content, 200))
	}
	out := map[int][]querySpec{}
	for _, pl := range raw.Plans {
		if pl.P < 0 || pl.P >= len(idxs) {
			continue
		}
		i := idxs[pl.P]
		prev := map[string]bool{}
		for _, q := range results[i].Queries {
			prev[q.S] = true
		}
		qs := sanitizeQueries(pl.Q)
		kept := qs[:0]
		for _, q := range qs {
			if !prev[q.S] {
				kept = append(kept, q)
			}
		}
		out[i] = kept
	}
	return out, nil
}

func orNone(s string) string {
	if strings.TrimSpace(s) == "" {
		return "—"
	}
	return s
}

func sanitizeQueries(qs []querySpec) []querySpec {
	out := make([]querySpec, 0, len(qs))
	for _, q := range qs {
		s := cleanForm(q.S)
		if s == "" || runeLen(s) > 30 || !japaneseOnly(s) {
			continue
		}
		must := cleanForms(q.Must)
		if len(must) == 0 {
			must = []string{s}
		}
		// 检索串与必含子串必须相干：至少一个 must 出现在 s 里，
		// 否则说明 LLM 跑偏了（比如英文检索串配中文 must），搜了也是浪费配额
		coherent := false
		for _, mu := range must {
			if strings.Contains(s, mu) {
				coherent = true
				break
			}
		}
		if !coherent {
			continue
		}
		avoid := cleanForms(q.Avoid)
		// avoid 与 must 完全相同的项没有意义（会滤掉所有命中）
		kept := avoid[:0]
		for _, av := range avoid {
			bad := false
			for _, mu := range must {
				if av == mu {
					bad = true
					break
				}
			}
			if !bad {
				kept = append(kept, av)
			}
		}
		out = append(out, querySpec{S: s, Must: must, Avoid: kept})
		if len(out) >= 4 {
			break
		}
	}
	return out
}

// japaneseOnly 检索串/子串只允许日文假名、汉字与长音符等：
// 空格、ASCII、下划线、括号等杂字符一律视为 LLM 跑偏。
func japaneseOnly(s string) bool {
	for _, r := range s {
		switch {
		case r >= 0x3041 && r <= 0x3096, // 平假名
			r >= 0x30A1 && r <= 0x30FA, // 片假名
			r >= 0x30FC && r <= 0x30FE, // ー ヽ ヾ
			r >= 0x31F0 && r <= 0x31FF, // 片假名扩展
			r >= 0x4E00 && r <= 0x9FFF, // 汉字
			r == 0x3005, r == 0x3006:   // 々 〆
		default:
			return false
		}
	}
	return true
}

func cleanForm(s string) string {
	s = strings.TrimSpace(s)
	s = strings.ReplaceAll(s, "〜", "")
	s = strings.ReplaceAll(s, "～", "")
	s = strings.TrimSpace(s)
	return s
}

func cleanForms(xs []string) []string {
	out := make([]string, 0, len(xs))
	for _, x := range xs {
		x = cleanForm(x)
		if x == "" || runeLen(x) > 12 || !japaneseOnly(x) {
			continue
		}
		out = append(out, x)
		if len(out) >= 4 {
			break
		}
	}
	return out
}

// ---- 搜索与候选校验 ----

var errQuota = errors.New("nadeshiko quota exceeded")

func (a *app) search(ctx context.Context, query string) ([]SegCache, error) {
	key := fmt.Sprintf("%x", sha1.Sum([]byte(query)))
	path := filepath.Join(a.outDir, "search-cache", key+".json")
	if raw, err := os.ReadFile(path); err == nil {
		var cf searchCacheFile
		if json.Unmarshal(raw, &cf) == nil && cf.Query == query {
			return cf.Segments, nil
		}
	}
	if !a.lastSearch.IsZero() {
		if wait := searchGap - time.Since(a.lastSearch); wait > 0 {
			time.Sleep(wait)
		}
	}
	var segs []wordclip.Segment
	var media map[string]string
	for attempt := 0; ; attempt++ {
		var err error
		segs, media, err = a.searchOnce(ctx, query)
		a.lastSearch = time.Now()
		if err == nil {
			break
		}
		var apiErr *wordclip.APIError
		if errors.As(err, &apiErr) && apiErr.QuotaExceeded() {
			return nil, errQuota
		}
		if errors.As(err, &apiErr) && apiErr.RateLimited() && attempt < 3 {
			// 限流窗口按分钟计：8s 内重试仍会撞窗口，退避跨度要跨过 60s
			backoff := time.Duration(20+20*attempt) * time.Second
			fmt.Printf("  (限流，退避 %ds 重试 %s)\n", int(backoff.Seconds()), truncateRunes(query, 16))
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(backoff):
			}
			continue
		}
		if attempt < 1 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(2 * time.Second):
			}
			continue
		}
		return nil, err
	}
	cached := make([]SegCache, 0, len(segs))
	for _, s := range segs {
		cached = append(cached, SegCache{
			SegmentID:    s.PublicID,
			TextJa:       strings.TrimSpace(s.TextJa.Content),
			TextEn:       strings.TrimSpace(s.TextEn.Content),
			StartMs:      s.StartTimeMs,
			EndMs:        s.EndTimeMs,
			MediaID:      s.MediaPublicID,
			MediaName:    media[s.MediaPublicID],
			Episode:      s.Episode,
			EpisodeTitle: s.EpisodeTitle,
			ImageURL:     s.Urls.ImageURL,
			AudioURL:     s.Urls.AudioURL,
			VideoURL:     s.Urls.VideoURL,
		})
	}
	raw, _ := json.MarshalIndent(searchCacheFile{Query: query, Segments: cached}, "", " ")
	if err := os.WriteFile(path, raw, 0o644); err != nil {
		fmt.Printf("!! 搜索缓存写入失败 %s: %v\n", path, err)
	}
	return cached, nil
}

// searchOnce 把 wordclip.Search 的 mediaSet 转成 publicId → 作品名 的普通 map。
func (a *app) searchOnce(ctx context.Context, query string) ([]wordclip.Segment, map[string]string, error) {
	segs, mediaSet, err := a.nade.Search(ctx, query, searchTake)
	a.searches++
	media := map[string]string{}
	if err != nil {
		return nil, nil, err
	}
	// mediaSet 的键即 publicId；displayName 未导出，这里按字段拼装
	//（displayName 逻辑：nameJa/nameEn/nameRomaji 取第一个非空）
	var raw json.RawMessage
	buf, err := json.Marshal(mediaSet)
	if err != nil {
		return segs, media, nil
	}
	raw = buf
	var byID map[string]struct {
		NameJa     string `json:"nameJa"`
		NameRomaji string `json:"nameRomaji"`
		NameEn     string `json:"nameEn"`
	}
	if json.Unmarshal(raw, &byID) == nil {
		for id, m := range byID {
			name := strings.TrimSpace(m.NameJa)
			if name == "" {
				name = strings.TrimSpace(m.NameEn)
			}
			if name == "" {
				name = strings.TrimSpace(m.NameRomaji)
			}
			media[id] = name
		}
	}
	return segs, media, nil
}

func (a *app) collectCandidates(ctx context.Context, p point, queries []querySpec) ([]CandJSON, error) {
	seenSeg := map[string]bool{}
	seenText := map[string]bool{}
	var cands []CandJSON
	for qi, q := range queries {
		segs, err := a.search(ctx, q.S)
		if err != nil {
			return nil, err
		}
		for _, seg := range segs {
			if seenSeg[seg.SegmentID] {
				continue
			}
			if seg.TextJa == "" || seg.ImageURL == "" || seg.AudioURL == "" {
				continue
			}
			if dur := seg.EndMs - seg.StartMs; dur < 1500 || dur > 9000 {
				continue
			}
			n := runeLen(seg.TextJa)
			// 太短的句子（「実はですね」）没有结构信息，极易被弱子串误命中
			if n < 8 || n > 40 {
				continue
			}
			if strings.HasPrefix(seg.TextJa, "《") || strings.Contains(seg.TextJa, " -") {
				continue
			}
			bad := false
			for _, av := range q.Avoid {
				if av != "" && strings.Contains(seg.TextJa, av) {
					bad = true
					break
				}
			}
			if bad || seenText[seg.TextJa] {
				continue
			}
			start, end, matched, ok := findMatchRange(seg.TextJa, q.Must)
			if !ok {
				continue
			}
			seenSeg[seg.SegmentID] = true
			seenText[seg.TextJa] = true
			cands = append(cands, CandJSON{
				SegCache:   seg,
				Matched:    matched,
				MatchStart: start,
				MatchEnd:   end,
				Score:      scoreCand(seg, qi),
			})
		}
	}
	sort.SliceStable(cands, func(i, j int) bool { return cands[i].Score > cands[j].Score })
	if len(cands) > maxCands {
		cands = cands[:maxCands]
	}
	return cands, nil
}

func findMatchRange(content string, musts []string) (int, int, string, bool) {
	bestStart := -1
	bestEnd := 0
	bestMatched := ""
	for _, m := range musts {
		if m == "" {
			continue
		}
		idx := strings.Index(content, m)
		if idx < 0 {
			continue
		}
		start := utf8.RuneCountInString(content[:idx])
		if bestStart < 0 || start < bestStart {
			bestStart = start
			bestEnd = start + runeLen(m)
			bestMatched = m
		}
	}
	return bestStart, bestEnd, bestMatched, bestStart >= 0
}

func scoreCand(seg SegCache, queryRank int) float64 {
	content := seg.TextJa
	score := 100 - float64(queryRank)*3
	n := runeLen(content)
	switch {
	case n >= 8 && n <= 22:
		score += 12
	case n <= 30:
		score += 4
	default:
		score -= 4
	}
	if strings.HasSuffix(content, "。") || strings.HasSuffix(content, "？") ||
		strings.HasSuffix(content, "！") || strings.HasSuffix(content, "!") ||
		strings.HasSuffix(content, "?") {
		score += 8
	}
	if strings.HasSuffix(content, "…") || strings.HasSuffix(content, "...") {
		score -= 6
	}
	if strings.Contains(content, "、") || strings.Contains(content, "，") {
		score += 1
	}
	if seg.VideoURL != "" {
		score += 1
	}
	return score
}

// ---- 精选与翻译 ----

func (a *app) pickClips(ctx context.Context, group []point, results []*PointResult, idxs []int) (map[int][]ClipJSON, error) {
	var b strings.Builder
	fmt.Fprintf(&b, `你是日语教材语法编辑。下面是若干语法点及其从日剧/动画台词库检索到的候选台词。
为每个语法点选 1–%d 条最能展示该语法点的句子（按贴切程度排序），并翻成自然准确的中文。
判断标准很严：
- 目标形式必须在句中承担这个语法点的语法功能，只是表面碰巧包含检索子串的一律不要；
- 反例：语法点「Ｎ は Ｎ です」时，『実はですね』只是副词+语气助词，不算；『私は学生です』才算；
  语法点「Ｎ の Ｎ」时，『玄関の鬼瓦の上の』这种连体修饰碎片不如『私の学生証』贴切；
- 句子里必须能清楚看出目标形式的结构（前后接续合理），碎片、半句、歌词不要；
- 以省略号收尾的残句、字幕滚动造成的重复截断（『全然 全然』『10分だけ 10分だけ』）都不要；
- 数字/数量词类语法点：数字必须真的在表示数量或读数（如「三百円」「二個」「一人」），
  『百人一首』『百発百中』『一石二鳥』这类固定词、专名、成语里的数字不算，「百」单独出现也不算；
- 语法点只是整课概念说明（如「日语中的主语」）时，候选都不贴切就一条都不选。宁缺毋滥。

`, a.pickCount)
	for n, i := range idxs {
		p := group[i]
		r := results[i]
		fmt.Fprintf(&b, "第 %d 个语法点：「%s」\n接续：%s\n讲解：%s\n教材例句：%s\n候选：\n",
			n, p.Pattern, orNone(p.Formation), orNone(p.BodyText), examplesLine(p.Examples))
		for ci, c := range r.Cands {
			fmt.Fprintf(&b, "%d. ja: %s | en: %s | 命中: %s\n", ci, c.TextJa, orNone(c.TextEn), c.Matched)
		}
		b.WriteString("\n")
	}
	fmt.Fprintf(&b, `输出 JSON：{"picks":[{"p":0,"items":[{"i":0,"zh":"中文翻译"}]}]}
- i 为候选序号；每点最多 %d 条，没有合适的可以少选或空；
- zh 必须是自然中文翻译，不得出现日文假名（人名地名保留汉字），60 字以内；
- 优先不同作品、句子完整自然的；
- 只输出 JSON，不要解释。`, a.pickCount)

	content, err := a.callLLM(ctx, b.String())
	if err != nil {
		return nil, err
	}
	var raw struct {
		Picks []struct {
			P     int `json:"p"`
			Items []struct {
				I  int    `json:"i"`
				ZH string `json:"zh"`
			} `json:"items"`
		} `json:"picks"`
	}
	if err := json.Unmarshal([]byte(llmclient.ExtractJSON(content)), &raw); err != nil {
		return nil, fmt.Errorf("解析 JSON: %w（%s）", err, truncateRunes(content, 200))
	}
	out := map[int][]ClipJSON{}
	for _, pk := range raw.Picks {
		if pk.P < 0 || pk.P >= len(idxs) {
			continue
		}
		i := idxs[pk.P]
		r := results[i]
		used := map[int]bool{}
		var clips []ClipJSON
		for _, it := range pk.Items {
			if it.I < 0 || it.I >= len(r.Cands) || used[it.I] {
				continue
			}
			c := r.Cands[it.I]
			zh := strings.TrimSpace(it.ZH)
			src := "llm"
			if zh == "" || runeLen(zh) > 120 || containsKana(zh) {
				if c.TextEn == "" {
					continue
				}
				zh = c.TextEn
				src = "en"
			}
			used[it.I] = true
			clips = append(clips, ClipJSON{
				SegCache:   c.SegCache,
				TextZh:     zh,
				ZhSource:   src,
				MatchStart: c.MatchStart,
				MatchEnd:   c.MatchEnd,
				MatchText:  c.Matched,
				Score:      c.Score,
				SortOrder:  len(clips),
			})
			if len(clips) >= a.pickCount {
				break
			}
		}
		out[i] = clips
	}
	// LLM 漏掉的点给空数组，避免 map 缺键歧义
	for _, i := range idxs {
		if _, ok := out[i]; !ok {
			out[i] = []ClipJSON{}
		}
	}
	return out, nil
}

// ---- 补充模式：保留已有片段，从已存候选里再选 ----

type expandJob struct {
	pointIdx int
	r        *PointResult
	candIdx  []int // 尚未选入片段的候选在 r.Cands 里的原序号
}

// expandGroup 对组内「已有 1–(picks-1) 条片段」的点补选到 picks 条。
// 候选直接用结果文件里落盘的 r.Cands，不再检索，零搜索配额消耗。
func (a *app) expandGroup(ctx context.Context, group []point) error {
	var jobs []*expandJob
	for i := range group {
		r := a.loadResult(group[i].ID)
		if r == nil || !r.Done {
			continue
		}
		n := len(r.Clips)
		if n == 0 || n >= a.pickCount {
			continue
		}
		used := map[string]bool{}
		for _, c := range r.Clips {
			used[c.SegmentID] = true
			used[strings.TrimSpace(c.TextJa)] = true
		}
		var idxs []int
		for ci, c := range r.Cands {
			if used[c.SegmentID] || used[strings.TrimSpace(c.TextJa)] {
				continue
			}
			idxs = append(idxs, ci)
		}
		if len(idxs) == 0 {
			continue
		}
		jobs = append(jobs, &expandJob{pointIdx: i, r: r, candIdx: idxs})
	}
	if len(jobs) == 0 {
		return nil
	}
	extra, err := a.pickMoreClips(ctx, group, jobs)
	if err != nil {
		return err
	}
	for _, j := range jobs {
		clips := extra[j.pointIdx]
		if len(clips) == 0 {
			fmt.Printf("  %-14s +0 → %d 条  %s\n", j.r.PointID, len(j.r.Clips), truncateRunes(group[j.pointIdx].Pattern, 30))
			continue
		}
		seen := map[string]bool{}
		for _, c := range j.r.Clips {
			seen[c.SegmentID] = true
			seen[strings.TrimSpace(c.TextJa)] = true
		}
		added := 0
		for _, c := range clips {
			id, text := c.SegmentID, strings.TrimSpace(c.TextJa)
			if seen[id] || seen[text] {
				continue
			}
			c.SortOrder = len(j.r.Clips)
			j.r.Clips = append(j.r.Clips, c)
			seen[id] = true
			seen[text] = true
			added++
			if len(j.r.Clips) >= a.pickCount {
				break
			}
		}
		if added > 0 {
			a.saveResult(j.r)
		}
		fmt.Printf("  %-14s +%d → %d 条  %s\n", j.r.PointID, added, len(j.r.Clips), truncateRunes(group[j.pointIdx].Pattern, 30))
	}
	return nil
}

func (a *app) pickMoreClips(ctx context.Context, group []point, jobs []*expandJob) (map[int][]ClipJSON, error) {
	var b strings.Builder
	fmt.Fprintf(&b, `你是日语教材语法编辑。下列语法点已有最贴切的影视原声，现在要从「剩余候选」里再补几条，让片段更丰富。
补选标准同样严格：
- 目标形式必须在句中承担这个语法点的语法功能，只是表面碰巧包含检索子串的一律不要；
- 句子里必须能清楚看出目标形式的结构（前后接续合理），碎片、半句、歌词、以省略号收尾的残句、字幕滚动造成的重复截断都不要；
- 数字/数量词类语法点：数字必须真的表示数量或读数，固定词、专名、成语里的数字不算；
- 不得与已有片段或彼此重复、几乎重复（同一段台词换个截取也算重复）；
- 优先不同作品、句子完整自然的；宁缺毋滥：剩余候选都不贴切就一条都不补。

`)
	for n, j := range jobs {
		p := group[j.pointIdx]
		fmt.Fprintf(&b, "第 %d 个语法点：「%s」\n接续：%s\n讲解：%s\n已有片段：\n",
			n, p.Pattern, orNone(p.Formation), orNone(p.BodyText))
		for _, c := range j.r.Clips {
			fmt.Fprintf(&b, "- %s\n", c.TextJa)
		}
		b.WriteString("剩余候选：\n")
		for _, ci := range j.candIdx {
			c := j.r.Cands[ci]
			fmt.Fprintf(&b, "%d. ja: %s | en: %s | 命中: %s\n", ci, c.TextJa, orNone(c.TextEn), c.Matched)
		}
		fmt.Fprintf(&b, "本点最多再补 %d 条。\n\n", a.pickCount-len(j.r.Clips))
	}
	fmt.Fprintf(&b, `输出 JSON：{"picks":[{"p":0,"items":[{"i":0,"zh":"中文翻译"}]}]}
- i 为剩余候选的原序号；只从该点的剩余候选里选，最多补到每点 %d 条，没有合适的可以少选或空；
- zh 必须是自然中文翻译，不得出现日文假名（人名地名保留汉字），60 字以内；
- 只输出 JSON，不要解释。`, a.pickCount)

	content, err := a.callLLM(ctx, b.String())
	if err != nil {
		return nil, err
	}
	var raw struct {
		Picks []struct {
			P     int `json:"p"`
			Items []struct {
				I  int    `json:"i"`
				ZH string `json:"zh"`
			} `json:"items"`
		} `json:"picks"`
	}
	if err := json.Unmarshal([]byte(llmclient.ExtractJSON(content)), &raw); err != nil {
		return nil, fmt.Errorf("解析 JSON: %w（%s）", err, truncateRunes(content, 200))
	}
	out := map[int][]ClipJSON{}
	for _, pk := range raw.Picks {
		if pk.P < 0 || pk.P >= len(jobs) {
			continue
		}
		j := jobs[pk.P]
		allowed := map[int]bool{}
		for _, ci := range j.candIdx {
			allowed[ci] = true
		}
		used := map[int]bool{}
		var clips []ClipJSON
		for _, it := range pk.Items {
			if !allowed[it.I] || used[it.I] {
				continue
			}
			c := j.r.Cands[it.I]
			zh := strings.TrimSpace(it.ZH)
			src := "llm"
			if zh == "" || runeLen(zh) > 120 || containsKana(zh) {
				if c.TextEn == "" {
					continue
				}
				zh = c.TextEn
				src = "en"
			}
			used[it.I] = true
			clips = append(clips, ClipJSON{
				SegCache:   c.SegCache,
				TextZh:     zh,
				ZhSource:   src,
				MatchStart: c.MatchStart,
				MatchEnd:   c.MatchEnd,
				MatchText:  c.Matched,
				Score:      c.Score,
				SortOrder:  len(j.r.Clips) + len(clips),
			})
			if len(j.r.Clips)+len(clips) >= a.pickCount {
				break
			}
		}
		out[j.pointIdx] = clips
	}
	return out, nil
}

// printClipDist 补充模式收尾：报每点条数分布与总覆盖。
func (a *app) printClipDist(selected []point) {
	dist := map[int]int{}
	withClips, total := 0, 0
	for _, p := range selected {
		r := a.loadResult(p.ID)
		if r == nil || !r.Done {
			continue
		}
		n := len(r.Clips)
		if n > a.pickCount {
			n = a.pickCount
		}
		dist[n]++
		if len(r.Clips) > 0 {
			withClips++
			total += len(r.Clips)
		}
	}
	var parts []string
	for n := 0; n <= a.pickCount; n++ {
		if dist[n] > 0 {
			parts = append(parts, fmt.Sprintf("%d 条:%d 点", n, dist[n]))
		}
	}
	fmt.Printf("\n片段分布：%s\n", strings.Join(parts, "，"))
	fmt.Printf("覆盖：%d/%d 个语法点有原声，共 %d 条\n", withClips, len(selected), total)
}

func examplesLine(exs []example) string {
	var parts []string
	for i, e := range exs {
		if i >= 2 {
			break
		}
		parts = append(parts, fmt.Sprintf("「%s」(%s)", e.Text, truncateRunes(e.Translation, 24)))
	}
	if len(parts) == 0 {
		return "—"
	}
	return strings.Join(parts, "")
}

func containsKana(s string) bool {
	for _, r := range s {
		if (r >= 0x3041 && r <= 0x3096) || (r >= 0x30A1 && r <= 0x30FA) {
			return true
		}
	}
	return false
}

func (a *app) callLLM(ctx context.Context, prompt string) (string, error) {
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(time.Duration(attempt*20) * time.Second):
			}
		}
		cctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		content, pt, ct, err := a.llm.ChatJSONNoThinking(cctx, prompt)
		cancel()
		a.llmCalls++
		a.llmTokens += pt + ct
		if err == nil && strings.TrimSpace(content) != "" {
			return content, nil
		}
		if err == nil {
			err = errors.New("LLM 返回空内容")
		}
		lastErr = err
		fmt.Printf("  (LLM 失败，重试：%v)\n", err)
	}
	return "", lastErr
}

// ---- 结果文件与 SQL ----

func (a *app) resultPath(pointID string) string {
	return filepath.Join(a.outDir, "points", pointID+".json")
}

func (a *app) loadResult(pointID string) *PointResult {
	raw, err := os.ReadFile(a.resultPath(pointID))
	if err != nil {
		return nil
	}
	var r PointResult
	if json.Unmarshal(raw, &r) != nil {
		return nil
	}
	return &r
}

func (a *app) saveResult(r *PointResult) {
	raw, _ := json.MarshalIndent(r, "", " ")
	if err := os.WriteFile(a.resultPath(r.PointID), raw, 0o644); err != nil {
		fmt.Printf("!! 结果写入失败 %s: %v\n", a.resultPath(r.PointID), err)
	}
}

var bookOrder = map[string]int{"初级上": 0, "初级下": 1, "中级上": 2, "中级下": 3, "高级": 4}

func (a *app) emitSQL() error {
	dir := filepath.Join(a.outDir, "points")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var results []*PointResult
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			continue
		}
		var r PointResult
		if json.Unmarshal(raw, &r) != nil || r.PointID == "" {
			continue
		}
		results = append(results, &r)
	}
	sort.Slice(results, func(i, j int) bool {
		bi, bj := bookOrder[results[i].Book], bookOrder[results[j].Book]
		if bi != bj {
			return bi < bj
		}
		if results[i].LessonNo != results[j].LessonNo {
			return results[i].LessonNo < results[j].LessonNo
		}
		return results[i].Seq < results[j].Seq
	})

	var b strings.Builder
	b.WriteString("-- 由 backend/cmd/grammarclipfill 生成。重跑导入时整点替换该点的原声片段。\n")
	b.WriteString("BEGIN;\n")
	clips := 0
	pointsDone := 0
	for _, r := range results {
		if !r.Done {
			continue
		}
		pointsDone++
		fmt.Fprintf(&b, "DELETE FROM grammar_clip WHERE point_id = %s;\n", sqlStr(r.PointID))
		for _, c := range r.Clips {
			clips++
			zh := "NULL"
			if c.TextZh != "" {
				zh = sqlStr(c.TextZh)
			}
			fmt.Fprintf(&b, "INSERT INTO grammar_clip (point_id, segment_id, text_ja, text_zh, text_en, zh_source, "+
				"match_start, match_end, match_text, start_ms, end_ms, media_id, media_name, episode, episode_title, "+
				"image_url, audio_url, video_url, score, sort_order) VALUES (%s,%s,%s,%s,%s,%s,%d,%d,%s,%d,%d,%s,%s,%d,%s,%s,%s,%s,%f,%d);\n",
				sqlStr(r.PointID), sqlStr(c.SegmentID), sqlStr(c.TextJa), zh, sqlStr(c.TextEn), sqlStr(c.ZhSource),
				c.MatchStart, c.MatchEnd, sqlStr(c.MatchText), c.StartMs, c.EndMs,
				sqlStr(c.MediaID), sqlStr(c.MediaName), c.Episode, sqlStr(c.EpisodeTitle),
				sqlStr(c.ImageURL), sqlStr(c.AudioURL), sqlStr(c.VideoURL), c.Score, c.SortOrder)
		}
	}
	b.WriteString("COMMIT;\n")
	path := filepath.Join(a.outDir, "grammar-clip.sql")
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		return err
	}
	fmt.Printf("SQL：%s（%d 个点 / %d 条片段）\n", path, pointsDone, clips)
	return nil
}

func sqlStr(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func (a *app) printReport(selected []point) {
	zero := 0
	var zeroParts []string
	withClips := 0
	clips := 0
	for _, p := range selected {
		r := a.loadResult(p.ID)
		if r == nil || !r.Done {
			zero++
			zeroParts = append(zeroParts, p.ID+"(未跑完)")
			continue
		}
		if len(r.Clips) == 0 {
			zero++
			zeroParts = append(zeroParts, p.ID+"「"+truncateRunes(p.Pattern, 20)+"」")
			continue
		}
		withClips++
		clips += len(r.Clips)
	}
	fmt.Printf("\n覆盖：%d/%d 个语法点有原声，共 %d 条；无原声 %d 个\n",
		withClips, len(selected), clips, zero)
	if len(zeroParts) > 0 {
		max := 40
		if len(zeroParts) < max {
			max = len(zeroParts)
		}
		fmt.Printf("无原声清单（前 %d）：%s\n", max, strings.Join(zeroParts[:max], "、"))
	}
}
