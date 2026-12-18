package vocabanim

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/internal/review"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type object = map[string]any
type word struct{ Key, Surface, Reading, Meaning string }
type episode struct {
	ID       string
	Duration float64
	Words    []word
}
type Handler struct {
	pool     *pgxpool.Pool
	raw      []byte
	episodes map[string]episode
}

func NewHandler(pool *pgxpool.Pool) *Handler {
	h := &Handler{pool: pool}
	paths := []string{"../web/vocab-animation/index.json", "web/vocab-animation/index.json"}
	if p := os.Getenv("VOCAB_ANIMATION_INDEX"); p != "" {
		paths = []string{p}
	}
	for _, p := range paths {
		data, err := os.ReadFile(p)
		if os.IsNotExist(err) {
			continue
		}
		if err == nil {
			if eps, err := parse(data); err == nil {
				h.raw = data
				h.episodes = eps
				return h
			}
		}
		log.Print("单词小剧场清单读取或校验失败")
		return h
	}
	log.Print("找不到单词小剧场清单 index.json")
	return h
}

var validID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,100}$")

func parse(data []byte) (map[string]episode, error) {
	var m struct {
		Version  int
		Episodes []episode
	}
	bad := errors.New("invalid animation manifest")
	if json.Unmarshal(data, &m) != nil || m.Version < 1 || len(m.Episodes) == 0 {
		return nil, bad
	}
	eps := map[string]episode{}
	keys := map[string]bool{}
	for _, ep := range m.Episodes {
		if !validID.MatchString(ep.ID) || eps[ep.ID].ID != "" || ep.Duration <= 0 || len(ep.Words) == 0 {
			return nil, bad
		}
		for _, w := range ep.Words {
			if !validID.MatchString(w.Key) || keys[w.Key] || w.Surface == "" || w.Reading == "" {
				return nil, bad
			}
			keys[w.Key] = true
		}
		eps[ep.ID] = ep
	}
	return eps, nil
}
func (ep episode) find(key string) word {
	for _, w := range ep.Words {
		if w.Key == key {
			return w
		}
	}
	return word{}
}

type candidate struct {
	id, surface, reading, meaning string
	days, errs                    int
	due, result, status           string
	today, ready                  bool
}

// 外来语的 reading 有时是英文。只按词面筛选，读音和释义用于同形词消歧。
func match(w word, rows []candidate) *candidate {
	var best *candidate
	score := -1
	for i, c := range rows {
		if c.surface != w.Surface {
			continue
		}
		n := 0
		if c.reading == w.Reading {
			n += 2
		}
		if w.Meaning != "" && strings.Contains(c.meaning, w.Meaning) {
			n++
		}
		if n > score {
			best = &rows[i]
			score = n
		}
	}
	return best
}

type querier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func candidates(ctx context.Context, q querier, uid string, surfaces []string) ([]candidate, error) {
	rows, err := q.Query(ctx, `SELECT w.id,w.surface,coalesce(w.reading,''),coalesce(w.meaning,''),
 coalesce(c.interval_days,0),coalesce(c.error_count,0),coalesce(c.due_date::text,''),
 coalesce(c.last_result,''),coalesce(c.status,''),coalesce(c.updated_at::date=current_date,false),
 coalesce(c.status='learning' and c.due_date<=current_date,false)
 FROM word w LEFT JOIN word_review_item c ON c.word_id=w.id AND c.user_id=w.user_id
 WHERE w.user_id=$1 AND w.surface=ANY($2) ORDER BY w.id`, uid, surfaces)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (candidate, error) {
		var c candidate
		err := r.Scan(&c.id, &c.surface, &c.reading, &c.meaning, &c.days, &c.errs, &c.due, &c.result, &c.status, &c.today, &c.ready)
		return c, err
	})
}

