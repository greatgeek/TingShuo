package auth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"net/http"

	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/jackc/pgx/v5"
)

func mac(key string, parts ...string) []byte {
	m := hmac.New(sha256.New, []byte(key))
	for _, p := range parts {
		m.Write(binary.BigEndian.AppendUint32(nil, uint32(len(p))))
		m.Write([]byte(p))
	}
	return m.Sum(nil)
}

type window struct{ seconds, limit int }
type quota struct {
	scope, key string
	windows    []window
}

func lock(ctx context.Context, t pgx.Tx, key []byte) error {
	_, e := t.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(binary.BigEndian.Uint64(key)))
	return e
}

// Callers take locks in IP, address, user, budget order. Only committed events count.
func (h *Handler) limits(ctx context.Context, t pgx.Tx, record bool, qs ...quota) (wait int, id int64, err error) {
	for _, q := range qs {
		k := mac(h.cfg.Rate, q.scope, q.key)
		if err = lock(ctx, t, k); err != nil {
			return
		}
		for _, w := range q.windows {
			var delay int
			err = t.QueryRow(ctx, `SELECT COALESCE((SELECT GREATEST(1,ceil(extract(epoch from occurred_at-clock_timestamp())+$3::int)::int)
    FROM auth_rate_event WHERE scope=$1 AND subject_mac=$2 AND occurred_at>clock_timestamp()-$3::int*interval '1 second'
    ORDER BY occurred_at DESC OFFSET $4 LIMIT 1),0)`, q.scope, k, w.seconds, w.limit-1).Scan(&delay)
			if err != nil {
				return
			}
			wait = max(wait, delay)
		}
	}
	if record && wait == 0 {
		for _, q := range qs {
			err = t.QueryRow(ctx, "INSERT INTO auth_rate_event(scope,subject_mac) VALUES($1,$2) RETURNING id", q.scope, mac(h.cfg.Rate, q.scope, q.key)).Scan(&id)
			if err != nil {
				return
			}
		}
	}
	return
}

func (h *Handler) reserve(w http.ResponseWriter, r *http.Request, qs ...quota) (int64, bool) {
	ctx := r.Context()
	t, e := h.pool.Begin(ctx)
	if e != nil {
		unavailable(w)
		return 0, false
	}
	defer t.Rollback(ctx)
	wait, id, e := h.limits(ctx, t, true, qs...)
	if e != nil || t.Commit(ctx) != nil {
		unavailable(w)
		return 0, false
	}
	if wait > 0 {
		httpx.RateLimited(w, wait)
		return 0, false
	}
	return id, true
}

func (h *Handler) budget(notice bool) quota {
	hour, day := h.cfg.Hour, h.cfg.Day
	if !notice {
		hour -= hour / 10
		day -= day / 10
	}
	return quota{"outbound", "all", []window{{3600, hour}, {86400, day}}}
}
