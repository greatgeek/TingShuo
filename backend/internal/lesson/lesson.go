// Package lesson 实现课程 CRUD：幂等建课（§6.3）、词单入库、全量查询（§6.2）。
package lesson

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct{ pool *pgxpool.Pool }

func NewHandler(pool *pgxpool.Pool) *Handler { return &Handler{pool: pool} }

// ---- POST /lessons：提交词单建课（status=draft）----

type createReq struct {
	ReplaceID  string         `json:"replace_lesson_id"`
	LessonDate string         `json:"lesson_date"` // YYYY-MM-DD
	Words      []WordInput    `json:"words"`
	Params     map[string]any `json:"params"` // 生成参数快照（scenes/level/context...）
}

// Create 幂等：同日重复提交返回既有课程 + 409（§6.3）。
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	var req createReq
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}

	words, ve := ValidateWords(req.Words)
	if ve != nil {
		httpx.Err(w, ve)
		return
	}
	date, err := time.Parse("2006-01-02", req.LessonDate)
	if err != nil {
		httpx.Err(w, httpx.BadRequest("DATE_INVALID", "lesson_date 必须为 YYYY-MM-DD"))
		return
	}

	paramsJSON, _ := json.Marshal(req.Params)

	ctx := r.Context()
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(ctx)
	// 对还没有当日行的首次提交也串行化，与恢复使用相同锁顺序。
	if err = lockLessons(ctx, tx, userID); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	var id, status string
	err = tx.QueryRow(ctx, `SELECT id,status FROM daily_lesson WHERE user_id=$1 AND lesson_date=$2
		AND archived_at IS NULL FOR UPDATE`, userID, date).Scan(&id, &status)
	if err != nil && err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if req.ReplaceID != "" {
		if id != req.ReplaceID {
			httpx.Err(w, httpx.Conflict("LESSON_CHANGED", "当前课程已变更，请刷新"))
			return
		}
		if _, err = tx.Exec(ctx, `UPDATE daily_lesson SET archived_at=now() WHERE id=$1`, id); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		id = ""
	} else if id != "" && status != "draft" {
		// 旧客户端只比较词面，读音变化时不能让其误复用。
		var sameSurface, sameWords bool
		surfaces, readings := make([]string, len(words)), make([]string, len(words))
		for i, v := range words {
			surfaces[i], readings[i] = v.Surface, v.Reading
		}
		err = tx.QueryRow(ctx, `WITH old AS (SELECT surface,coalesce(reading,'') reading FROM lesson_word lw JOIN word w ON w.id=lw.word_id WHERE lesson_id=$1),
			proposed AS (SELECT * FROM unnest($2::text[],$3::text[]) AS p(surface,reading))
			SELECT ARRAY(SELECT DISTINCT surface FROM old ORDER BY surface)=ARRAY(SELECT DISTINCT surface FROM proposed ORDER BY surface),
			NOT EXISTS ((TABLE old EXCEPT TABLE proposed) UNION ALL (TABLE proposed EXCEPT TABLE old))`, id, surfaces, readings).Scan(&sameSurface, &sameWords)
		if err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		msg := "当日课程已存在（一天一课）"
		if sameSurface && !sameWords {
			msg = "同形词读音已变更，请确认换词重建"
		}
		httpx.WriteJSON(w, http.StatusConflict, map[string]any{"lesson_id": id, "existing": true, "same_words": sameWords, "error": map[string]string{"code": "LESSON_EXISTS", "message": msg}})
		return
	}
	code := http.StatusOK
	if id == "" {
		code = http.StatusCreated
		id = ulid.MustNew()
		if _, err = tx.Exec(ctx, `INSERT INTO daily_lesson (id,user_id,lesson_date,status) VALUES ($1,$2,$3,'draft')`, id, userID, date); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	} else {
		if _, err = tx.Exec(ctx, `DELETE FROM lesson_word WHERE lesson_id=$1`, id); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
	}
	ids := make([]string, len(words))
	if err = replaceDraftWords(ctx, tx, id, userID, words, paramsJSON, ids); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if err = tx.Commit(ctx); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	h.queueClips(ctx, words)
	httpx.WriteJSON(w, code, map[string]any{"lesson_id": id, "status": "draft", "word_count": len(words), "word_ids": ids, "updated": code == http.StatusOK})
}

