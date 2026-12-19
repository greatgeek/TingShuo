package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/jwtw"
	"github.com/greatgeek/TingShuo/backend/pkg/passhash"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	pool   *pgxpool.Pool
	signer *jwtw.Signer
	cfg    Config
	dummy  string
	slots  chan struct{}
}

func NewHandler(pool *pgxpool.Pool, signer *jwtw.Signer) *Handler {
	dummy, e := passhash.Hash(ulid.MustNew())
	if e != nil {
		panic("bcrypt unavailable")
	}
	return &Handler{pool: pool, signer: signer, dummy: dummy, slots: make(chan struct{}, 4)}
}

func unavailable(w http.ResponseWriter) {
	httpx.Err(w, httpx.NewError(503, "SERVICE_UNAVAILABLE", "认证服务暂不可用"))
}

func paused(w http.ResponseWriter) {
	httpx.Err(w, httpx.NewError(503, "MAIL_UNAVAILABLE", "邮件服务暂不可用"))
}

func invalid(w http.ResponseWriter) {
	httpx.Err(w, httpx.BadRequest("CODE_INVALID_OR_EXPIRED", "验证码无效或已过期"))
}

func deny(w http.ResponseWriter) { httpx.Err(w, httpx.Unauthorized("凭据无效")) }
func norm(v string) string       { return strings.TrimSpace(strings.ToLower(v)) }
func decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	data, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
	data = bytes.TrimSpace(data)
	if ct == "application/json" && e == nil && utf8.Valid(data) && len(data) > 0 && data[0] == '{' {
		d := json.NewDecoder(bytes.NewReader(data))
		d.DisallowUnknownFields()
		if d.Decode(dst) == nil && validObject(data) {
			return true
		}
	}
	httpx.Err(w, httpx.BadRequest("BAD_REQUEST", "请求格式无效"))
	return false
}

// All auth payload fields are strings. Reject duplicate and case-aliased keys.
func validObject(data []byte) bool {
	d := json.NewDecoder(bytes.NewReader(data))
	if _, e := d.Token(); e != nil {
		return false
	}
	seen := map[string]bool{}
	for d.More() {
		k, e := d.Token()
		name, ok := k.(string)
		if e != nil || !ok || name != strings.ToLower(name) || seen[name] {
			return false
		}
		seen[name] = true
		v, e := d.Token()
		s, ok := v.(string)
		if e != nil || !ok || strings.ContainsRune(s, 0) {
			return false
		}
	}
	if _, e := d.Token(); e != nil {
		return false
	}
	_, e := d.Token()
	return e == io.EOF
}

func (h *Handler) acquire(ctx context.Context) bool {
	select {
	case h.slots <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var req struct{ Email, Password string }
	if !decode(w, r, &req) {
		return
	}
	email := norm(req.Email)
	id, ok := h.reserve(w, r, quota{"login", email, []window{{900, 10}}})
	if !ok {
		return
	}
	ctx := r.Context()
	var uid, hash string
	var ver int64
	var verified bool
	e := h.pool.QueryRow(ctx, `SELECT id,password_hash,auth_version,email_verified_at IS NOT NULL FROM "user" WHERE email=$1 AND deleted_at IS NULL`, email).Scan(&uid, &hash, &ver, &verified)
	if e == pgx.ErrNoRows {
		hash = h.dummy
	} else if e != nil {
		unavailable(w)
		return
	}
	if !h.acquire(ctx) {
		return
	}
	valid := passhash.Verify(hash, req.Password)
	<-h.slots
	if !valid || uid == "" {
		deny(w)
		return
	}
	if !h.current(w, ctx, uid, ver) {
		return
	}
	if _, e = h.pool.Exec(ctx, "DELETE FROM auth_rate_event WHERE id=$1", id); e != nil {
		unavailable(w)
		return
	}
	h.tokens(w, 200, uid, ver, verified)
}

func (h *Handler) tokens(w http.ResponseWriter, status int, uid string, ver int64, verified bool) {
	a, b, e := h.signer.IssuePair(uid, ulid.MustNew, ver)
	if e != nil {
		unavailable(w)
		return
	}
	httpx.WriteJSON(w, status, map[string]any{"user_id": uid, "access_token": a, "refresh_token": b, "expire_in": int64(jwtw.AccessTTL.Seconds()), "email_verified": verified})
}

func (h *Handler) current(w http.ResponseWriter, ctx context.Context, id string, v int64) bool {
	var ok bool
	if e := h.pool.QueryRow(ctx, `SELECT EXISTS(SELECT FROM "user" WHERE id=$1 AND auth_version=$2 AND deleted_at IS NULL)`, id, v).Scan(&ok); e != nil {
		unavailable(w)
		return false
	}
	if !ok {
		deny(w)
	}
	return ok
}

func (h *Handler) Refresh(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Refresh string `json:"refresh_token"`
	}
	if !decode(w, r, &req) {
		return
	}
	c, e := h.signer.Parse(req.Refresh)
	if e != nil || c.Type != jwtw.TypeRefresh {
		deny(w)
		return
	}
	if !h.current(w, r.Context(), c.UserID, *c.Version) {
		return
	}
	access, e := h.signer.Issue(c.UserID, jwtw.TypeAccess, ulid.MustNew(), jwtw.AccessTTL, *c.Version)
	if e != nil {
		unavailable(w)
		return
	}
	httpx.WriteJSON(w, 200, map[string]string{"access_token": access})
}

type ctxKey struct{}

func (h *Handler) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok {
			deny(w)
			return
		}
		c, e := h.signer.Parse(token)
		if e != nil || c.Type != jwtw.TypeAccess {
			deny(w)
			return
		}
		if !h.current(w, r.Context(), c.UserID, *c.Version) {
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, c)))
	})
}

func FromContext(ctx context.Context) string {
	if c, ok := ctx.Value(ctxKey{}).(*jwtw.Claims); ok {
		return c.UserID
	}
	return ""
}

func (h *Handler) Capabilities(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, 200, map[string]bool{"register": h.enabled("register"), "reset": h.enabled("reset"), "verify_existing": h.enabled("verify_existing"), "send": h.cfg.Mailer != nil})
}
