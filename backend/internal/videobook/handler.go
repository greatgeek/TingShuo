// Package videobook 提供影视本（句子级视频卡流）的只读内容接口。
// 内容全局共享，由离线管线导入；媒体走 /media（MEDIA_DIR）。
package videobook

import (
	"encoding/json"
	"net/http"
	"sort"

	"github.com/go-chi/chi/v5"
	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct{ pool *pgxpool.Pool }

func NewHandler(pool *pgxpool.Pool) *Handler { return &Handler{pool: pool} }

type seriesItem struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	TitleJA      string `json:"title_ja"`
	Description  string `json:"description"`
	EpisodeCount int    `json:"episode_count"`
}

type episodeItem struct {
	ID            string `json:"id"`
	SeriesID      string `json:"series_id"`
	EpNo          int    `json:"ep_no"`
	Title         string `json:"title"`
	DurationMS    int    `json:"duration_ms"`
	SentenceCount int    `json:"sentence_count"`
}

type sentenceItem struct {
	Seq         int             `json:"seq"`
	StartMS     int             `json:"start_ms"`
	EndMS       int             `json:"end_ms"`
	Text        string          `json:"text"`
	Ruby        json.RawMessage `json:"ruby_tokens"`
	Translation *string         `json:"translation"`
	ClipURL     string          `json:"clip_url"`
	Flag        string          `json:"flag"`
	Words       json.RawMessage `json:"words"`
	Grammar     json.RawMessage `json:"grammar"`
	Phrases     json.RawMessage `json:"phrases"`
	Analysis    json.RawMessage `json:"analysis"`
}

type wordItem struct {
	Word     string `json:"word"`
	Reading  string `json:"reading"`
	POS      string `json:"pos"`
	Count    int    `json:"count"`
	Meaning  string `json:"meaning"`
	FirstSeq int    `json:"first_seq"`
}

type grammarItem struct {
	ID          string          `json:"id"`
	Pattern     string          `json:"pattern"`
	Explanation string          `json:"explanation"`
	Examples    json.RawMessage `json:"examples"`
}

