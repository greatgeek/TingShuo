// Package training 听力+背诵训练：从课文本逐句资产生成每日队列（到期复习 + 新句），
// 记录听懂/背出等级与下次复习日。
package training

import (
	"context"
	"encoding/json"
	"math/rand"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var cst = time.FixedZone("CST", 8*3600)

type Handler struct {
	pool *pgxpool.Pool
}

func NewHandler(pool *pgxpool.Pool) *Handler { return &Handler{pool: pool} }

type lineData struct {
	LessonID    string          `json:"lesson_id"`
	LessonNo    int             `json:"lesson_no"`
	LessonTitle string          `json:"lesson_title"`
	LineNo      int             `json:"line_no"`
	LineID      string          `json:"line_id"`
	StartMS     int             `json:"start_ms"`
	EndMS       int             `json:"end_ms"`
	Text        string          `json:"text"`
	Translation string          `json:"translation"`
	Ruby        json.RawMessage `json:"ruby"`
	Speakers    []string        `json:"speakers"`
	Scene       string          `json:"scene"`
	ListenLevel int             `json:"listen_level"`
	ReciteLevel int             `json:"recite_level"`
	Pending     bool            `json:"pending"`
}

type Question struct {
	Kind     string   `json:"kind"` // meaning | keyword
	Prompt   string   `json:"prompt"`
	Options  []string `json:"options"`
	Answer   int      `json:"answer"`
	Critical bool     `json:"critical,omitempty"`
	Word     string   `json:"word,omitempty"`
}

type lineView struct {
	lineData
	Kind      string     `json:"kind"` // due | new
	Questions []Question `json:"questions"`
}

type lessonPick struct {
	ID       string
	Title    string
	LessonNo int
	NewLeft  int
}

func (h *Handler) today() time.Time {
	now := time.Now().In(cst)
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, cst)
}

func (h *Handler) Summary(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	ctx := r.Context()
	today := h.today()
	pref := prefLessonNo(r)
	var due int
	_ = h.pool.QueryRow(ctx, `
		SELECT count(*) FROM recitation_train t
		WHERE t.user_id = $1 AND (
		  (t.listen_due IS NOT NULL AND t.listen_due <= $2 AND t.listen_level < 3)
		  OR (t.recite_due IS NOT NULL AND t.recite_due <= $2 AND (t.recite_level < 3 OR t.pending))
		)`, uid, today).Scan(&due)
	pick, _ := h.pickNewLesson(ctx, uid, pref)
	newCount := 0
	if pick.NewLeft > 0 {
		newCount = pick.NewLeft
		if newCount > 5 {
			newCount = 5
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"due_count": due, "new_count": newCount,
		"lesson_id": pick.ID, "lesson_no": pick.LessonNo, "lesson_title": pick.Title,
	})
}

// pickNewLesson：优先当前课次（前端传入或最近练过的课），否则按教材顺序找第一课还有未开始句的课文。
func (h *Handler) pickNewLesson(ctx context.Context, uid string, pref int) (lessonPick, error) {
	if pref <= 0 {
		pref = h.lastLessonNo(ctx, uid)
	}
	var p lessonPick
	err := h.pool.QueryRow(ctx, `
		SELECT l.id, l.lesson_no, l.title,
		       count(*) FILTER (WHERE t.user_id IS NULL) AS new_left
		FROM recitation_lesson l
		JOIN recitation_line rl ON rl.lesson_id = l.id
		LEFT JOIN recitation_train t
		  ON t.lesson_id = l.id AND t.line_no = rl.line_no AND t.user_id = $1
		GROUP BY l.id, l.lesson_no, l.title, l.sort_order
		HAVING count(*) FILTER (WHERE t.user_id IS NULL) > 0
		ORDER BY (l.lesson_no = $2) DESC, l.sort_order, l.lesson_no
		LIMIT 1`, uid, pref).Scan(&p.ID, &p.LessonNo, &p.Title, &p.NewLeft)
	if err == pgx.ErrNoRows {
		return p, nil
	}
	return p, err
}

