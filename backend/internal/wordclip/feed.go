package wordclip

// 刷视频卡片流：把生词本某一课的词按词序、片段顺序铺平成一条可竖滑的视频流。
// 缺原声且从没搜过的词顺带入队补抓；搜过没结果的词不自动重试，避免重复烧配额。

import (
	"encoding/json"
	"net/http"
	"unicode"

	"github.com/go-chi/chi/v5"
	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
)

type feedClip struct {
	SegmentID  string `json:"segment_id"`
	TextJa     string `json:"text_ja"`
	TextZh     string `json:"text_zh"`
	MatchStart int    `json:"match_start"`
	MatchEnd   int    `json:"match_end"`
	StartMs    int    `json:"start_ms"`
	EndMs      int    `json:"end_ms"`
	DurationMs int    `json:"duration_ms"`
	MediaName  string `json:"media_name"`
	Episode    int    `json:"episode"`
	ImageURL   string `json:"image_url"`
	VideoURL   string `json:"video_url"`
	Ruby       [][]any `json:"ruby"`
}

// clipRuby 把选句时存下的逐词读音整理成振假名 token：[[词面, 平假名读音|null, 辞书形], ...]。
// 只给含汉字的词注音；读音须是纯假名，异常读音（与词面相同、夹汉字/拉丁）宁缺勿错。
// 辞书形供点词查词用（行っ → 行く），与词面相同则省略。
func clipRuby(tokensJSON string) [][]any {
	var toks []struct {
		S string `json:"s"`
		R string `json:"r"`
		D string `json:"d"`
	}
	if json.Unmarshal([]byte(tokensJSON), &toks) != nil || len(toks) == 0 {
		return nil
	}
	out := make([][]any, 0, len(toks))
	for _, t := range toks {
		var rd any
		if hasKanji(t.S) {
			if r := rubyReading(t.R); r != "" {
				rd = r
			}
		}
		base := ""
		if t.D != t.S {
			base = t.D
		}
		out = append(out, []any{t.S, rd, base})
	}
	return out
}

func hasKanji(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Scripts["Han"], r) {
			return true
		}
	}
	return false
}

func rubyReading(r string) string {
	h := kataToHira(r)
	if h == "" {
		return ""
	}
	for _, c := range h {
		if !(c >= 0x3041 && c <= 0x3096) && c != 0x30FC {
			return ""
		}
	}
	return h
}

type feedCard struct {
	WordID    string `json:"word_id"`
	Surface   string `json:"surface"`
	Reading   string `json:"reading"`
	Meaning   string `json:"meaning"`
	ClipIndex int    `json:"clip_index"`
	ClipTotal int    `json:"clip_total"`
	feedClip
}

type feedWord struct {
	id      string
	surface string
	reading string
	meaning string
	key     string
	clips   []feedClip
}

// Feed GET /notebooks/dir/{dir_id}/feed —— 本目录的刷视频卡片流。
func (h *Handler) Feed(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	dirID := chi.URLParam(r, "dir_id")

	var nbID string
	if err := h.pool.QueryRow(r.Context(), `
		SELECT d.notebook_id FROM notebook_dir d
		JOIN notebook nb ON nb.id = d.notebook_id
		WHERE d.id = $1 AND nb.user_id = $2`, dirID, userID).Scan(&nbID); err != nil {
		httpx.Err(w, httpx.NotFound("目录不存在或不属于当前用户"))
		return
	}

	if h.cli != nil {
		if _, err := h.pool.Exec(r.Context(), `
			INSERT INTO word_clip_queue (word_key, surface, reading, meaning)
			SELECT DISTINCT word_clip_key(w.surface, w.reading), w.surface,
			       COALESCE(w.reading, ''), COALESCE(w.meaning, '')
			FROM notebook_word nw
			JOIN word w ON w.id = nw.word_id
			WHERE nw.dir_id = $1
			  AND NOT EXISTS (SELECT 1 FROM word_clip c
			                  WHERE c.word_key = word_clip_key(w.surface, w.reading))
			  AND NOT EXISTS (SELECT 1 FROM word_clip_queue q
			                  WHERE q.word_key = word_clip_key(w.surface, w.reading))
			ON CONFLICT DO NOTHING`, dirID); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT nw.word_id, w.surface, COALESCE(w.reading, ''), COALESCE(w.meaning, ''),
		       word_clip_key(w.surface, w.reading),
		       COALESCE(c.segment_id, ''), COALESCE(c.text_ja, ''),
		       COALESCE(NULLIF(c.text_zh, ''), c.text_en, ''),
		       COALESCE(c.match_start, 0), COALESCE(c.match_end, 0),
		       COALESCE(c.start_ms, 0), COALESCE(c.end_ms, 0),
		       COALESCE(c.media_name, ''), COALESCE(c.episode, 0),
		       COALESCE(c.image_url, ''), COALESCE(c.video_url, ''),
		       COALESCE(c.tokens::text, '[]')
		FROM notebook_word nw
		JOIN word w ON w.id = nw.word_id
		LEFT JOIN word_clip c ON c.word_key = word_clip_key(w.surface, w.reading)
		WHERE nw.dir_id = $1
		ORDER BY nw.sort_order, w.surface, c.sort_order`, dirID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()

	order := []*feedWord{}
	index := map[string]*feedWord{}
	keys := []string{}
	for rows.Next() {
		var id, surface, reading, meaning, key string
		var tokensJSON string
		var c feedClip
		if err := rows.Scan(&id, &surface, &reading, &meaning, &key,
			&c.SegmentID, &c.TextJa, &c.TextZh,
			&c.MatchStart, &c.MatchEnd, &c.StartMs, &c.EndMs,
			&c.MediaName, &c.Episode, &c.ImageURL, &c.VideoURL, &tokensJSON); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		wr := index[id]
		if wr == nil {
			wr = &feedWord{id: id, surface: surface, reading: reading, meaning: meaning, key: key}
			index[id] = wr
			order = append(order, wr)
			keys = append(keys, key)
		}
		if c.SegmentID == "" || c.VideoURL == "" {
			continue
		}
		c.DurationMs = c.EndMs - c.StartMs
		c.Ruby = clipRuby(tokensJSON)
		if h.mediaRoot != "" {
			if c.ImageURL != "" {
				c.ImageURL = clipMediaPath("image", c.SegmentID, c.ImageURL)
			}
			c.VideoURL = clipMediaPath("video", c.SegmentID, c.VideoURL)
		}
		wr.clips = append(wr.clips, c)
	}
	if rows.Err() != nil {
		httpx.Err(w, httpx.Internal(rows.Err().Error()))
		return
	}

	cards := []feedCard{}
	withClips := 0
	for _, wr := range order {
		if len(wr.clips) == 0 {
			continue
		}
		withClips++
		for i, c := range wr.clips {
			cards = append(cards, feedCard{
				WordID: wr.id, Surface: wr.surface, Reading: wr.reading, Meaning: wr.meaning,
				ClipIndex: i + 1, ClipTotal: len(wr.clips), feedClip: c,
			})
		}
	}

	pending := 0
	if len(keys) > 0 {
		_ = h.pool.QueryRow(r.Context(), `
			SELECT count(*) FROM word_clip_queue
			WHERE word_key = ANY($1) AND status IN ('pending', 'running')`, keys).Scan(&pending)
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":        cards,
		"words":        len(order),
		"with_clips":   withClips,
		"missing":      len(order) - withClips,
		"pending":      pending,
		"enabled":      h.cli != nil,
		"max_per_word": maxClips,
	})
}
