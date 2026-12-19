package english

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
)

type update struct {
	Slot    string          `json:"slot"`
	Value   json.RawMessage `json:"value"`
	Publish bool            `json:"publish"`
	Remove  bool            `json:"remove"`
}
type folder struct {
	Name  string   `json:"name"`
	Words []string `json:"words"`
}
type book struct {
	Name string   `json:"name"`
	Dirs []folder `json:"dirs"`
}

var slotName = regexp.MustCompile(`^(read|recite|mark|quiz|game|book|follow|film|feed|pod|stage|story|card):[a-z0-9-]{1,64}$`)

// Only English progress types can be stored. Shared books are checked separately.
func (h *Handler) validProgress(slot string, raw json.RawMessage) bool {
	kind, key, _ := strings.Cut(slot, ":")
	var number int
	var grade string
	var position struct {
		Line int  `json:"line"`
		Done bool `json:"done"`
	}
	switch kind {
	case "recite", "read":
		return json.Unmarshal(raw, &position) == nil && position.Line >= 0 && position.Line < h.lengths[key]
	case "film", "story":
		return json.Unmarshal(raw, &number) == nil && number >= 0 && number < h.lengths[key]
	case "stage", "mark", "quiz":
		if json.Unmarshal(raw, &grade) != nil {
			return false
		}
		switch kind {
		case "stage":
			return h.lengths[key] == -2 && (grade == "pass" || grade == "again")
		case "mark":
			return h.lengths[key] == -1 && (grade == "pass" || grade == "fail")
		default:
			return grade == "ok" || grade == "wrong"
		}
	case "game":
		return json.Unmarshal(raw, &number) == nil && number >= 0 && number <= 5
	case "pod":
		return h.lengths[key] > 0 && json.Unmarshal(raw, &number) == nil && number >= 0 && number <= 86400
	case "feed":
		return key == "daily" && json.Unmarshal(raw, &number) == nil && number >= 0
	case "follow":
		return string(raw) == "true"
	case "card":
		var card struct {
			Due   string `json:"due"`
			Level int    `json:"level"`
		}
		if json.Unmarshal(raw, &card) != nil || card.Level < 0 || card.Level > 5 {
			return false
		}
		_, err := time.Parse("2006-01-02", card.Due)
		return err == nil
	}
	return false
}

func (h *Handler) validateUpdate(u *update) bool {
	if !slotName.MatchString(u.Slot) || len(u.Value) > 32768 {
		return false
	}
	if u.Remove {
		return true
	}
	if len(u.Value) == 0 || string(u.Value) == "null" {
		return false
	}
	if !strings.HasPrefix(u.Slot, "book:") {
		return !u.Publish && len(u.Value) <= 256 && h.validProgress(u.Slot, u.Value)
	}
	var b book
	if json.Unmarshal(u.Value, &b) != nil || len(b.Dirs) == 0 || len(b.Dirs) > 50 {
		return false
	}
	valid := func(s string) bool { return strings.TrimSpace(s) != "" && len([]rune(s)) <= 40 }
	if !valid(b.Name) {
		return false
	}
	total := 0
	for _, d := range b.Dirs {
		if !valid(d.Name) || d.Words == nil {
			return false
		}
		for _, key := range d.Words {
			if h.lengths[key] != -2 {
				return false
			}
			total++
		}
	}
	// Do not expose arbitrary private fields in public books.
	u.Value, _ = json.Marshal(b)
	return !u.Publish || total > 0
}

func (h *Handler) Workspace(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	uid := auth.FromContext(ctx)
	if r.Method == "GET" {
		var result json.RawMessage
		err := h.Pool.QueryRow(ctx, `SELECT json_build_object(
 'mine',COALESCE((SELECT json_object_agg(slot,json_build_object('data',value,'shared',published,'id',public_id))
 FROM language_workspace WHERE language='en' AND user_id=$1),'{}'),
 'library',COALESCE((SELECT json_agg(json_build_object('id',public_id,'data',value) ORDER BY updated_at DESC)
 FROM language_workspace WHERE $2::boolean AND language='en' AND published AND slot LIKE 'book:%'),'[]'))`, uid, r.URL.Query().Get("library") == "1").Scan(&result)
		if err != nil {
			httpx.Err(w, httpx.Internal("读取英语资料失败"))
			return
		}
		httpx.WriteJSON(w, 200, result)
		return
	}
	var u update
	if e := httpx.Decode(r, &u); e != nil {
		httpx.Err(w, e)
		return
	}
	if !h.validateUpdate(&u) {
		httpx.Err(w, httpx.BadRequest("INVALID_WORK", "请检查名称、目录或单词，共享词本不能为空"))
		return
	}
	var err error
	if u.Remove {
		_, err = h.Pool.Exec(ctx, `DELETE FROM language_workspace WHERE user_id=$1 AND language='en' AND slot=$2`, uid, u.Slot)
	} else {
		_, err = h.Pool.Exec(ctx, `INSERT INTO language_workspace(user_id,language,slot,value,published)
 VALUES($1,'en',$2,$3,$4) ON CONFLICT(user_id,language,slot) DO UPDATE SET value=EXCLUDED.value,published=EXCLUDED.published,updated_at=now()`, uid, u.Slot, u.Value, u.Publish)
	}
	if err != nil {
		httpx.Err(w, httpx.Internal("保存英语资料失败"))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