func (h *Handler) lastLessonNo(ctx context.Context, uid string) int {
	var no int
	_ = h.pool.QueryRow(ctx, `
		SELECT l.lesson_no FROM recitation_train t
		JOIN recitation_lesson l ON l.id = t.lesson_id
		WHERE t.user_id = $1 ORDER BY t.updated_at DESC LIMIT 1`, uid).Scan(&no)
	if no > 0 {
		return no
	}
	_ = h.pool.QueryRow(ctx, `
		SELECT l.lesson_no FROM recitation_progress p
		JOIN recitation_lesson l ON l.id = p.lesson_id
		WHERE p.user_id = $1 ORDER BY p.updated_at DESC LIMIT 1`, uid).Scan(&no)
	return no
}

func prefLessonNo(r *http.Request) int {
	n, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("lesson_no")))
	if n < 0 || n > 999 {
		return 0
	}
	return n
}

func (h *Handler) Today(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	ctx := r.Context()
	today := h.today()
	due, err := h.dueLines(ctx, uid, today)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	pick, _ := h.pickNewLesson(ctx, uid, prefLessonNo(r))
	newLines := []lineData{}
	if pick.ID != "" {
		newLines, err = h.newLines(ctx, uid, pick.ID)
		if err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	}
	// 同一句不重复出现
	seen := map[string]bool{}
	for _, l := range due {
		seen[l.LessonID+"\x1f"+itoa(l.LineNo)] = true
	}
	queuedNew := []lineData{}
	for _, l := range newLines {
		k := l.LessonID + "\x1f" + itoa(l.LineNo)
		if !seen[k] {
			seen[k] = true
			queuedNew = append(queuedNew, l)
		}
	}
	pools := map[string][]poolLine{}
	pool := func(id string) []poolLine {
		if p, ok := pools[id]; ok {
			return p
		}
		p, _ := h.lessonPool(ctx, id)
		pools[id] = p
		return p
	}
	views := []lineView{}
	for _, l := range due {
		views = append(views, lineView{lineData: l, Kind: "due", Questions: buildQuestions(l, pool(l.LessonID))})
	}
	for _, l := range queuedNew {
		views = append(views, lineView{lineData: l, Kind: "new", Questions: buildQuestions(l, pool(l.LessonID))})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items": views, "due_count": len(due), "new_count": len(queuedNew),
		"lesson_id": pick.ID, "lesson_no": pick.LessonNo, "lesson_title": pick.Title,
	})
}