func lockLessons(ctx context.Context, tx pgx.Tx, user string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,41))`, user)
	return err
}

// 旧客户端先 DELETE 再 POST。仅归档，保留生成任务、播客、收藏与学习记录。
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	tag, err := h.pool.Exec(r.Context(), `UPDATE daily_lesson SET archived_at=now() WHERE id=$1 AND user_id=$2 AND archived_at IS NULL`, chi.URLParam(r, "id"), auth.FromContext(r.Context()))
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.Err(w, httpx.NotFound("课程不存在或不属于当前用户"))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Restore 允许恢复到空日期或替换未完成的草稿，不隐式覆盖成课。
func (h *Handler) Restore(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	uid, id := auth.FromContext(ctx), chi.URLParam(r, "id")
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(ctx)
	if err = lockLessons(ctx, tx, uid); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	var date time.Time
	err = tx.QueryRow(ctx, `SELECT lesson_date FROM daily_lesson WHERE id=$1 AND user_id=$2 AND archived_at IS NOT NULL FOR UPDATE`, id, uid).Scan(&date)
	if err == pgx.ErrNoRows {
		httpx.Err(w, httpx.NotFound("归档课程不存在"))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	var current string
	err = tx.QueryRow(ctx, `SELECT status FROM daily_lesson WHERE user_id=$1 AND lesson_date=$2 AND archived_at IS NULL FOR UPDATE`, uid, date).Scan(&current)
	if err != nil && err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if current != "" && current != "draft" {
		httpx.Err(w, httpx.Conflict("LESSON_EXISTS", "当日课程已存在"))
		return
	}
	if _, err = tx.Exec(ctx, `UPDATE daily_lesson SET archived_at=now() WHERE user_id=$1 AND lesson_date=$2 AND archived_at IS NULL`, uid, date); err == nil {
		_, err = tx.Exec(ctx, `UPDATE daily_lesson SET archived_at=NULL WHERE id=$1`, id)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	httpx.WriteJSON(w, 200, map[string]any{"lesson_id": id})
}

func replaceDraftWords(ctx context.Context, tx pgx.Tx, lessonID, userID string, words []WordInput, paramsJSON []byte, wordIDs []string) error {
	// 冲突时返回已有词的 ID，按输入顺序与 is_key 配对。
	isKey := make([]bool, len(words))
	var upserts pgx.Batch
	for i, wi := range words {
		isKey[i] = wi.IsKey
		// word 全局词库 upsert：同 (user_id, surface, reading) 更新词性与释义（reading 空串方案）
		upserts.Queue(`
			INSERT INTO word (id, user_id, surface, reading, pos, meaning)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (user_id, surface, reading) DO UPDATE
			  SET pos = EXCLUDED.pos, meaning = EXCLUDED.meaning, updated_at = now()
			RETURNING id`,
			ulid.MustNew(), userID, wi.Surface, wi.Reading, wi.Pos, wi.Meaning).
			QueryRow(func(row pgx.Row) error {
				return row.Scan(&wordIDs[i])
			})
	}
	if err := tx.SendBatch(ctx, &upserts).Close(); err != nil {
		return fmt.Errorf("词入库失败: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO lesson_word (lesson_id, word_id, is_key)
		SELECT $1, word_id, is_key
		FROM unnest($2::text[], $3::boolean[]) AS w(word_id, is_key)
		ON CONFLICT (lesson_id, word_id) DO NOTHING`,
		lessonID, wordIDs, isKey); err != nil {
		return fmt.Errorf("词单关联失败: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE daily_lesson SET word_count = $2, generate_params = $3, updated_at = now() WHERE id = $1`,
		lessonID, len(words), paramsJSON); err != nil {
		return err
	}
	return nil
}

func (h *Handler) queueClips(ctx context.Context, words []WordInput) {
	// 原声例句在提交后尽力入队。worker 按 created_at 取词，同批按输入顺序错开时间。
	surfaces := make([]string, len(words))
	readings := make([]string, len(words))
	meanings := make([]string, len(words))
	for i, wi := range words {
		surfaces[i], readings[i], meanings[i] = wi.Surface, wi.Reading, wi.Meaning
	}
	_, _ = h.pool.Exec(ctx, `
		WITH jobs AS (
			SELECT surface, reading, meaning, now() + (ord - 1) * interval '1 microsecond' AS queued_at
			FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS w(surface, reading, meaning, ord)
		)
		INSERT INTO word_clip_queue (word_key, surface, reading, meaning, created_at, updated_at)
		SELECT word_clip_key(surface, reading), surface, reading, meaning, queued_at, queued_at
		FROM jobs ORDER BY queued_at
		ON CONFLICT (word_key) DO NOTHING`,
		surfaces, readings, meanings)
}