// Series GET /videobooks/series：剧列表。
func (h *Handler) Series(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(), `
		SELECT s.id, s.title, s.title_ja, s.description,
		       (SELECT count(*) FROM video_episode e WHERE e.series_id = s.id)
		FROM video_series s
		ORDER BY s.sort_order, s.id`)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()
	items := []seriesItem{}
	for rows.Next() {
		var it seriesItem
		if err := rows.Scan(&it.ID, &it.Title, &it.TitleJA, &it.Description, &it.EpisodeCount); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		items = append(items, it)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

// Episodes GET /videobooks/series/{id}/episodes：某剧的集列表。
func (h *Handler) Episodes(w http.ResponseWriter, r *http.Request) {
	seriesID := chi.URLParam(r, "id")
	var title, titleJA, desc string
	err := h.pool.QueryRow(r.Context(), `
		SELECT title, title_ja, description FROM video_series WHERE id = $1`, seriesID).
		Scan(&title, &titleJA, &desc)
	if err != nil {
		httpx.Err(w, httpx.NotFound("影视本不存在"))
		return
	}
	rows, err := h.pool.Query(r.Context(), `
		SELECT id, series_id, ep_no, title, duration_ms, sentence_count
		FROM video_episode WHERE series_id = $1 ORDER BY ep_no`, seriesID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()
	items := []episodeItem{}
	for rows.Next() {
		var it episodeItem
		if err := rows.Scan(&it.ID, &it.SeriesID, &it.EpNo, &it.Title, &it.DurationMS, &it.SentenceCount); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		items = append(items, it)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"series": map[string]any{"id": seriesID, "title": title, "title_ja": titleJA, "description": desc},
		"items":  items,
	})
}

// Sentences GET /videobooks/episodes/{id}/sentences：一集的全部句卡。
func (h *Handler) Sentences(w http.ResponseWriter, r *http.Request) {
	epID := chi.URLParam(r, "id")
	var ep episodeItem
	err := h.pool.QueryRow(r.Context(), `
		SELECT id, series_id, ep_no, title, duration_ms, sentence_count
		FROM video_episode WHERE id = $1`, epID).
		Scan(&ep.ID, &ep.SeriesID, &ep.EpNo, &ep.Title, &ep.DurationMS, &ep.SentenceCount)
	if err != nil {
		httpx.Err(w, httpx.NotFound("剧集不存在"))
		return
	}
	rows, err := h.pool.Query(r.Context(), `
		SELECT seq, start_ms, end_ms, text, ruby_tokens, translation, clip_path, flag, words, grammar, phrases, analysis
		FROM video_sentence WHERE episode_id = $1 ORDER BY seq`, epID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()
	items := []sentenceItem{}
	for rows.Next() {
		var it sentenceItem
		var rubyRaw, wordsRaw, grammarRaw, phrasesRaw, analysisRaw []byte
		var clip string
		if err := rows.Scan(&it.Seq, &it.StartMS, &it.EndMS, &it.Text, &rubyRaw, &it.Translation, &clip, &it.Flag, &wordsRaw, &grammarRaw, &phrasesRaw, &analysisRaw); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		it.Ruby = json.RawMessage(rubyRaw)
		it.Words = json.RawMessage(wordsRaw)
		it.Grammar = json.RawMessage(grammarRaw)
		it.Phrases = json.RawMessage(phrasesRaw)
		it.Analysis = json.RawMessage(analysisRaw)
		it.ClipURL = "/media/" + clip
		items = append(items, it)
	}
	// 生词若已在用户生词库里，打标并排到后面：先学没收录的，减少重复
	if uid := auth.FromContext(r.Context()); uid != "" {
		rows2, err := h.pool.Query(r.Context(), `SELECT surface FROM word WHERE user_id = $1`, uid)
		if err == nil {
			known := map[string]bool{}
			for rows2.Next() {
				var sf string
				if rows2.Scan(&sf) == nil {
					known[sf] = true
				}
			}
			rows2.Close()
			type sWord struct {
				Word       string          `json:"word"`
				Reading    string          `json:"reading"`
				POS        string          `json:"pos"`
				Surface    string          `json:"surface,omitempty"`
				Meaning    string          `json:"meaning"`
				Phrases    json.RawMessage `json:"phrases,omitempty"`
				Forms      json.RawMessage `json:"forms,omitempty"`
				InNotebook bool            `json:"in_notebook,omitempty"`
			}
			for i := range items {
				if len(items[i].Words) == 0 || string(items[i].Words) == "null" {
					continue
				}
				var ws []sWord
				if json.Unmarshal(items[i].Words, &ws) != nil {
					continue
				}
				for k := range ws {
					ws[k].InNotebook = known[ws[k].Word]
				}
				sort.SliceStable(ws, func(a, b int) bool { return !ws[a].InNotebook && ws[b].InNotebook })
				if b, err := json.Marshal(ws); err == nil {
					items[i].Words = b
				}
			}
		}
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"episode": ep, "items": items})
}

// Words GET /videobooks/episodes/{id}/words：本集生词统计。
func (h *Handler) Words(w http.ResponseWriter, r *http.Request) {
	epID := chi.URLParam(r, "id")
	rows, err := h.pool.Query(r.Context(), `
		SELECT word, reading, pos, cnt, meaning, first_seq
		FROM video_word WHERE episode_id = $1 ORDER BY cnt DESC, first_seq`, epID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()
	items := []wordItem{}
	for rows.Next() {
		var it wordItem
		if err := rows.Scan(&it.Word, &it.Reading, &it.POS, &it.Count, &it.Meaning, &it.FirstSeq); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		items = append(items, it)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

// Grammar GET /videobooks/episodes/{id}/grammar：本集语法点。
func (h *Handler) Grammar(w http.ResponseWriter, r *http.Request) {
	epID := chi.URLParam(r, "id")
	rows, err := h.pool.Query(r.Context(), `
		SELECT id, pattern, explanation, examples
		FROM video_grammar WHERE episode_id = $1 ORDER BY sort_order`, epID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()
	items := []grammarItem{}
	for rows.Next() {
		var it grammarItem
		var exRaw []byte
		if err := rows.Scan(&it.ID, &it.Pattern, &it.Explanation, &exRaw); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		it.Examples = json.RawMessage(exRaw)
		items = append(items, it)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}