func (h *Handler) dueLines(ctx context.Context, uid string, today time.Time) ([]lineData, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT t.lesson_id, l.lesson_no, l.title, rl.line_no, rl.id,
		       rl.start_ms, rl.end_ms, rl.text, rl.translation,
		       COALESCE(rl.ruby_tokens, '[]'::jsonb), rl.speakers, rl.scene,
		       t.listen_level, t.recite_level, t.pending
		FROM recitation_train t
		JOIN recitation_line rl ON rl.lesson_id = t.lesson_id AND rl.line_no = t.line_no
		JOIN recitation_lesson l ON l.id = t.lesson_id
		WHERE t.user_id = $1 AND (
		  (t.listen_due IS NOT NULL AND t.listen_due <= $2 AND t.listen_level < 3)
		  OR (t.recite_due IS NOT NULL AND t.recite_due <= $2 AND (t.recite_level < 3 OR t.pending))
		)
		ORDER BY t.pending DESC,
		         LEAST(COALESCE(t.listen_due, DATE '9999-12-31'), COALESCE(t.recite_due, DATE '9999-12-31')),
		         l.sort_order, rl.line_no
		LIMIT 4`, uid, today)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []lineData{}
	for rows.Next() {
		l, err := scanLine(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, nil
}

func (h *Handler) newLines(ctx context.Context, uid, lessonID string) ([]lineData, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT l.id, l.lesson_no, l.title, rl.line_no, rl.id,
		       rl.start_ms, rl.end_ms, rl.text, rl.translation,
		       COALESCE(rl.ruby_tokens, '[]'::jsonb), rl.speakers, rl.scene,
		       0, 0, false
		FROM recitation_line rl
		JOIN recitation_lesson l ON l.id = rl.lesson_id
		LEFT JOIN recitation_train t
		  ON t.lesson_id = rl.lesson_id AND t.line_no = rl.line_no AND t.user_id = $1
		WHERE rl.lesson_id = $2 AND t.user_id IS NULL
		ORDER BY rl.line_no
		LIMIT 5`, uid, lessonID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []lineData{}
	for rows.Next() {
		l, err := scanLine(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, nil
}

func scanLine(rows pgx.Rows) (lineData, error) {
	var l lineData
	var ruby, speakers []byte
	if err := rows.Scan(&l.LessonID, &l.LessonNo, &l.LessonTitle, &l.LineNo, &l.LineID,
		&l.StartMS, &l.EndMS, &l.Text, &l.Translation, &ruby, &speakers, &l.Scene,
		&l.ListenLevel, &l.ReciteLevel, &l.Pending); err != nil {
		return l, err
	}
	l.Ruby = json.RawMessage(ruby)
	_ = json.Unmarshal(speakers, &l.Speakers)
	if l.Speakers == nil {
		l.Speakers = []string{}
	}
	return l, nil
}

type poolLine struct {
	No          int
	Translation string
	Ruby        json.RawMessage
}

func (h *Handler) lessonPool(ctx context.Context, lessonID string) ([]poolLine, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT line_no, COALESCE(translation,''), COALESCE(ruby_tokens,'[]'::jsonb)
		FROM recitation_line WHERE lesson_id = $1 ORDER BY line_no`, lessonID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []poolLine{}
	for rows.Next() {
		var p poolLine
		var ruby []byte
		if rows.Scan(&p.No, &p.Translation, &ruby) == nil {
			p.Ruby = json.RawMessage(ruby)
			out = append(out, p)
		}
	}
	return out, nil
}

var stopWords = map[string]bool{
	"は": true, "が": true, "を": true, "に": true, "で": true, "と": true, "も": true,
	"の": true, "へ": true, "や": true, "か": true, "ね": true, "よ": true, "な": true,
	"だ": true, "です": true, "ます": true, "ました": true, "ません": true, "て": true,
	"た": true, "って": true, "から": true, "まで": true, "より": true, "ほど": true,
	"だけ": true, "しか": true, "でも": true, "そして": true, "それ": true, "これ": true,
	"あれ": true, "ここ": true, "そこ": true, "あそこ": true, "この": true, "その": true,
	"あの": true, "どの": true, "いる": true, "ある": true, "する": true, "なる": true,
}

var criticalRe = regexp.MustCompile(`[0-9０-９]|何|ない|ません|ました|ます|ください|から|まで|でも|しかし|けど|ので|のに`)

func isPunctishToken(s string) bool {
	for _, r := range s {
		switch r {
		case '。', '、', '！', '？', '!', '?', ',', '.', '，', '・', '「', '」', '『', '』', '（', '）', '(', ')', ' ', '　', '…':
			continue
		}
		return false
	}
	return true
}

func hasKanji(s string) bool {
	for _, r := range s {
		if (r >= '\u4e00' && r <= '\u9fff') || r == '々' || (r >= '\u3400' && r <= '\u4dbf') {
			return true
		}
	}
	return false
}

func contentTokens(raw []byte) []string {
	var toks [][]any
	if json.Unmarshal(raw, &toks) != nil {
		return nil
	}
	out := []string{}
	seen := map[string]bool{}
	for _, t := range toks {
		if len(t) == 0 {
			continue
		}
		s, _ := t[0].(string)
		if s == "" || seen[s] || stopWords[s] || isPunctishToken(s) {
			continue
		}
		if !hasKanji(s) && len([]rune(s)) < 2 {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}

func buildQuestions(line lineData, pool []poolLine) []Question {
	qs := []Question{}
	// 中文大意
	if strings.TrimSpace(line.Translation) != "" {
		cands := []string{}
		seen := map[string]bool{line.Translation: true}
		for _, p := range pool {
			if p.No == line.LineNo {
				continue
			}
			t := strings.TrimSpace(p.Translation)
			if t == "" || seen[t] {
				continue
			}
			seen[t] = true
			cands = append(cands, t)
		}
		sort.Slice(cands, func(i, j int) bool {
			return abs(len([]rune(cands[i]))-len([]rune(line.Translation))) <
				abs(len([]rune(cands[j]))-len([]rune(line.Translation)))
		})
		if len(cands) >= 2 {
			cands = cands[:2]
			opts := append([]string{line.Translation}, cands...)
			rand.Shuffle(len(opts), func(i, j int) { opts[i], opts[j] = opts[j], opts[i] })
			ans := 0
			for i, o := range opts {
				if o == line.Translation {
					ans = i
				}
			}
			qs = append(qs, Question{Kind: "meaning", Prompt: "这句话的中文大意是？", Options: opts, Answer: ans})
		}
	}
	// 关键词
	tokens := contentTokens(line.Ruby)
	sort.Slice(tokens, func(i, j int) bool {
		ci, cj := criticalRe.MatchString(tokens[i]), criticalRe.MatchString(tokens[j])
		if ci != cj {
			return ci
		}
		return len([]rune(tokens[i])) > len([]rune(tokens[j]))
	})
	own := map[string]bool{}
	for _, t := range tokens {
		own[t] = true
	}
	distract := []string{}
	seen := map[string]bool{}
	for _, p := range pool {
		if p.No == line.LineNo {
			continue
		}
		for _, t := range contentTokens(p.Ruby) {
			if own[t] || seen[t] {
				continue
			}
			seen[t] = true
			distract = append(distract, t)
		}
	}
	for _, word := range tokens {
		if len(qs) >= 3 {
			break
		}
		opts := []string{}
		poolCopy := append([]string(nil), distract...)
		rand.Shuffle(len(poolCopy), func(i, j int) { poolCopy[i], poolCopy[j] = poolCopy[j], poolCopy[i] })
		sort.SliceStable(poolCopy, func(i, j int) bool {
			return abs(len([]rune(poolCopy[i]))-len([]rune(word))) <
				abs(len([]rune(poolCopy[j]))-len([]rune(word)))
		})
		for _, d := range poolCopy {
			if len(opts) >= 3 {
				break
			}
			if d != word {
				opts = append(opts, d)
			}
		}
		if len(opts) < 3 {
			continue
		}
		opts = append(opts, word)
		rand.Shuffle(len(opts), func(i, j int) { opts[i], opts[j] = opts[j], opts[i] })
		ans := 0
		for i, o := range opts {
			if o == word {
				ans = i
			}
		}
		qs = append(qs, Question{Kind: "keyword", Prompt: "听发音，选出句子里出现的词", Options: opts, Answer: ans, Critical: criticalRe.MatchString(word), Word: word})
	}
	if len(qs) == 0 {
		return qs
	}
	return qs
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := []byte{}
	for n > 0 {
		digits = append([]byte{byte('0' + n%10)}, digits...)
		n /= 10
	}
	return string(digits)
}

type resultReq struct {
	LessonID string `json:"lesson_id"`
	LineNo   int    `json:"line_no"`
	Kind     string `json:"kind"` // listen | recite
	Passed   bool   `json:"passed"`
	Hinted   bool   `json:"hinted"`
	Self     bool   `json:"self"`
	Pending  bool   `json:"pending"`
}

func (h *Handler) Result(w http.ResponseWriter, r *http.Request) {
	uid := auth.FromContext(r.Context())
	var req resultReq
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	if req.LessonID == "" || req.LineNo <= 0 || (req.Kind != "listen" && req.Kind != "recite") {
		httpx.Err(w, httpx.BadRequest("BAD_RESULT", "训练结果不完整"))
		return
	}
	ctx := r.Context()
	var exists int
	if err := h.pool.QueryRow(ctx, `
		SELECT count(1) FROM recitation_line WHERE lesson_id = $1 AND line_no = $2`,
		req.LessonID, req.LineNo).Scan(&exists); err != nil || exists == 0 {
		httpx.Err(w, httpx.BadRequest("BAD_LINE", "课文行不存在"))
		return
	}
	today := h.today()
	var listenLevel, reciteLevel, reciteStep int
	var recentRaw []byte
	var pending bool
	var lastListen, lastRecite *time.Time
	err := h.pool.QueryRow(ctx, `
		SELECT listen_level, listen_recent, recite_level, recite_step, pending, last_listen_at, last_recite_at
		FROM recitation_train WHERE user_id = $1 AND lesson_id = $2 AND line_no = $3`,
		uid, req.LessonID, req.LineNo).Scan(&listenLevel, &recentRaw, &reciteLevel, &reciteStep, &pending, &lastListen, &lastRecite)
	if err != nil && err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	recent := []bool{}
	if len(recentRaw) > 0 {
		_ = json.Unmarshal(recentRaw, &recent)
	}
	listenDue := time.Time{}
	reciteDue := time.Time{}
	var listenDueP, reciteDueP *time.Time
	_ = h.pool.QueryRow(ctx, `
		SELECT listen_due, recite_due FROM recitation_train
		WHERE user_id = $1 AND lesson_id = $2 AND line_no = $3`,
		uid, req.LessonID, req.LineNo).Scan(&listenDueP, &reciteDueP)
	if listenDueP != nil {
		listenDue = *listenDueP
	}
	if reciteDueP != nil {
		reciteDue = *reciteDueP
	}

	if req.Kind == "listen" {
		recent = append(recent, req.Passed)
		if len(recent) > 5 {
			recent = recent[len(recent)-5:]
		}
		if req.Passed {
			if listenLevel < 3 {
				listenLevel++
			}
			listenDue = today.AddDate(0, 0, []int{0, 1, 3, 7}[listenLevel])
		} else {
			listenDue = today.AddDate(0, 0, 1)
			fails := 0
			for i := len(recent) - 1; i >= 0 && len(recent)-i <= 3; i-- {
				if !recent[i] {
					fails++
				}
			}
			if fails >= 3 && listenLevel > 0 {
				listenLevel--
			}
		}
		lastListen = &today
	} else {
		if req.Self || req.Pending {
			pending = true
			reciteDue = today.AddDate(0, 0, 1)
		} else if req.Passed {
			pending = false
			if req.Hinted {
				if reciteLevel < 1 {
					reciteLevel = 1
				}
				reciteStep = 0
				reciteDue = today.AddDate(0, 0, 1)
			} else {
				reciteStep++
				if reciteStep > 5 {
					reciteStep = 5
				}
				if reciteLevel < 2 {
					reciteLevel = 2
				}
				if reciteStep >= 2 {
					reciteLevel = 3
				}
				reciteDue = today.AddDate(0, 0, []int{0, 1, 3, 7, 14, 30}[reciteStep])
			}
		} else {
			reciteDue = today.AddDate(0, 0, 1)
		}
		lastRecite = &today
	}

	recentJSON, _ := json.Marshal(recent)
	var listenArg, reciteArg any
	if !listenDue.IsZero() {
		listenArg = listenDue
	}
	if !reciteDue.IsZero() {
		reciteArg = reciteDue
	}
	_, err = h.pool.Exec(ctx, `
		INSERT INTO recitation_train
		  (user_id, lesson_id, line_no, listen_level, listen_recent, listen_due,
		   recite_level, recite_step, recite_due, pending, last_listen_at, last_recite_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
		ON CONFLICT (user_id, lesson_id, line_no) DO UPDATE SET
		  listen_level = EXCLUDED.listen_level,
		  listen_recent = EXCLUDED.listen_recent,
		  listen_due = EXCLUDED.listen_due,
		  recite_level = EXCLUDED.recite_level,
		  recite_step = EXCLUDED.recite_step,
		  recite_due = EXCLUDED.recite_due,
		  pending = EXCLUDED.pending,
		  last_listen_at = COALESCE(EXCLUDED.last_listen_at, recitation_train.last_listen_at),
		  last_recite_at = COALESCE(EXCLUDED.last_recite_at, recitation_train.last_recite_at),
		  updated_at = now()`,
		uid, req.LessonID, req.LineNo, listenLevel, recentJSON, listenArg,
		reciteLevel, reciteStep, reciteArg, pending, lastListen, lastRecite)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ok": true, "listen_level": listenLevel, "recite_level": reciteLevel,
		"pending": pending, "listen_due": listenDue.Format("2006-01-02"), "recite_due": reciteDue.Format("2006-01-02"),
	})
}
