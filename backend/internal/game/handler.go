// Package game 训练场：从生词本目录与语法例句自动生成短局（听辨/拼写/拼句/原声），
// 记录成绩与错误标签，错词回流现有背词 SRS。题目运行时生成，不新增题库。
package game

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"regexp"
	"sort"
	"strings"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	pool *pgxpool.Pool
}

func NewHandler(pool *pgxpool.Pool) *Handler { return &Handler{pool: pool} }

type wordRow struct {
	ID      string
	Surface string
	Reading string
	Meaning string
	Pos     string
}

type Option struct {
	WordID  string `json:"word_id"`
	Surface string `json:"surface"`
	Reading string `json:"reading"`
	Meaning string `json:"meaning"`
}

type Question struct {
	Kind        string          `json:"kind"`
	WordID      string          `json:"word_id,omitempty"`
	Surface     string          `json:"surface,omitempty"`
	Reading     string          `json:"reading,omitempty"`
	Meaning     string          `json:"meaning,omitempty"`
	Options     []string        `json:"options,omitempty"`
	Answer      string          `json:"answer,omitempty"`
	Tag         string          `json:"tag,omitempty"`
	Gold        bool            `json:"gold,omitempty"`
	Text        string          `json:"text,omitempty"`
	Translation string          `json:"translation,omitempty"`
	Chunks      []string        `json:"chunks,omitempty"`
	Ruby        json.RawMessage `json:"ruby,omitempty"`
	Pattern     string          `json:"pattern,omitempty"`
	Book        string          `json:"book,omitempty"`
	LessonNo    int             `json:"lesson_no,omitempty"`
	AudioURL    string          `json:"audio_url,omitempty"`
	StartMS     int             `json:"start_ms,omitempty"`
	EndMS       int             `json:"end_ms,omitempty"`
	LineNo      int             `json:"line_no,omitempty"`
	LineID      string          `json:"line_id,omitempty"`
	ClipText    string          `json:"clip_text,omitempty"`
	ClipZH      string          `json:"clip_zh,omitempty"`
	WordOptions []Option        `json:"word_options,omitempty"`
	AnswerID    string          `json:"answer_id,omitempty"`
}

type dirInfo struct {
	ID       string
	Name     string
	Book     string
	LessonNo int
	LessonID string
}

var lessonNameRe = regexp.MustCompile(`^第([0-9]+)课$`)
var lessonIDRe = regexp.MustCompile(`-L([0-9]+)(?:$|-)`)
var kanaRe = regexp.MustCompile(`^[ぁ-ゖァ-ヺー・]+$`)

func normalizeGame(g string) string {
	switch g {
	case "listen", "spell", "sentence", "clip", "recite", "revenge":
		return g
	}
	return ""
}

func normalizeDiff(d string) string {
	switch d {
	case "easy", "normal", "hard":
		return d
	}
	return "normal"
}

func (h *Handler) resolveDir(ctx context.Context, uid, dirID string) (dirInfo, error) {
	info := dirInfo{ID: dirID}
	rows, err := h.pool.Query(ctx, `
		WITH RECURSIVE up AS (
			SELECT d.id, d.name, d.parent_id
			FROM notebook_dir d
			JOIN notebook n ON n.id = d.notebook_id
			WHERE d.id = $1 AND n.user_id = $2
			UNION ALL
			SELECT p.id, p.name, p.parent_id
			FROM notebook_dir p JOIN up ON p.id = up.parent_id
		) SELECT id, name FROM up`, dirID, uid)
	if err != nil {
		return info, err
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return info, err
		}
		found = true
		if info.Name == "" {
			info.Name = name
		}
		info.Book = name // 递归从子到根，最后一行即教材根目录名
		if m := lessonNameRe.FindStringSubmatch(name); m != nil {
			info.LessonNo = atoi(m[1])
			info.LessonID = id
		}
	}
	if !found {
		return info, nil
	}
	if info.LessonNo == 0 {
		if m := lessonIDRe.FindStringSubmatch(dirID); m != nil {
			info.LessonNo = atoi(m[1])
		}
	}
	return info, nil
}

func atoi(s string) int {
	n := 0
	for _, r := range s {
		if r < '0' || r > '9' {
			return n
		}
		n = n*10 + int(r-'0')
	}
	return n
}