func (h *Handler) Overview(w http.ResponseWriter, r *http.Request) { h.list(w, r, false) }
func (h *Handler) Due(w http.ResponseWriter, r *http.Request)      { h.list(w, r, true) }
func (h *Handler) list(w http.ResponseWriter, r *http.Request, onlyDue bool) {
	ctx := r.Context()
	uid := auth.FromContext(ctx)
	var m object
	if json.Unmarshal(h.raw, &m) != nil {
		httpx.Err(w, httpx.Internal("剧集清单不可用"))
		return
	}
	surfaces := []string{}
	for _, ep := range h.episodes {
		for _, x := range ep.Words {
			surfaces = append(surfaces, x.Surface)
		}
	}
	cs, err := candidates(ctx, h.pool, uid, surfaces)
	fail := func() { httpx.Err(w, httpx.Internal("读取学习记录失败")) }
	if err != nil {
		fail()
		return
	}
	var progress, history map[string]object
	err = h.pool.QueryRow(ctx, `SELECT jsonb_object_agg(episode_id,to_jsonb(p)-'user_id')
 FROM vocab_animation_progress p WHERE user_id=$1`, uid).Scan(&progress)
	if err != nil {
		fail()
		return
	}
	err = h.pool.QueryRow(ctx, `SELECT jsonb_object_agg(k,v) FROM (
 SELECT coalesce(word_id,word_key) k,jsonb_build_object(
 'said',count(*) filter(where rating='said'),'thought',count(*) filter(where rating='thought'),
 'total',count(*),'last',(array_agg(jsonb_build_object('rating',rating,'hint_level',hint_level,'created_at',created_at,'today',created_at::date=current_date) ORDER BY created_at DESC,id DESC))[1]) v
 FROM vocab_animation_recall WHERE user_id=$1 GROUP BY 1) s`, uid).Scan(&history)
	if err != nil {
		fail()
		return
	}
	due := []object{}
	seen := map[string]bool{}
	var next object
	for _, entry := range m["episodes"].([]any) {
		ep := entry.(object)
		id := ep["id"].(string)
		p := progress[id]
		state := "watch"
		switch {
		case p["test_completed_at"] != nil:
			state = "done"
		case p["video_completed_at"] != nil:
			state = "test"
		case p["watched_seconds"] != nil && p["watched_seconds"].(float64) > 0:
			state = "continue"
		}
		ep["progress"] = p
		ep["state"] = state
		if next == nil || next["state"] == "done" {
			if state == "watch" && next != nil {
				state = "next"
			}
			next = object{"episode_id": id, "state": state}
		}
		for i, raw := range ep["words"].([]any) {
			item := raw.(object)
			x := h.episodes[id].Words[i]
			item["episode_id"] = id
			item["word_id"] = nil
			item["due"] = false
			stats := history[x.Key]
			if c := match(x, cs); c != nil {
				if history[c.id] != nil {
					stats = history[c.id]
				}
				item["word_id"] = c.id
				item["interval_days"] = c.days
				item["due_date"] = c.due
				item["last_result"] = c.result
				item["error_count"] = c.errs
				item["status"] = c.status
				item["due"] = c.ready
				if c.ready && !seen[c.id] {
					due = append(due, item)
					seen[c.id] = true
				}
			}
			item["stats"] = stats
			item["last_recall"] = stats["last"]
		}
	}
	sort.SliceStable(due, func(i, j int) bool {
		a, b := due[i], due[j]
		if a["due_date"] == b["due_date"] {
			return a["error_count"].(int) > b["error_count"].(int)
		}
		return a["due_date"].(string) < b["due_date"].(string)
	})
	if onlyDue {
		m = object{}
	} else {
		m["next"] = next
	}
	m["due_words"] = due
	m["due_count"] = len(due)
	httpx.WriteJSON(w, 200, m)
}

var feedback = map[string]string{"said": "记住了，过几天再见", "thought": "再巩固一下", "forgot": "明天再见面", "watch_forgot": "已加入待复习"}