// GET /lessons?from=&to=&limit=&cursor= 。当前课按日期翻页，archived=true 时游标附带同日版本 ID。

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if from == "" {
		from = "0001-01-01"
	}
	if to == "" {
		to = "9999-12-31"
	}

	limit := 100
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 100 {
			httpx.Err(w, httpx.BadRequest("LIMIT_INVALID", "limit 应为 1 到 100"))
			return
		}
		limit = n
	}
	archived := r.URL.Query().Get("archived") == "true"
	cursor := r.URL.Query().Get("cursor")
	var afterID string
	if archived {
		cursor, afterID, _ = strings.Cut(cursor, ",")
	}
	for _, v := range []string{from, to, cursor} {
		if _, err := time.Parse("2006-01-02", v); v != "" && err != nil {
			httpx.Err(w, httpx.BadRequest("DATE_INVALID", "日期格式应为 YYYY-MM-DD"))
			return
		}
	}
	rows, err := h.pool.Query(r.Context(), `
		SELECT id, lesson_date::text, status, word_count
		FROM daily_lesson
		WHERE user_id = $1 AND lesson_date BETWEEN $2 AND $3
		AND ($4::text='' OR (lesson_date,id) < (NULLIF($4,'')::date,$7::text))
		AND (archived_at IS NOT NULL)=$5
		ORDER BY lesson_date DESC,id DESC LIMIT $6`,
		userID, from, to, cursor, archived, limit+1, afterID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer rows.Close()

	items := []map[string]any{}
	for rows.Next() {
		var id, date, status string
		var wc *int
		if err := rows.Scan(&id, &date, &status, &wc); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		items = append(items, map[string]any{
			"lesson_id": id, "date": date, "status": status, "word_count": wc,
		})
	}
	if err := rows.Err(); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	next := ""
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1]["date"].(string)
		if archived {
			next += "," + items[limit-1]["lesson_id"].(string)
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"lessons": items, "next_cursor": next})
}