// Dirs GET /game/dirs：训练场关卡选择（有词的目录，带书册/课次路径）。
func (h *Handler) Dirs(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	ctx := r.Context()
	type dirRec struct {
		ID, Name, Parent, Notebook string
		Sort                       int
	}
	recs := map[string]dirRec{}
	rows, err := h.pool.Query(ctx, `
		SELECT d.id, d.name, COALESCE(d.parent_id,''), n.name, d.sort_order
		FROM notebook_dir d JOIN notebook n ON n.id = d.notebook_id
		WHERE n.user_id = $1`, uid)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	for rows.Next() {
		var d dirRec
		if rows.Scan(&d.ID, &d.Name, &d.Parent, &d.Notebook, &d.Sort) == nil {
			recs[d.ID] = d
		}
	}
	rows.Close()

	counts := map[string]int{}
	rows, err = h.pool.Query(ctx, `
		SELECT nw.dir_id, count(*) FROM notebook_word nw
		JOIN notebook_dir d ON d.id = nw.dir_id
		JOIN notebook n ON n.id = d.notebook_id
		WHERE n.user_id = $1 GROUP BY nw.dir_id`, uid)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	for rows.Next() {
		var id string
		var n int
		if rows.Scan(&id, &n) == nil {
			counts[id] = n
		}
	}
	rows.Close()

	type item struct {
		DirID     string `json:"dir_id"`
		Name      string `json:"name"`
		Title     string `json:"title"`
		Path      string `json:"path"`
		Sub       string `json:"sub"`
		Book      string `json:"book"`
		LessonNo  int    `json:"lesson_no"`
		Notebook  string `json:"notebook"`
		WordCount int    `json:"word_count"`
		Sort      int    `json:"-"`
	}
	items := []item{}
	for id, n := range counts {
		if n <= 0 {
			continue
		}
		d, ok := recs[id]
		if !ok {
			continue
		}
		chain := []dirRec{}
		cur := d
		for i := 0; i < 12; i++ {
			chain = append([]dirRec{cur}, chain...)
			if cur.Parent == "" {
				break
			}
			next, ok := recs[cur.Parent]
			if !ok {
				break
			}
			cur = next
		}
		book := ""
		if len(chain) > 0 {
			book = chain[0].Name
		}
		lessonNo := 0
		names := make([]string, 0, len(chain))
		for _, c := range chain {
			names = append(names, c.Name)
			if m := lessonNameRe.FindStringSubmatch(c.Name); m != nil {
				lessonNo = atoi(m[1])
			}
		}
		if lessonNo == 0 {
			if m := lessonIDRe.FindStringSubmatch(id); m != nil {
				lessonNo = atoi(m[1])
			}
		}
		title := d.Name
		if lessonNo > 0 && !lessonNameRe.MatchString(d.Name) {
			title = fmt.Sprintf("第 %d 课 · %s", lessonNo, d.Name)
		}
		parts := []string{}
		if book != "" {
			parts = append(parts, book)
		}
		if d.Notebook != "" && d.Notebook != book {
			parts = append(parts, d.Notebook)
		}
		parts = append(parts, fmt.Sprintf("%d 词", n))
		items = append(items, item{
			DirID: id, Name: d.Name, Title: title, Path: strings.Join(names, " · "),
			Sub: strings.Join(parts, " · "), Book: book, LessonNo: lessonNo,
			Notebook: d.Notebook, WordCount: n, Sort: d.Sort,
		})
	}
	bookRank := map[string]int{"初级上": 1, "初级下": 2, "中级上": 3, "中级下": 4, "高级": 5}
	sort.Slice(items, func(i, j int) bool {
		a, b := items[i], items[j]
		ra, rb := bookRank[a.Book], bookRank[b.Book]
		if ra != rb {
			if ra == 0 {
				return false
			}
			if rb == 0 {
				return true
			}
			return ra < rb
		}
		if a.LessonNo != b.LessonNo {
			return a.LessonNo < b.LessonNo
		}
		if a.Sort != b.Sort {
			return a.Sort < b.Sort
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.DirID < b.DirID
	})
	if len(items) > 300 {
		items = items[:300]
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

// Stage GET /game/stage?dir_id=：关卡信息、最佳成绩、今日进度、弱点、周报。
func (h *Handler) Stage(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	dirID := strings.TrimSpace(r.URL.Query().Get("dir_id"))
	if dirID == "" {
		httpx.Err(w, httpx.BadRequest("DIR_REQUIRED", "请选择一个生词目录"))
		return
	}
	ctx := r.Context()
	info, err := h.resolveDir(ctx, uid, dirID)
	if err != nil || info.Name == "" {
		httpx.Err(w, httpx.NotFound("目录不存在或不属于当前用户"))
		return
	}
	var wordCount int
	_ = h.pool.QueryRow(ctx, `SELECT count(*) FROM notebook_word WHERE dir_id = $1`, dirID).Scan(&wordCount)

	best := []map[string]any{}
	rows, err := h.pool.Query(ctx, `
		SELECT game, difficulty, best_correct, best_total, best_combo, best_avg_ms, medal
		FROM game_best WHERE user_id = $1 AND dir_id = $2`, uid, dirID)
	if err == nil {
		for rows.Next() {
			var g, d, medal string
			var c, t, combo, avg int
			if rows.Scan(&g, &d, &c, &t, &combo, &avg, &medal) == nil {
				best = append(best, map[string]any{"game": g, "difficulty": d, "correct": c, "total": t, "combo": combo, "avg_ms": avg, "medal": medal})
			}
		}
		rows.Close()
	}

	var today int
	_ = h.pool.QueryRow(ctx, `
		SELECT count(*) FROM game_round
		WHERE user_id = $1 AND dir_id = $2 AND game <> 'revenge' AND created_at::date = CURRENT_DATE`, uid, dirID).Scan(&today)

	weak := []map[string]any{}
	rows, err = h.pool.Query(ctx, `
		SELECT tag, wrong, correct FROM game_weak
		WHERE user_id = $1 AND wrong > 0
		ORDER BY (wrong - correct) DESC, wrong DESC LIMIT 8`, uid)
	if err == nil {
		for rows.Next() {
			var tag string
			var wrong, correct int
			if rows.Scan(&tag, &wrong, &correct) == nil {
				weak = append(weak, map[string]any{"tag": tag, "wrong": wrong, "correct": correct, "hp": maxInt(0, wrong-correct)})
			}
		}
		rows.Close()
	}

	weekly := []map[string]any{}
	rows, err = h.pool.Query(ctx, `
		SELECT key, SUM(value::int) AS n
		FROM game_round, jsonb_each_text(tags)
		WHERE user_id = $1 AND created_at > now() - interval '7 days'
		GROUP BY key ORDER BY n DESC LIMIT 8`, uid)
	if err == nil {
		for rows.Next() {
			var tag string
			var n int
			if rows.Scan(&tag, &n) == nil {
				weekly = append(weekly, map[string]any{"tag": tag, "n": n})
			}
		}
		rows.Close()
	}

	var stamped int
	_ = h.pool.QueryRow(ctx, `
		SELECT count(DISTINCT game) FROM game_best
		WHERE user_id = $1 AND dir_id = $2 AND medal <> ''
		  AND game IN ('listen','spell','sentence')`, uid, dirID).Scan(&stamped)
	var clipWords int
	_ = h.pool.QueryRow(ctx, `
		SELECT count(DISTINCT w.id)
		FROM notebook_word nw
		JOIN word w ON w.id = nw.word_id
		JOIN word_clip wc ON wc.word_key = w.surface || '|' || COALESCE(w.reading,'')
		WHERE nw.dir_id = $1 AND COALESCE(wc.audio_url,'') <> ''`, dirID).Scan(&clipWords)

	var recitation any
	if info.LessonNo > 0 {
		var rid, rtitle string
		var rlines int
		if err := h.pool.QueryRow(ctx, `
			SELECT l.id, l.title,
			       (SELECT count(*) FROM recitation_line rl WHERE rl.lesson_id = l.id)
			FROM recitation_lesson l WHERE l.lesson_no = $1
			ORDER BY l.sort_order, l.id LIMIT 1`, info.LessonNo).Scan(&rid, &rtitle, &rlines); err == nil && rlines > 0 {
			recitation = map[string]any{"lesson_id": rid, "title": rtitle, "line_count": rlines}
		}
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"dir_id": dirID, "dir_name": info.Name, "book": info.Book, "lesson_no": info.LessonNo,
		"word_count": wordCount, "best": best, "today_rounds": today,
		"weak": weak, "weekly": weekly, "stamp": stamped >= 3, "bonus": clipWords >= 4,
		"recitation": recitation,
	})
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// Questions POST /game/questions：生成一局题目。
func (h *Handler) Questions(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	var req struct {
		DirID      string `json:"dir_id"`
		Game       string `json:"game"`
		Difficulty string `json:"difficulty"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	g := normalizeGame(req.Game)
	if g == "" || g == "revenge" {
		httpx.Err(w, httpx.BadRequest("GAME_INVALID", "玩法不正确"))
		return
	}
	diff := normalizeDiff(req.Difficulty)
	ctx := r.Context()
	info, err := h.resolveDir(ctx, uid, req.DirID)
	if err != nil || info.Name == "" {
		httpx.Err(w, httpx.NotFound("目录不存在或不属于当前用户"))
		return
	}
	words, err := h.loadWords(ctx, uid, req.DirID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	var qs []Question
	var recID, recTitle string
	switch g {
	case "listen":
		if len(words) < 4 {
			httpx.Err(w, httpx.BadRequest("TOO_FEW_WORDS", "本课词汇太少，先学几个词再来"))
			return
		}
		qs = listenQuestions(words, diff)
	case "spell":
		if len(words) < 3 {
			httpx.Err(w, httpx.BadRequest("TOO_FEW_WORDS", "本课词汇太少，先学几个词再来"))
			return
		}
		qs = spellQuestions(words, diff)
	case "sentence":
		qs = h.sentenceQuestions(ctx, info, req.DirID)
	case "clip":
		qs = h.clipQuestions(ctx, words)
	case "recite":
		qs, recID, recTitle = h.reciteQuestions(ctx, uid, info)
		if len(qs) == 0 {
			httpx.Err(w, httpx.BadRequest("NO_RECITATION", "本课还没有课文本，先选有课文本的课次"))
			return
		}
	}
	if len(qs) == 0 {
		httpx.Err(w, httpx.BadRequest("NO_MATERIAL", "本关这个玩法的素材不足，换一关试试"))
		return
	}
	if g != "recite" {
		markGold(qs)
	}
	resp := map[string]any{"game": g, "difficulty": diff, "items": qs}
	if recID != "" {
		resp["lesson_id"] = recID
		resp["lesson_title"] = recTitle
	}
	httpx.WriteJSON(w, http.StatusOK, resp)
}

func (h *Handler) loadWords(ctx context.Context, uid, dirID string) ([]wordRow, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT DISTINCT ON (w.id) w.id, w.surface, COALESCE(w.reading,''),
		       COALESCE(w.meaning,''), COALESCE(w.pos,'')
		FROM notebook_word nw
		JOIN word w ON w.id = nw.word_id
		WHERE nw.dir_id = $1 AND w.user_id = $2 AND w.reading IS NOT NULL
		  AND w.reading ~ '^[ぁ-ゖァ-ヺー・]+$'
		ORDER BY w.id, nw.sort_order`, dirID, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []wordRow{}
	for rows.Next() {
		var w wordRow
		if rows.Scan(&w.ID, &w.Surface, &w.Reading, &w.Meaning, &w.Pos) != nil {
			continue
		}
		n := len([]rune(w.Reading))
		if n < 2 || n > 12 || strings.Contains(w.Reading, "・") {
			continue
		}
		out = append(out, w)
	}
	return out, nil
}

func shuffled[T any](in []T) []T {
	out := append([]T(nil), in...)
	rand.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	return out
}

func markGold(qs []Question) {
	if len(qs) < 3 {
		return
	}
	qs[1+rand.Intn(len(qs)-1)].Gold = true
}

func listenQuestions(words []wordRow, diff string) []Question {
	pool := shuffled(words)
	if len(pool) > 10 {
		pool = pool[:10]
	}
	qs := make([]Question, 0, len(pool))
	for _, w := range pool {
		opts, tag := listenOptions(w.Reading, diff)
		if len(opts) < 2 {
			continue
		}
		qs = append(qs, Question{
			Kind: "listen", WordID: w.ID, Surface: w.Surface, Reading: w.Reading,
			Meaning: w.Meaning, Options: opts, Answer: w.Reading, Tag: tag,
		})
	}
	return qs
}

func listenOptions(reading, diff string) ([]string, string) {
	want := 3 // 总选项数
	if diff == "normal" {
		want = 4
	} else if diff == "hard" {
		want = 5
	}
	tag, variants := confusionVariants(reading)
	seen := map[string]bool{reading: true}
	opts := []string{reading}
	for _, v := range variants {
		if len(opts) >= want {
			break
		}
		if validKanaReading(v) && !seen[v] {
			seen[v] = true
			opts = append(opts, v)
		}
	}
	for _, v := range randomKanaSwaps(reading) {
		if len(opts) >= want {
			break
		}
		if !seen[v] {
			seen[v] = true
			opts = append(opts, v)
		}
	}
	return shuffled(opts), tag
}

func validKanaReading(s string) bool {
	n := len([]rune(s))
	return n >= 2 && n <= 12 && kanaRe.MatchString(s) && !strings.Contains(s, "・")
}

func confusionVariants(r string) (string, []string) {
	if strings.Contains(r, "っ") {
		return "促音", sokuonVariants(r)
	}
	if hasLongFeature(r) {
		return "长音", longVariants(r)
	}
	if strings.ContainsAny(r, "ゃゅょ") {
		return "拗音", youonVariants(r)
	}
	if v := voiceVariants(r); len(v) > 0 {
		return "清浊", v
	}
	return "音", randomKanaSwaps(r)
}

func sokuonVariants(r string) []string {
	out := []string{}
	if idx := strings.Index(r, "っ"); idx >= 0 {
		out = append(out, r[:idx]+r[idx+len("っ"):])
		return out
	}
	rs := []rune(r)
	for i := 0; i < len(rs)-1 && i < 3; i++ {
		if rs[i] == 'ん' || rs[i] == 'っ' {
			continue
		}
		out = append(out, string(rs[:i+1])+"っ"+string(rs[i+1:]))
	}
	return out
}

func hasLongFeature(r string) bool {
	if strings.Contains(r, "ー") {
		return true
	}
	rs := []rune(r)
	for i := 0; i < len(rs)-1; i++ {
		p := string(rs[i : i+2])
		switch p {
		case "おう", "えい", "ああ", "いい", "うう", "ええ", "おお":
			return true
		}
	}
	return false
}

func longVariants(r string) []string {
	out := []string{}
	rs := []rune(r)
	for i, ch := range rs {
		if ch == 'ー' {
			out = append(out, string(rs[:i])+string(rs[i+1:]))
			break
		}
	}
	for i := 0; i < len(rs)-1; i++ {
		switch string(rs[i : i+2]) {
		case "おう", "えい", "ああ", "いい", "うう", "ええ", "おお":
			out = append(out, string(rs[:i])+string(rs[i+1:]))
			i = len(rs)
		}
	}
	if len(rs) > 0 {
		last := rs[len(rs)-1]
		switch last {
		case 'お':
			out = append(out, r+"う")
		case 'え':
			out = append(out, r+"い")
		case 'あ', 'い', 'う':
			out = append(out, r+string(last))
		}
	}
	return out
}

func youonVariants(r string) []string {
	out := []string{}
	rs := []rune(r)
	expand := map[rune]rune{'ゃ': 'や', 'ゅ': 'ゆ', 'ょ': 'よ'}
	for i, ch := range rs {
		if full, ok := expand[ch]; ok {
			rs2 := append([]rune(nil), rs...)
			rs2[i] = full
			out = append(out, string(rs2))
			break
		}
	}
	contract := map[rune]rune{'や': 'ゃ', 'ゆ': 'ゅ', 'よ': 'ょ'}
	irow := map[rune]bool{'き': true, 'ぎ': true, 'し': true, 'じ': true, 'ち': true, 'に': true, 'ひ': true, 'び': true, 'ぴ': true, 'み': true, 'り': true}
	for i := 1; i < len(rs); i++ {
		if small, ok := contract[rs[i]]; ok && irow[rs[i-1]] {
			rs2 := append([]rune(nil), rs...)
			rs2[i] = small
			out = append(out, string(rs2))
			break
		}
	}
	return out
}

var dakutenMap = map[rune]rune{
	'か': 'が', 'き': 'ぎ', 'く': 'ぐ', 'け': 'げ', 'こ': 'ご',
	'さ': 'ざ', 'し': 'じ', 'す': 'ず', 'せ': 'ぜ', 'そ': 'ぞ',
	'た': 'だ', 'ち': 'ぢ', 'つ': 'づ', 'て': 'で', 'と': 'ど',
	'は': 'ば', 'ひ': 'び', 'ふ': 'ぶ', 'へ': 'べ', 'ほ': 'ぼ',
	'う': 'ゔ',
}
var handakutenMap = map[rune]rune{'は': 'ぱ', 'ひ': 'ぴ', 'ふ': 'ぷ', 'へ': 'ぺ', 'ほ': 'ぽ'}

func voiceVariants(r string) []string {
	out := []string{}
	rs := []rune(r)
	for i, ch := range rs {
		if v, ok := dakutenMap[ch]; ok {
			rs2 := append([]rune(nil), rs...)
			rs2[i] = v
			out = append(out, string(rs2))
		}
		if v, ok := handakutenMap[ch]; ok {
			rs2 := append([]rune(nil), rs...)
			rs2[i] = v
			out = append(out, string(rs2))
		}
	}
	for i, ch := range rs {
		for base, voiced := range dakutenMap {
			if ch == voiced {
				rs2 := append([]rune(nil), rs...)
				rs2[i] = base
				out = append(out, string(rs2))
				break
			}
		}
		for base, semi := range handakutenMap {
			if ch == semi {
				rs2 := append([]rune(nil), rs...)
				rs2[i] = base
				out = append(out, string(rs2))
				break
			}
		}
		if len(out) >= 6 {
			break
		}
	}
	return out
}

var kanaPool = []rune("あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん")

func randomKanaSwaps(r string) []string {
	rs := []rune(r)
	out := []string{}
	for i := 0; i < len(rs) && len(out) < 4; i++ {
		if !isKanaRune(rs[i]) {
			continue
		}
		for k := 0; k < 12; k++ {
			c := kanaPool[rand.Intn(len(kanaPool))]
			if c == rs[i] {
				continue
			}
			rs2 := append([]rune(nil), rs...)
			rs2[i] = c
			out = append(out, string(rs2))
			break
		}
	}
	return out
}

func isKanaRune(r rune) bool {
	return (r >= 'ぁ' && r <= 'ゖ') || (r >= 'ァ' && r <= 'ヺ') || r == 'ー'
}

func spellQuestions(words []wordRow, diff string) []Question {
	pool := shuffled(words)
	if len(pool) > 8 {
		pool = pool[:8]
	}
	qs := make([]Question, 0, len(pool))
	for _, w := range pool {
		qs = append(qs, Question{
			Kind: "spell", WordID: w.ID, Surface: w.Surface, Reading: w.Reading,
			Meaning: w.Meaning, Answer: w.Reading, Tag: spellTag(w.Reading),
		})
	}
	return qs
}

func spellTag(r string) string {
	if strings.Contains(r, "っ") {
		return "促音"
	}
	if hasLongFeature(r) {
		return "长音"
	}
	if strings.ContainsAny(r, "ゃゅょ") {
		return "拗音"
	}
	if hasVoicedKana(r) {
		return "清浊"
	}
	return "拼写"
}

// hasVoicedKana 只有读音里真的含浊音/半浊音才归到“清浊”
func hasVoicedKana(r string) bool {
	for _, ch := range r {
		switch ch {
		case 'が', 'ぎ', 'ぐ', 'げ', 'ご', 'ざ', 'じ', 'ず', 'ぜ', 'ぞ',
			'だ', 'ぢ', 'づ', 'で', 'ど', 'ば', 'び', 'ぶ', 'べ', 'ぼ',
			'ぱ', 'ぴ', 'ぷ', 'ぺ', 'ぽ', 'ゔ':
			return true
		}
	}
	return false
}

func (h *Handler) reciteQuestions(ctx context.Context, uid string, info dirInfo) ([]Question, string, string) {
	if info.LessonNo <= 0 {
		return nil, "", ""
	}
	var recID, title string
	if err := h.pool.QueryRow(ctx, `
		SELECT id, title FROM recitation_lesson WHERE lesson_no = $1
		ORDER BY sort_order, id LIMIT 1`, info.LessonNo).Scan(&recID, &title); err != nil {
		return nil, "", ""
	}
	rows, err := h.pool.Query(ctx, `
		SELECT rl.id, rl.line_no, rl.start_ms, rl.end_ms, rl.text,
		       COALESCE(rl.translation,''), COALESCE(rl.ruby_tokens,'[]'::jsonb),
		       EXISTS (SELECT 1 FROM recitation_progress rp
		               WHERE rp.user_id = $2 AND rp.lesson_id = $1
		                 AND rp.line_no = rl.line_no AND rp.recited_at IS NOT NULL)
		FROM recitation_line rl WHERE rl.lesson_id = $1
		ORDER BY rl.line_no`, recID, uid)
	if err != nil {
		return nil, "", ""
	}
	type line struct {
		id, text, translation string
		lineNo, start, end    int
		ruby                  []byte
		recited               bool
	}
	lines := []line{}
	for rows.Next() {
		var l line
		if rows.Scan(&l.id, &l.lineNo, &l.start, &l.end, &l.text, &l.translation, &l.ruby, &l.recited) == nil {
			n := len([]rune(strings.TrimSpace(l.text)))
			if n >= 3 && n <= 60 && strings.TrimSpace(l.translation) != "" {
				lines = append(lines, l)
			}
		}
	}
	rows.Close()
	if len(lines) == 0 {
		return nil, "", ""
	}
	picked := []line{}
	for _, l := range lines {
		if !l.recited {
			picked = append(picked, l)
		}
	}
	for _, l := range lines {
		if len(picked) >= 5 {
			break
		}
		if l.recited {
			picked = append(picked, l)
		}
	}
	if len(picked) > 5 {
		picked = picked[:5]
	}
	qs := make([]Question, 0, len(picked))
	for _, l := range picked {
		qs = append(qs, Question{
			Kind: "recite", Text: l.text, Translation: l.translation,
			Ruby: json.RawMessage(l.ruby), StartMS: l.start, EndMS: l.end,
			LineNo: l.lineNo, LineID: l.id, Tag: "背诵",
		})
	}
	return qs, recID, title
}

func (h *Handler) sentenceQuestions(ctx context.Context, info dirInfo, dirID string) []Question {
	type exRow struct {
		pattern     string
		book        string
		lessonNo    int
		text        string
		translation string
		ruby        []byte
	}
	out := []Question{}
	seen := map[string]bool{}
	add := func(e exRow, source string) {
		if len(out) >= 6 || e.text == "" || seen[e.text] || e.translation == "" {
			return
		}
		chunks, ok := chunksFromRuby(e.ruby)
		if !ok || len(chunks) < 4 || len(chunks) > 8 {
			return
		}
		seen[e.text] = true
		out = append(out, Question{
			Kind: "sentence", Text: e.text, Translation: e.translation,
			Chunks: chunks, Ruby: json.RawMessage(e.ruby),
			Pattern: e.pattern, Book: e.book, LessonNo: e.lessonNo, Tag: "语序",
		})
	}
	if info.Book != "" && info.LessonNo > 0 {
		rows, err := h.pool.Query(ctx, `
			SELECT gp.pattern, gp.book, gp.lesson_no, ge.text,
			       COALESCE(ge.translation,''), COALESCE(ge.ruby_tokens,'[]'::jsonb)
			FROM grammar_example ge
			JOIN grammar_point gp ON gp.id = ge.point_id
			WHERE gp.book = $1 AND gp.lesson_no = $2
			  AND COALESCE(ge.translation,'') <> ''
			ORDER BY random() LIMIT 200`, info.Book, info.LessonNo)
		if err == nil {
			for rows.Next() {
				var e exRow
				if rows.Scan(&e.pattern, &e.book, &e.lessonNo, &e.text, &e.translation, &e.ruby) == nil {
					add(e, "grammar")
				}
			}
			rows.Close()
		}
	}
	if len(out) < 4 {
		rows, err := h.pool.Query(ctx, `
			SELECT s.text, COALESCE(s.translation,''), COALESCE(s.ruby_tokens,'[]'::jsonb)
			FROM notebook_sentence s
			JOIN notebook_word nw ON nw.id = s.notebook_word_id
			WHERE nw.dir_id = $1 AND COALESCE(s.translation,'') <> ''
			ORDER BY random() LIMIT 200`, dirID)
		if err == nil {
			for rows.Next() {
				var text, trans string
				var ruby []byte
				if rows.Scan(&text, &trans, &ruby) == nil {
					add(exRow{pattern: "", book: "", lessonNo: 0, text: text, translation: trans, ruby: ruby}, "notebook")
				}
			}
			rows.Close()
		}
	}
	return shuffled(out)
}

func chunksFromRuby(raw []byte) ([]string, bool) {
	var toks [][]any
	if json.Unmarshal(raw, &toks) != nil {
		return nil, false
	}
	chunks := []string{}
	for _, t := range toks {
		if len(t) == 0 {
			continue
		}
		s, _ := t[0].(string)
		if s == "" {
			continue
		}
		if isPunctish(s) && len(chunks) > 0 {
			chunks[len(chunks)-1] += s
			continue
		}
		chunks = append(chunks, s)
	}
	return chunks, len(chunks) > 0
}

func isPunctish(s string) bool {
	for _, r := range s {
		switch r {
		case '。', '、', '！', '？', '!', '?', ',', '.', '，', '・', '「', '」', '『', '』', '（', '）', '(', ')', ' ', '　':
			continue
		}
		return false
	}
	return true
}

func (h *Handler) clipQuestions(ctx context.Context, words []wordRow) []Question {
	if len(words) < 4 {
		return nil
	}
	byID := map[string]wordRow{}
	ids := make([]string, 0, len(words))
	for _, w := range words {
		byID[w.ID] = w
		ids = append(ids, w.ID)
	}
	type clipRow struct {
		id, surface, reading, meaning, url, text, zh string
	}
	clips := map[string]clipRow{}
	rows, err := h.pool.Query(ctx, `
		SELECT w.id, w.surface, COALESCE(w.reading,''), COALESCE(w.meaning,''),
		       wc.audio_url, wc.text_ja, COALESCE(wc.text_zh,'')
		FROM word w
		JOIN word_clip wc ON wc.word_key = w.surface || '|' || COALESCE(w.reading,'')
		WHERE w.id = ANY($1) AND COALESCE(wc.audio_url,'') <> ''
		ORDER BY random()`, ids)
	if err != nil {
		return nil
	}
	for rows.Next() {
		var c clipRow
		if rows.Scan(&c.id, &c.surface, &c.reading, &c.meaning, &c.url, &c.text, &c.zh) == nil {
			if _, ok := clips[c.id]; !ok {
				clips[c.id] = c
			}
		}
	}
	rows.Close()
	if len(clips) < 4 {
		return nil
	}
	clipWords := make([]clipRow, 0, len(clips))
	for _, c := range clips {
		clipWords = append(clipWords, c)
	}
	clipWords = shuffled(clipWords)
	if len(clipWords) > 6 {
		clipWords = clipWords[:6]
	}
	pool := shuffled(words)
	out := make([]Question, 0, len(clipWords))
	for _, c := range clipWords {
		opts := []Option{{WordID: c.id, Surface: c.surface, Reading: c.reading, Meaning: c.meaning}}
		seen := map[string]bool{c.surface: true}
		for _, w := range pool {
			if len(opts) >= 4 {
				break
			}
			if w.ID == c.id || w.Surface == "" || seen[w.Surface] {
				continue
			}
			seen[w.Surface] = true
			opts = append(opts, Option{WordID: w.ID, Surface: w.Surface, Reading: w.Reading, Meaning: w.Meaning})
		}
		for _, w := range pool {
			if len(opts) >= 4 {
				break
			}
			if w.ID == c.id || w.Surface == "" {
				continue
			}
			var dup bool
			for _, o := range opts {
				if o.WordID == w.ID {
					dup = true
				}
			}
			if dup {
				continue
			}
			opts = append(opts, Option{WordID: w.ID, Surface: w.Surface, Reading: w.Reading, Meaning: w.Meaning})
		}
		if len(opts) < 2 {
			continue
		}
		out = append(out, Question{
			Kind: "clip", WordID: c.id, Surface: c.surface, Reading: c.reading, Meaning: c.meaning,
			AudioURL: c.url, ClipText: c.text, ClipZH: c.zh,
			WordOptions: shuffled(opts), AnswerID: c.id, Tag: "听力",
		})
	}
	return out
}

type resultDetail struct {
	Correct bool   `json:"correct"`
	Tag     string `json:"tag"`
	MS      int    `json:"ms"`
	WordID  string `json:"word_id"`
	Self    bool   `json:"self"`
}

var allowedTags = map[string]bool{
	"促音": true, "长音": true, "清浊": true, "拗音": true, "音": true,
	"拼写": true, "语序": true, "听力": true, "背诵": true, "其他": true,
}

// Result POST /game/result：记录成绩、最佳、弱点；错词排进明日 SRS。
func (h *Handler) Result(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	var req struct {
		DirID      string         `json:"dir_id"`
		Game       string         `json:"game"`
		Difficulty string         `json:"difficulty"`
		Timed      bool           `json:"timed"`
		TimedOut   bool           `json:"timed_out"`
		MaxCombo   int            `json:"max_combo"`
		Details    []resultDetail `json:"details"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	g := normalizeGame(req.Game)
	if g == "" || req.DirID == "" || len(req.Details) == 0 || len(req.Details) > 40 {
		httpx.Err(w, httpx.BadRequest("ROUND_INVALID", "本局数据不完整"))
		return
	}
	diff := normalizeDiff(req.Difficulty)
	ctx := r.Context()
	info, err := h.resolveDir(ctx, uid, req.DirID)
	if err != nil || info.Name == "" {
		httpx.Err(w, httpx.NotFound("目录不存在或不属于当前用户"))
		return
	}
	total := len(req.Details)
	correct := 0
	msSum, msN := 0, 0
	tagWrong := map[string]int{}
	type wrongItem struct {
		Tag    string `json:"tag"`
		WordID string `json:"word_id,omitempty"`
		MS     int    `json:"ms"`
	}
	wrongs := []wrongItem{}
	weakDeltas := map[string][2]int{} // tag -> [wrong, correct]
	hasSelf := false
	for _, d := range req.Details {
		if d.Self {
			hasSelf = true
		}
		tag := strings.TrimSpace(d.Tag)
		if !allowedTags[tag] {
			tag = "其他"
		}
		delta := weakDeltas[tag]
		if d.Correct {
			correct++
			delta[1]++
		} else {
			tagWrong[tag]++
			delta[0]++
			wrongs = append(wrongs, wrongItem{Tag: tag, WordID: d.WordID, MS: d.MS})
		}
		weakDeltas[tag] = delta
		if d.MS > 0 && d.MS < 120000 {
			msSum += d.MS
			msN++
		}
	}
	avg := 0
	if msN > 0 {
		avg = msSum / msN
	}
	combo := req.MaxCombo
	if combo < 0 {
		combo = 0
	} else if combo > total {
		combo = total
	}
	tagsJSON, _ := json.Marshal(tagWrong)
	wrongJSON, _ := json.Marshal(wrongs)

	if _, err := h.pool.Exec(ctx, `
		INSERT INTO game_round (id, user_id, dir_id, game, difficulty, timed, total, correct, max_combo, avg_ms, tags, wrong)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		ulid.MustNew(), uid, req.DirID, g, diff, req.Timed, total, correct, combo, avg, tagsJSON, wrongJSON); err != nil {
		httpx.Err(w, httpx.Internal("保存游戏成绩失败: "+err.Error()))
		return
	}

	medal := ""
	if g != "revenge" && !req.TimedOut && !hasSelf && total > 0 {
		acc := float64(correct) / float64(total)
		goldCombo, silverCombo := 8, 5
		if total < goldCombo {
			goldCombo = total
		}
		if total < silverCombo {
			silverCombo = total
		}
		switch {
		case acc >= 0.95 && combo >= goldCombo:
			medal = "gold"
		case acc >= 0.85 && combo >= silverCombo:
			medal = "silver"
		case acc >= 0.70:
			medal = "bronze"
		}
	}
	isBest := false
	if g != "revenge" && !req.TimedOut && !hasSelf {
		var curCorrect, curCombo, curAvg int
		var curMedal string
		err := h.pool.QueryRow(ctx, `
			SELECT best_correct, best_combo, best_avg_ms, medal FROM game_best
			WHERE user_id=$1 AND dir_id=$2 AND game=$3 AND difficulty=$4`,
			uid, req.DirID, g, diff).Scan(&curCorrect, &curCombo, &curAvg, &curMedal)
		if err == nil {
			if betterResult(medal, correct, combo, avg, curMedal, curCorrect, curCombo, curAvg) {
				isBest = true
				_, _ = h.pool.Exec(ctx, `
					UPDATE game_best SET best_correct=$5, best_total=$6, best_combo=$7,
					       best_avg_ms=$8, medal=$9, updated_at=now()
					WHERE user_id=$1 AND dir_id=$2 AND game=$3 AND difficulty=$4`,
					uid, req.DirID, g, diff, correct, total, combo, avg, medal)
			}
		} else {
			isBest = true
			_, _ = h.pool.Exec(ctx, `
				INSERT INTO game_best (user_id, dir_id, game, difficulty, best_correct, best_total,
				                       best_combo, best_avg_ms, medal)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
				ON CONFLICT (user_id, dir_id, game, difficulty) DO UPDATE SET
				  best_correct=EXCLUDED.best_correct, best_total=EXCLUDED.best_total,
				  best_combo=EXCLUDED.best_combo, best_avg_ms=EXCLUDED.best_avg_ms,
				  medal=EXCLUDED.medal, updated_at=now()`,
				uid, req.DirID, g, diff, correct, total, combo, avg, medal)
		}
	}

	for tag, d := range weakDeltas {
		_, _ = h.pool.Exec(ctx, `
			INSERT INTO game_weak (user_id, tag, wrong, correct, updated_at)
			VALUES ($1,$2,$3,$4,now())
			ON CONFLICT (user_id, tag) DO UPDATE SET
			  wrong = game_weak.wrong + EXCLUDED.wrong,
			  correct = game_weak.correct + EXCLUDED.correct,
			  updated_at = now()`, uid, tag, d[0], d[1])
	}

	reviewTomorrow := 0
	if g != "revenge" {
		scheduled := map[string]bool{}
		for _, wrong := range wrongs {
			if wrong.WordID == "" || scheduled[wrong.WordID] {
				continue
			}
			if h.scheduleReview(ctx, uid, wrong.WordID) {
				scheduled[wrong.WordID] = true
				reviewTomorrow++
			}
		}
	}

	var stamped int
	_ = h.pool.QueryRow(ctx, `
		SELECT count(DISTINCT game) FROM game_best
		WHERE user_id=$1 AND dir_id=$2 AND medal<>''
		  AND game IN ('listen','spell','sentence')`, uid, req.DirID).Scan(&stamped)
	var today int
	_ = h.pool.QueryRow(ctx, `
		SELECT count(*) FROM game_round
		WHERE user_id=$1 AND dir_id=$2 AND game<>'revenge' AND created_at::date=CURRENT_DATE`,
		uid, req.DirID).Scan(&today)
	weak := []map[string]any{}
	rows, err := h.pool.Query(ctx, `
		SELECT tag, wrong, correct FROM game_weak
		WHERE user_id=$1 AND wrong>0
		ORDER BY (wrong-correct) DESC, wrong DESC LIMIT 8`, uid)
	if err == nil {
		for rows.Next() {
			var tag string
			var wrong, cor int
			if rows.Scan(&tag, &wrong, &cor) == nil {
				weak = append(weak, map[string]any{"tag": tag, "wrong": wrong, "correct": cor, "hp": maxInt(0, wrong-cor)})
			}
		}
		rows.Close()
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"medal": medal, "is_best": isBest, "today_rounds": today,
		"stamp": stamped >= 3, "review_tomorrow": reviewTomorrow, "weak": weak,
	})
}

func betterResult(medal string, correct, combo, avg int, curMedal string, curCorrect, curCombo, curAvg int) bool {
	rank := map[string]int{"": 0, "bronze": 1, "silver": 2, "gold": 3}
	if rank[medal] != rank[curMedal] {
		return rank[medal] > rank[curMedal]
	}
	if correct != curCorrect {
		return correct > curCorrect
	}
	if combo != curCombo {
		return combo > curCombo
	}
	return avg > 0 && (curAvg == 0 || avg < curAvg)
}

func (h *Handler) scheduleReview(ctx context.Context, uid, wordID string) bool {
	var exists bool
	if err := h.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM word WHERE id=$1 AND user_id=$2)`, wordID, uid).Scan(&exists); err != nil || !exists {
		return false
	}
	_, err := h.pool.Exec(ctx, `
		INSERT INTO word_review_item (id, user_id, word_id, interval_days, due_date, last_result, error_count)
		VALUES ($1,$2,$3,1,CURRENT_DATE+1,'fail',1)
		ON CONFLICT (word_id) DO UPDATE SET
		  interval_days=1, due_date=CURRENT_DATE+1, last_result='fail',
		  error_count=word_review_item.error_count+1, updated_at=now()`,
		ulid.MustNew(), uid, wordID)
	if err != nil {
		return false
	}
	_, _ = h.pool.Exec(ctx, `UPDATE word SET mastery='weak', updated_at=now() WHERE id=$1 AND user_id=$2`, wordID, uid)
	return true
}
