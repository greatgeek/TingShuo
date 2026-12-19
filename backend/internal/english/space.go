// Package english keeps the shared, read-only course catalog separate from
// personal progress. Legacy handlers never query these language-scoped rows.
package english

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed courses.json
var courses json.RawMessage

type Handler struct {
	Pool    *pgxpool.Pool
	lengths map[string]int
}

func New(pool *pgxpool.Pool) *Handler {
	var books []struct {
		ID           string
		Lines, Words []json.RawMessage
	}
	if err := json.Unmarshal(courses, &books); err != nil {
		panic(err)
	}
	h := &Handler{pool, map[string]int{}}
	for _, b := range books {
		h.lengths[b.ID] = len(b.Lines)
		for i := range b.Lines {
			h.lengths[fmt.Sprintf("%s-s%d", b.ID, i)] = -1
		}
		for i := range b.Words {
			h.lengths[fmt.Sprintf("%s-w%d", b.ID, i)] = -2
		}
	}
	return h
}

func (h *Handler) Read(w http.ResponseWriter, r *http.Request) {
	var out json.RawMessage
	err := h.Pool.QueryRow(r.Context(), `
 WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date AS today)
 SELECT json_build_object(
 'items',COALESCE((SELECT json_agg(json_build_object('kind',kind,'item',item,'step',step,'line',line,'done',completed,'due',due,'streak',streak) ORDER BY updated_at DESC)
 FROM language_item WHERE user_id=$1 AND language='en'),'[]'),
 'today',today,'seconds',COALESCE((SELECT seconds FROM language_day WHERE user_id=$1 AND language='en' AND day=today),0),
 'total',COALESCE((SELECT sum(seconds) FROM language_day WHERE user_id=$1 AND language='en'),0)
 ) FROM d`, auth.FromContext(r.Context())).Scan(&out)
	if err != nil {
		httpx.Err(w, httpx.Internal("读取英语进度失败"))
		return
	}
	httpx.WriteJSON(w, 200, map[string]any{"courses": courses, "state": out, "reference": referenceDir() != ""})
}

type change struct {
	Action  string `json:"action"`
	Kind    string `json:"kind"`
	Item    string `json:"item"`
	Step    int    `json:"step"`
	Line    int    `json:"line"`
	Seconds int    `json:"seconds"`
}

func (h *Handler) valid(c change) bool {
	n := h.lengths[c.Item]
	switch c.Action {
	case "tick":
		return c.Seconds >= 1 && c.Seconds <= 30
	case "progress", "finish":
		return c.Kind == "course" && c.Step >= 0 && c.Step <= 8 && c.Line >= 0 && c.Line < n && (c.Action != "finish" || c.Step == 8)
	case "add", "remove", "pass", "again":
		switch c.Kind {
		case "favorite", "word":
			return (c.Action == "add" || c.Action == "remove") && (n == -2 || (c.Kind == "favorite" && n == -1))
		case "unknown", "missed":
			return n == -2
		case "meaning", "speak":
			return n == -1
		}
	}
	return false
}

func (h *Handler) Write(w http.ResponseWriter, r *http.Request) {
	var c change
	if e := httpx.Decode(r, &c); e != nil {
		httpx.Err(w, e)
		return
	}
	if !h.valid(c) {
		httpx.Err(w, httpx.BadRequest("INVALID_ITEM", "课程或学习操作无效"))
		return
	}
	uid := auth.FromContext(r.Context())
	ctx := r.Context()
	var err error
	switch c.Action {
	case "tick":
		_, err = h.Pool.Exec(ctx, `INSERT INTO language_day(user_id,language,day,seconds)
 VALUES($1,'en',(now() AT TIME ZONE 'Asia/Shanghai')::date,$2)
 ON CONFLICT(user_id,language,day) DO UPDATE SET seconds=least(28800,language_day.seconds+
 least(excluded.seconds,greatest(0,round(extract(epoch from now()-language_day.last_seen))::int))),last_seen=now()`, uid, c.Seconds)
	case "progress", "finish":
		_, err = h.Pool.Exec(ctx, `INSERT INTO language_item(user_id,language,kind,item,step,line,completed)
 VALUES($1,'en','course',$2,$3,$4,$5)
 ON CONFLICT(user_id,language,kind,item) DO UPDATE SET step=excluded.step,line=excluded.line,
 completed=language_item.completed OR excluded.completed,updated_at=now()`, uid, c.Item, c.Step, c.Line, c.Action == "finish")
	case "add":
		_, err = h.Pool.Exec(ctx, `INSERT INTO language_item(user_id,language,kind,item,due)
 VALUES($1,'en',$2,$3,CASE WHEN $2 IN ('word','favorite') THEN NULL ELSE (now() AT TIME ZONE 'Asia/Shanghai')::date END)
 ON CONFLICT DO NOTHING`, uid, c.Kind, c.Item)
	case "remove":
		_, err = h.Pool.Exec(ctx, `DELETE FROM language_item WHERE user_id=$1 AND language='en' AND kind=$2 AND item=$3`, uid, c.Kind, c.Item)
	case "pass", "again":
		_, err = h.Pool.Exec(ctx, `UPDATE language_item SET updated_at=now(),streak=CASE WHEN $4 THEN streak+1 ELSE 0 END,
 due=(now() AT TIME ZONE 'Asia/Shanghai')::date + CASE WHEN $4 THEN (ARRAY[1,3,7,14,30])[least(5,streak+1)] ELSE 0 END
 WHERE user_id=$1 AND language='en' AND kind=$2 AND item=$3 AND due<=(now() AT TIME ZONE 'Asia/Shanghai')::date`, uid, c.Kind, c.Item, c.Action == "pass")
	}
	if err != nil {
		httpx.Err(w, httpx.Internal("保存失败，请重试"))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) Switch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Language string `json:"language"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	if req.Language != "ja" && req.Language != "en" {
		httpx.Err(w, httpx.BadRequest("LANG", "暂不支持该语言"))
		return
	}
	if _, err := h.Pool.Exec(r.Context(), `UPDATE "user" SET target_language=$1,updated_at=now() WHERE id=$2`, req.Language, auth.FromContext(r.Context())); err != nil {
		httpx.Err(w, httpx.Internal("切换失败"))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