// ---- GET /lessons/{id}：全量（§6.2 示例结构）----

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	lessonID := chi.URLParam(r, "id")

	// 让状态、词表和材料来自同一版本，避免并发上传时跨查询拼接出残缺快照。
	tx, err := h.pool.BeginTx(r.Context(), pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(r.Context())
	// 课程归属校验
	var lessonDate, status string
	var archived bool
	var wc *int
	var level *string
	err = tx.QueryRow(r.Context(), `
		SELECT lesson_date::text, status, word_count, generate_params->>'level', archived_at IS NOT NULL
		FROM daily_lesson WHERE id = $1 AND user_id = $2`, lessonID, userID).
		Scan(&lessonDate, &status, &wc, &level, &archived)
	if err != nil && err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.NotFound("课程不存在或不属于当前用户"))
		return
	}

	// 词单（含课程内快照状态）
	words := []map[string]any{}
	wrows, err := tx.Query(r.Context(), `
		SELECT w.id, w.surface, w.reading, w.pos, w.meaning, w.mastery,
		       lw.is_key, lw.occurrence_count, lw.skipped, lw.skip_reason
		FROM lesson_word lw JOIN word w ON w.id = lw.word_id
		WHERE lw.lesson_id = $1
		ORDER BY w.created_at,w.id`, lessonID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer wrows.Close()
	for wrows.Next() {
		var id, surface, mastery string
		var reading, pos, meaning, skipReason *string
		var isKey bool
		var occur int
		var skipped bool
		if err := wrows.Scan(&id, &surface, &reading, &pos, &meaning, &mastery,
			&isKey, &occur, &skipped, &skipReason); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		words = append(words, map[string]any{
			"id": id, "surface": surface, "reading": reading, "pos": pos,
			"meaning": meaning, "mastery": mastery, "is_key": isKey,
			"occurrences": occur, "skipped": skipped, "skip_reason": skipReason,
		})
	}
	if err := wrows.Err(); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	wrows.Close()

	// 材料 + 句子 + 音频（一次取回，代码内组装树）
	type sentenceRow struct {
		MatID       string
		MatType     string
		Scene       *string
		Title       *string
		RoleA       *string
		RoleB       *string
		Sort        int
		SentID      string
		Speaker     *string
		Text        string
		Kana        *string
		Translation *string
		ParaNo      int
		SortOrder   int
		Ruby        []byte
	}
	srows, err := tx.Query(r.Context(), `
		SELECT m.id, m.type, m.scene, m.title, m.role_a, m.role_b, m.sort_order,
		       s.id, s.speaker, s.text, s.kana, s.translation, s.para_no, s.sort_order,
		       s.ruby_tokens
		FROM material m
		JOIN sentence s ON s.material_id = m.id
		WHERE m.lesson_id = $1
		ORDER BY m.sort_order, s.sort_order`, lessonID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer srows.Close()

	type materialOut struct {
		ID        string           `json:"id"`
		Type      string           `json:"type"`
		Scene     *string          `json:"scene"`
		Title     *string          `json:"title"`
		RoleA     *string          `json:"role_a"`
		RoleB     *string          `json:"role_b"`
		Sort      int              `json:"sort"`
		Sentences []map[string]any `json:"sentences"`
	}
	mats := []*materialOut{}
	matIndex := map[string]*materialOut{}
	sentIDs := make([]string, 0, 32)
	for srows.Next() {
		var sr sentenceRow
		if err := srows.Scan(&sr.MatID, &sr.MatType, &sr.Scene, &sr.Title, &sr.RoleA, &sr.RoleB,
			&sr.Sort, &sr.SentID, &sr.Speaker, &sr.Text, &sr.Kana, &sr.Translation,
			&sr.ParaNo, &sr.SortOrder, &sr.Ruby); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		m, ok := matIndex[sr.MatID]
		if !ok {
			m = &materialOut{ID: sr.MatID, Type: sr.MatType, Scene: sr.Scene, Title: sr.Title,
				RoleA: sr.RoleA, RoleB: sr.RoleB, Sort: sr.Sort, Sentences: []map[string]any{}}
			matIndex[sr.MatID] = m
			mats = append(mats, m)
		}
		sentIDs = append(sentIDs, sr.SentID)
		m.Sentences = append(m.Sentences, map[string]any{
			"id": sr.SentID, "sort": sr.SortOrder, "speaker": sr.Speaker, "text": sr.Text,
			"kana": sr.Kana, "ruby_tokens": json.RawMessage(sr.Ruby),
			"translation": sr.Translation, "para_no": sr.ParaNo,
			"audios": []any{}, // 音频元数据由 M1-5 的 /audio/{id}/file 关联，此处先置空
		})
	}

	if err := srows.Err(); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	// 音频元数据按句子分组填充（§6.2：audios[].url 为 /audio/{id}/file）
	if len(sentIDs) > 0 {
		audioRows, aerr := tx.Query(r.Context(), `
			SELECT id, sentence_id, voice, rate, style, duration_ms, size_bytes
			FROM audio_asset WHERE sentence_id = ANY($1) AND status = 'ready'`, sentIDs)
		if aerr != nil {
			httpx.Err(w, httpx.Internal(aerr.Error()))
			return
		}
		defer audioRows.Close()
		audiosBySent := map[string][]map[string]any{}
		for audioRows.Next() {
			var aid, sid, voice string
			var rate float64
			var style *string
			var dur, size *int
			if err := audioRows.Scan(&aid, &sid, &voice, &rate, &style, &dur, &size); err != nil {
				httpx.Err(w, httpx.Internal(err.Error()))
				return
			}
			audiosBySent[sid] = append(audiosBySent[sid], map[string]any{
				"id": aid, "voice": voice, "rate": rate, "style": style,
				"duration_ms": dur, "size_bytes": size,
				"url": "/api/v1/audio/" + aid + "/file",
			})
		}
		if err := audioRows.Err(); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		audioRows.Close()
		for _, m := range mats {
			for _, s := range m.Sentences {
				if a, ok := audiosBySent[s["id"].(string)]; ok {
					s["audios"] = a
				}
			}
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"lesson":    map[string]any{"id": lessonID, "date": lessonDate, "status": status, "word_count": wc, "level": level, "archived": archived},
		"words":     words,
		"materials": mats,
	})
}
