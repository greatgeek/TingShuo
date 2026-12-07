package word

import (
	"net/http"

	"github.com/greatgeek/TingShuo/backend/internal/httpx"
)

// Origins GET /words/origins：全站片假名外来语原形缓存。
// 数据量很小（数百条），登录后一次性下发，前端各词卡共用。
func (h *Handler) Origins(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(), `
		SELECT surface, reading, lang, lang_label, origin, kind, note
		FROM word_origin
		WHERE origin <> ''
		ORDER BY surface, reading`)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()

	type item struct {
		Surface   string `json:"surface"`
		Reading   string `json:"reading"`
		Lang      string `json:"lang"`
		LangLabel string `json:"lang_label"`
		Origin    string `json:"origin"`
		Kind      string `json:"kind"`
		Note      string `json:"note"`
	}
	items := []item{}
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.Surface, &it.Reading, &it.Lang, &it.LangLabel, &it.Origin, &it.Kind, &it.Note); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		items = append(items, it)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}
