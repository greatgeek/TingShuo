package wordclip

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
)

const grammarMaxClips = 6

// GrammarClips GET /grammar/points/{id}/clips —— 语法点的影视原声。
// 内容全局共享，由离线管线预生成；这里只读，无队列与「获取更多」。
func (h *Handler) GrammarClips(w http.ResponseWriter, r *http.Request) {
	pointID := chi.URLParam(r, "id")

	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		`SELECT EXISTS (SELECT 1 FROM grammar_point WHERE id = $1)`, pointID).Scan(&exists); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if !exists {
		httpx.Err(w, httpx.NotFound("语法点不存在"))
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT segment_id, text_ja, text_zh, text_en, zh_source,
		       match_start, match_end, match_text, start_ms, end_ms,
		       media_id, media_name, episode, episode_title,
		       image_url, audio_url, video_url
		FROM grammar_clip
		WHERE point_id = $1
		ORDER BY sort_order
		LIMIT $2`, pointID, grammarMaxClips)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()
	items := []clipItem{}
	for rows.Next() {
		var it clipItem
		if err := rows.Scan(&it.SegmentID, &it.TextJa, &it.TextZh, &it.TextEn, &it.ZhSource,
			&it.MatchStart, &it.MatchEnd, &it.MatchText, &it.StartMs, &it.EndMs,
			&it.MediaID, &it.MediaName, &it.Episode, &it.EpisodeTitle,
			&it.ImageURL, &it.AudioURL, &it.VideoURL); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		it.DurationMs = it.EndMs - it.StartMs
		if h.mediaRoot != "" {
			if it.ImageURL != "" {
				it.ImageURL = clipMediaPath("image", it.SegmentID, it.ImageURL)
			}
			if it.AudioURL != "" {
				it.AudioURL = clipMediaPath("audio", it.SegmentID, it.AudioURL)
			}
			if it.VideoURL != "" {
				it.VideoURL = clipMediaPath("video", it.SegmentID, it.VideoURL)
			}
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"count": len(items),
	})
}
