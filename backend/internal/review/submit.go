package review

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Submit 同一用户的成绩、卡片和回执按提交顺序写入。显式键保留 24h，旧客户端
// 每个资源仅保留最近一次回执，2 秒内相同内容视作连点。
func Submit(w http.ResponseWriter, r *http.Request, pool *pgxpool.Pool, uid, scope string, body any, apply func(pgx.Tx) (map[string]any, error)) {
	ctx := r.Context()
	key := r.Header.Get("Idempotency-Key")
	if len(key) > 128 {
		httpx.Err(w, httpx.BadRequest("KEY_INVALID", "提交标识过长"))
		return
	}
	data, err := json.Marshal(body)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	hash := sha256.Sum256(data)
	tx, err := pool.Begin(ctx)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,42))`, uid); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	var prev, resp []byte
	err = tx.QueryRow(ctx, `SELECT digest,response FROM review_submission
		WHERE user_id=$1 AND scope=$2 AND request_key=$3 AND submitted_at>clock_timestamp()-
		CASE WHEN $3='' THEN interval '2 seconds' ELSE interval '24 hours' END`, uid, scope, key).Scan(&prev, &resp)
	if err == nil {
		if bytes.Equal(prev, hash[:]) {
			httpx.WriteJSON(w, 200, json.RawMessage(resp))
			return
		}
		if key != "" {
			httpx.Err(w, httpx.Conflict("KEY_REUSED", "提交标识已用于其他内容"))
			return
		}
	} else if err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	result, err := apply(tx)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Err(w, httpx.NotFound("复习项不存在或不属于当前用户"))
		return
	}
	if err == nil {
		_, err = tx.Exec(ctx, `DELETE FROM review_submission WHERE user_id=$1 AND submitted_at<now()-interval '24 hours'`, uid)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO review_submission(user_id,scope,request_key,digest,response)
			VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,scope,request_key) DO UPDATE SET
			digest=excluded.digest,response=excluded.response,submitted_at=clock_timestamp()`, uid, scope, key, hash[:], result)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	httpx.WriteJSON(w, 200, result)
}

type WordState struct {
	Days            int
	Due             string
	WeakPass        bool
	Status, Mastery string
	Errors          int
}

func nextWord(days int, status string, result Result, hint bool) WordState {
	next := WordState{Days: NextInterval(days, result), Status: "learning"}
	switch {
	case result == Fail:
		next.Errors = 1
		next.Mastery = "weak"
	case days == 0:
		next.Days = 1
	case hint:
		next.WeakPass = true
		next.Days = days
		next.Status = status
	case next.Days >= MaxIntervalDays:
		next.Status = "mastered"
		next.Mastery = "learned"
	}
	return next
}

// ApplyWord 先锁词，首次建卡也能与其他提交串行。游戏与背词复用同一转换。
func ApplyWord(ctx context.Context, tx pgx.Tx, uid, id string, result Result, hint bool) (WordState, error) {
	var days int
	var status string
	err := tx.QueryRow(ctx, `SELECT coalesce(c.interval_days,0),coalesce(c.status,'learning')
		FROM word w LEFT JOIN word_review_item c ON c.word_id=w.id
		WHERE w.id=$1 AND w.user_id=$2 FOR UPDATE OF w`, id, uid).Scan(&days, &status)
	if err != nil {
		return WordState{}, err
	}
	n := nextWord(days, status, result, hint)
	err = tx.QueryRow(ctx, `INSERT INTO word_review_item(id,user_id,word_id,interval_days,due_date,last_result,error_count,status)
		VALUES($1,$2,$3,$4,CURRENT_DATE+$4::int,$5,$6,$7)
		ON CONFLICT(word_id) DO UPDATE SET interval_days=excluded.interval_days,due_date=excluded.due_date,
		last_result=excluded.last_result,error_count=word_review_item.error_count+excluded.error_count,
		status=excluded.status,updated_at=now() RETURNING due_date::text`, ulid.MustNew(), uid, id, n.Days, result, n.Errors, n.Status).Scan(&n.Due)
	if err == nil && n.Mastery != "" {
		_, err = tx.Exec(ctx, `UPDATE word SET mastery=$2,updated_at=now() WHERE id=$1`, id, n.Mastery)
	}
	return n, err
}
