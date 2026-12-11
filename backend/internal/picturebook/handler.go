// Package picturebook 点读绘本：书架、阅读页热区、阅读进度与一键收藏到生词本。
package picturebook

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
)

type Handler struct {
	pool *pgxpool.Pool
}

func NewHandler(pool *pgxpool.Pool) *Handler { return &Handler{pool: pool} }

func mediaURL(p string) string {
	p = strings.TrimPrefix(strings.TrimSpace(p), "/")
	if p == "" {
		return ""
	}
	return "/media/" + p
}

type bookRow struct {
	ID              string
	GroupNo         int
	Seq             int
	Title           string
	PageCount       int
	HasTranslation  bool
	CoverPath       string
	AudioPath       string
	AudioDuration   int
	LastPage        int
	Finished        bool
}

func (h *Handler) loadBooks(ctx context.Context, userID string) ([]bookRow, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT b.id, b.group_no, b.seq, b.title, b.page_count, b.has_translation,
		       b.cover_path, b.audio_path, COALESCE(b.audio_duration_sec, 0),
		       COALESCE(p.last_page, 0), COALESCE(p.finished, false)
		FROM picture_book b
		LEFT JOIN picture_progress p ON p.book_id = b.id AND p.user_id = $1
		ORDER BY b.group_no, b.seq`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []bookRow
	for rows.Next() {
		var b bookRow
		if err := rows.Scan(&b.ID, &b.GroupNo, &b.Seq, &b.Title, &b.PageCount,
			&b.HasTranslation, &b.CoverPath, &b.AudioPath, &b.AudioDuration,
			&b.LastPage, &b.Finished); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// List GET /picturebooks：书架（含每本阅读进度）。
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	books, err := h.loadBooks(r.Context(), userID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	items := make([]map[string]any, 0, len(books))
	for _, b := range books {
		items = append(items, map[string]any{
			"id": b.ID, "group_no": b.GroupNo, "seq": b.Seq, "title": b.Title,
			"page_count": b.PageCount, "has_translation": b.HasTranslation,
			"cover_url": mediaURL(b.CoverPath), "audio_url": mediaURL(b.AudioPath),
			"audio_duration": b.AudioDuration,
			"last_page": b.LastPage, "finished": b.Finished,
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"books": items})
}

type pageRow struct {
	PageNo     int
	ImagePath  string
	ZHImage    *string
	Width      int
	Height     int
}

type hotspotRow struct {
	ID       string
	PageNo   int
	Surface  string
	Lemma    *string
	Reading  *string
	Meaning  string
	POS      *string
	X, Y, W, H float64
}

// Detail GET /picturebooks/{id}：一本书的全部页面与词热区。
func (h *Handler) Detail(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	var b bookRow
	var titleKana *string
	err := h.pool.QueryRow(r.Context(), `
		SELECT b.id, b.group_no, b.seq, b.title, b.title_kana, b.page_count, b.has_translation,
		       b.cover_path, b.audio_path, COALESCE(b.audio_duration_sec, 0),
		       COALESCE(p.last_page, 0), COALESCE(p.finished, false)
		FROM picture_book b
		LEFT JOIN picture_progress p ON p.book_id = b.id AND p.user_id = $2
		WHERE b.id = $1`, bookID, userID).Scan(
		&b.ID, &b.GroupNo, &b.Seq, &b.Title, &titleKana, &b.PageCount, &b.HasTranslation,
		&b.CoverPath, &b.AudioPath, &b.AudioDuration, &b.LastPage, &b.Finished)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Err(w, httpx.NotFound("绘本不存在"))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT page_no, image_path, zh_image_path, width, height
		FROM picture_page WHERE book_id = $1 ORDER BY page_no`, bookID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	var pages []pageRow
	for rows.Next() {
		var p pageRow
		if err := rows.Scan(&p.PageNo, &p.ImagePath, &p.ZHImage, &p.Width, &p.Height); err != nil {
			rows.Close()
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		pages = append(pages, p)
	}
	rows.Close()

	hrows, err := h.pool.Query(r.Context(), `
		SELECT id, page_no, surface, lemma, reading, meaning, pos, x, y, w, h
		FROM picture_hotspot WHERE book_id = $1 ORDER BY page_no, sort_order, id`, bookID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	byPage := map[int][]map[string]any{}
	for hrows.Next() {
		var x hotspotRow
		if err := hrows.Scan(&x.ID, &x.PageNo, &x.Surface, &x.Lemma, &x.Reading,
			&x.Meaning, &x.POS, &x.X, &x.Y, &x.W, &x.H); err != nil {
			hrows.Close()
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		byPage[x.PageNo] = append(byPage[x.PageNo], map[string]any{
			"id": x.ID, "surface": x.Surface, "lemma": deref(x.Lemma), "reading": deref(x.Reading),
			"meaning": x.Meaning, "pos": deref(x.POS),
			"x": x.X, "y": x.Y, "w": x.W, "h": x.H,
		})
	}
	hrows.Close()

	pageOut := make([]map[string]any, 0, len(pages))
	for _, p := range pages {
		hs := byPage[p.PageNo]
		if hs == nil {
			hs = []map[string]any{}
		}
		pageOut = append(pageOut, map[string]any{
			"page_no": p.PageNo, "image_url": mediaURL(p.ImagePath),
			"zh_image_url": mediaURL(deref(p.ZHImage)),
			"width": p.Width, "height": p.Height, "hotspots": hs,
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"book": map[string]any{
			"id": b.ID, "group_no": b.GroupNo, "seq": b.Seq, "title": b.Title,
			"title_kana": deref(titleKana), "page_count": b.PageCount,
			"has_translation": b.HasTranslation,
			"cover_url": mediaURL(b.CoverPath), "audio_url": mediaURL(b.AudioPath),
			"audio_duration": b.AudioDuration,
			"last_page": b.LastPage, "finished": b.Finished,
		},
		"pages": pageOut,
	})
}

// Progress PUT /picturebooks/{id}/progress：记住读到第几页。
func (h *Handler) Progress(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	var req struct {
		LastPage int  `json:"last_page"`
		Finished bool `json:"finished"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	var pageCount int
	if err := h.pool.QueryRow(r.Context(),
		`SELECT page_count FROM picture_book WHERE id = $1`, bookID).Scan(&pageCount); err != nil {
		httpx.Err(w, httpx.NotFound("绘本不存在"))
		return
	}
	if req.LastPage < 1 {
		req.LastPage = 1
	}
	if req.LastPage > pageCount {
		req.LastPage = pageCount
	}
	finished := req.Finished || req.LastPage >= pageCount
	_, err := h.pool.Exec(r.Context(), `
		INSERT INTO picture_progress (user_id, book_id, last_page, finished, updated_at)
		VALUES ($1, $2, $3, $4, now())
		ON CONFLICT (user_id, book_id) DO UPDATE
		  SET last_page = EXCLUDED.last_page,
		      finished = picture_progress.finished OR EXCLUDED.finished,
		      updated_at = now()`,
		userID, bookID, req.LastPage, finished)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"last_page": req.LastPage, "finished": finished,
	})
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func isKana(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		hira := r >= 0x3041 && r <= 0x309F
		kata := r >= 0x30A1 && r <= 0x30FA
		if !hira && !kata && r != 'ー' && r != '・' {
			return false
		}
	}
	return true
}

// Collect POST /picturebooks/{id}/hotspots/{hotspot_id}/collect：收藏到「绘本 / 点读」目录。
func (h *Handler) Collect(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	hotspotID := chi.URLParam(r, "hotspot_id")
	var surface, meaning, reading, pos string
	err := h.pool.QueryRow(r.Context(), `
		SELECT surface, meaning, COALESCE(reading, ''), COALESCE(pos, '')
		FROM picture_hotspot WHERE id = $1 AND book_id = $2`, hotspotID, bookID).
		Scan(&surface, &meaning, &reading, &pos)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Err(w, httpx.NotFound("词条不存在"))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if reading != "" {
		if !isKana(reading) {
			httpx.Err(w, httpx.BadRequest("BAD_WORD", "这个词没有假名读音，先不入生词本"))
			return
		}
	} else if !isKana(surface) {
		httpx.Err(w, httpx.BadRequest("BAD_WORD", "这个词没有假名读音，先不入生词本"))
		return
	}

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(r.Context())

	var notebookID string
	err = tx.QueryRow(r.Context(),
		`SELECT id FROM notebook WHERE user_id = $1 AND name = '绘本'`, userID).Scan(&notebookID)
	if errors.Is(err, pgx.ErrNoRows) {
		notebookID = ulid.MustNew()
		if _, err := tx.Exec(r.Context(),
			`INSERT INTO notebook (id, user_id, name) VALUES ($1, $2, '绘本')`,
			notebookID, userID); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	} else if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}

	var dirID string
	err = tx.QueryRow(r.Context(),
		`SELECT id FROM notebook_dir WHERE notebook_id = $1 AND parent_id IS NULL AND name = '点读'`,
		notebookID).Scan(&dirID)
	if errors.Is(err, pgx.ErrNoRows) {
		dirID = ulid.MustNew()
		if _, err := tx.Exec(r.Context(),
			`INSERT INTO notebook_dir (id, notebook_id, name) VALUES ($1, $2, '点读')`,
			dirID, notebookID); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	} else if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}

	var wordID string
	err = tx.QueryRow(r.Context(), `
		SELECT id FROM word WHERE user_id = $1 AND surface = $2
		ORDER BY CASE WHEN reading = '' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`,
		userID, surface).Scan(&wordID)
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(r.Context(), `
			INSERT INTO word (id, user_id, surface, reading, pos, meaning)
			VALUES ($1, $2, $3, $4, NULLIF($5, ''), NULLIF($6, ''))
			RETURNING id`,
			ulid.MustNew(), userID, surface, reading, pos, meaning).Scan(&wordID)
		if err != nil {
			httpx.Err(w, httpx.Internal("词入库失败: "+err.Error()))
			return
		}
	} else if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	} else {
		if _, err := tx.Exec(r.Context(), `
			UPDATE word SET meaning = CASE WHEN meaning IS NULL OR meaning = '' THEN $2 ELSE meaning END,
			                pos = COALESCE(pos, NULLIF($3, '')), updated_at = now()
			WHERE id = $1`, wordID, meaning, pos); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	}

	var linkID string
	added := true
	err = tx.QueryRow(r.Context(), `
		INSERT INTO notebook_word (id, notebook_id, dir_id, word_id, sort_order)
		SELECT $1, $2, $3, $4, COALESCE(MAX(sort_order), -1) + 1
		FROM notebook_word WHERE dir_id = $3
		ON CONFLICT (dir_id, word_id) DO NOTHING
		RETURNING id`,
		ulid.MustNew(), notebookID, dirID, wordID).Scan(&linkID)
	if errors.Is(err, pgx.ErrNoRows) {
		added = false
		if err := tx.QueryRow(r.Context(),
			`SELECT id FROM notebook_word WHERE dir_id = $1 AND word_id = $2`,
			dirID, wordID).Scan(&linkID); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	} else if err != nil {
		httpx.Err(w, httpx.Internal("加入目录失败: "+err.Error()))
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"word_id": wordID, "dir_id": dirID, "added": added,
		"surface": surface, "reading": reading, "meaning": meaning,
	})
}