func grade(rating string, hint int) (string, review.Result, bool) {
	if rating == "said" && hint > 0 {
		rating = "thought"
	}
	if rating == "said" || rating == "thought" {
		return rating, review.Pass, rating == "thought"
	}
	return rating, review.Fail, false
}
func shouldApply(passed, failed bool, result review.Result) bool {
	return !failed && (!passed || result == review.Fail)
}
func (h *Handler) Recall(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Episode string `json:"episode_id"`
		Word    string `json:"word_key"`
		Rating  string `json:"rating"`
		Hint    int    `json:"hint_level"`
		Key     string `json:"key,omitempty"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	x := h.episodes[req.Episode].find(req.Word)
	if x.Key == "" || feedback[req.Rating] == "" || req.Hint < 0 || req.Hint > 2 {
		httpx.Err(w, httpx.BadRequest("INVALID_RECALL", "请检查剧集、单词和评分"))
		return
	}
	ctx := r.Context()
	uid := auth.FromContext(ctx)
	if req.Key != "" && r.Header.Get("Idempotency-Key") == "" {
		r.Header.Set("Idempotency-Key", req.Key)
	}
	rating, result, hint := grade(req.Rating, req.Hint)
	review.Submit(w, r, h.pool, uid, "animation:"+req.Word, req, func(tx pgx.Tx) (map[string]any, error) {
		rows, err := candidates(ctx, tx, uid, []string{x.Surface})
		if err != nil {
			return nil, err
		}
		var id *string
		var card review.WordState
		updated := false
		msg := "已记录动画回想，尚未关联背词卡"
		if c := match(x, rows); c != nil {
			id = &c.id
			card.Days = c.days
			card.Due = c.due
			var passed, failed bool
			err = tx.QueryRow(ctx, `SELECT count(*) filter(where rating in ('said','thought'))>0,
   count(*) filter(where rating in ('forgot','watch_forgot'))>0
   FROM vocab_animation_recall WHERE user_id=$1 AND word_id=$2 AND created_at>=CURRENT_DATE`, uid, id).Scan(&passed, &failed)
			if err != nil {
				return nil, err
			}
			passed = passed || (c.today && c.result == "pass")
			failed = failed || (c.today && c.result == "fail")
			msg = "今天已经记过了"
			if shouldApply(passed, failed, result) {
				card, err = review.ApplyWord(ctx, tx, uid, c.id, result, hint)
				if err != nil {
					return nil, err
				}
				updated = true
				msg = feedback[rating]
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO vocab_animation_recall(id,user_id,word_id,episode_id,word_key,clip_key,rating,hint_level)
   VALUES($1,$2,$3,$4,$5,$5,$6,$7)`, ulid.MustNew(), uid, id, req.Episode, req.Word, rating, req.Hint)
		if err != nil {
			return nil, err
		}
		var stats object
		err = tx.QueryRow(ctx, `SELECT jsonb_build_object('total',count(*),
  'said',count(*) filter(where rating='said'),'thought',count(*) filter(where rating='thought'),
  'forgot',count(*) filter(where rating='forgot'),'watch_forgot',count(*) filter(where rating='watch_forgot'))
  FROM vocab_animation_recall WHERE user_id=$1 AND (word_id=$2 OR ($2 IS NULL AND word_id IS NULL AND word_key=$3))`, uid, id, req.Word).Scan(&stats)
		return object{"ok": true, "word_key": req.Word, "word_id": id, "review_updated": updated, "rating": rating,
			"interval_days": card.Days, "due_date": card.Due, "weak_pass": card.WeakPass, "feedback": msg, "stats": stats}, err
	})
}

func (h *Handler) Progress(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Episode string `json:"episode_id"`
		Seconds int    `json:"watched_seconds"`
		Video   bool   `json:"video_completed"`
		Test    bool   `json:"test_completed"`
		Clip    string `json:"last_clip"`
		Mode    string `json:"last_mode"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	ep, ok := h.episodes[req.Episode]
	if !ok || (req.Clip != "" && ep.find(req.Clip).Key == "") || (req.Mode != "" && req.Mode != "story" && req.Mode != "test" && req.Mode != "review") {
		httpx.Err(w, httpx.BadRequest("INVALID_PROGRESS", "无效的剧集进度"))
		return
	}
	var p object
	err := h.pool.QueryRow(r.Context(), `INSERT INTO vocab_animation_progress AS p
 (user_id,episode_id,watched_seconds,video_completed_at,test_completed_at,last_clip,last_mode)
 VALUES($1,$2,$3,CASE WHEN $4 THEN now() END,CASE WHEN $5 THEN now() END,nullif($6,''),nullif($7,''))
 ON CONFLICT(user_id,episode_id) DO UPDATE SET
 watched_seconds=greatest(p.watched_seconds,excluded.watched_seconds),
 video_completed_at=coalesce(p.video_completed_at,excluded.video_completed_at),
 test_completed_at=coalesce(p.test_completed_at,excluded.test_completed_at),
 last_clip=coalesce(excluded.last_clip,p.last_clip),last_mode=coalesce(excluded.last_mode,p.last_mode),updated_at=now()
 RETURNING to_jsonb(p)-'user_id'`, auth.FromContext(r.Context()), req.Episode, max(0, min(req.Seconds, int(ep.Duration)+2)), req.Video, req.Test, req.Clip, req.Mode).Scan(&p)
	if err != nil {
		httpx.Err(w, httpx.Internal("未能保存剧集进度"))
		return
	}
	httpx.WriteJSON(w, 200, p)
}
