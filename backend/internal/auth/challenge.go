package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"fmt"
	"math/big"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/jwtw"
	"github.com/greatgeek/TingShuo/backend/pkg/passhash"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
)

var digits = regexp.MustCompile("^[0-9]{6}$")
var domain = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

func address(raw string) bool {
	email := norm(raw)
	local, host, _ := strings.Cut(email, "@")
	if len(email) > 254 || len(local) > 64 || !strings.Contains(host, ".") || strings.ContainsAny(raw, "\r\n") || len(local) != utf8.RuneCountInString(local) {
		return false
	}
	for _, part := range strings.Split(host, ".") {
		if !domain.MatchString(part) {
			return false
		}
	}
	a, e := mail.ParseAddress(email)
	return e == nil && a.Address == email
}

func policy(email, p string) bool {
	if utf8.RuneCountInString(p) < 15 || len(p) > 72 || norm(p) == email || strings.TrimSpace(p) == "" {
		return false
	}
	switch norm(p) {
	case "password1234567", "password12345678", "123456789012345", "1234567890123456", "12345678901234567890", "qwertyuiopasdfgh", "passwordpassword", "iloveyouiloveyou":
		return false
	}
	first, _ := utf8.DecodeRuneInString(p)
	return strings.Trim(p, string(first)) != ""
}

func generate() (string, error) {
	n, e := rand.Int(rand.Reader, big.NewInt(1000000))
	if e != nil {
		return "", e
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

type challenge struct {
	id, kind, email, uid string
	ver                  int64
}

func (h *Handler) digest(c challenge, code string) []byte {
	return mac(h.cfg.OTP, h.cfg.KeyID, c.id, c.kind, c.email, c.uid, strconv.FormatInt(c.ver, 10), code)
}

func (h *Handler) own(w http.ResponseWriter, r *http.Request, c *challenge) (string, bool) {
	claims := r.Context().Value(ctxKey{}).(*jwtw.Claims)
	c.uid, c.ver, c.kind = claims.UserID, *claims.Version, "verify_existing"
	var hash string
	e := h.pool.QueryRow(r.Context(), `SELECT email,password_hash FROM "user" WHERE id=$1 AND auth_version=$2 AND deleted_at IS NULL`, c.uid, c.ver).Scan(&c.email, &hash)
	if e == pgx.ErrNoRows {
		deny(w)
	} else if e != nil {
		unavailable(w)
	}
	return hash, e == nil
}

func (h *Handler) SendCode(w http.ResponseWriter, r *http.Request) {
	var req struct{ Email, Purpose string }
	if !decode(w, r, &req) {
		return
	}
	if req.Purpose != "reset" && req.Purpose != "register" {
		httpx.Err(w, httpx.BadRequest("PURPOSE_INVALID", "用途无效"))
		return
	}
	h.enqueue(w, r, challenge{kind: req.Purpose, email: req.Email})
}

func (h *Handler) SendOwn(w http.ResponseWriter, r *http.Request) {
	var c challenge
	if !decode(w, r, &struct{}{}) {
		return
	}
	if _, ok := h.own(w, r, &c); ok {
		h.enqueue(w, r, c)
	}
}

func (h *Handler) mailbox(ctx context.Context, t pgx.Tx, email string) error {
	return lock(ctx, t, mac(h.cfg.Rate, "mailbox", email))
}

func (h *Handler) enqueue(w http.ResponseWriter, r *http.Request, c challenge) {
	if !address(c.email) {
		httpx.Err(w, httpx.BadRequest("EMAIL_INVALID", "邮箱格式无效"))
		return
	}
	if !h.enabled(c.kind) || h.cfg.Mailer == nil {
		paused(w)
		return
	}
	ctx := r.Context()
	c.email = norm(c.email)
	t, e := h.pool.Begin(ctx)
	if e != nil {
		unavailable(w)
		return
	}
	defer t.Rollback(ctx)
	qs := []quota{{"send_ip", httpx.ClientIP(r), []window{{600, 5}, {3600, 30}}}, {"send_email", c.email, []window{{60, 1}, {3600, 5}, {86400, 10}}}}
	if c.uid != "" {
		qs = append(qs, userQuota(c.uid))
	}
	wait, _, e := h.limits(ctx, t, true, qs...)
	if e != nil {
		unavailable(w)
		return
	}
	if wait > 0 {
		httpx.RateLimited(w, wait)
		return
	}
	if h.mailbox(ctx, t, c.email) != nil {
		unavailable(w)
		return
	}
	wait, _, e = h.limits(ctx, t, false, h.budget(false))
	var full bool
	if e != nil || t.QueryRow(ctx, `SELECT count(*)>=100 FROM email_delivery WHERE state IN ('pending','sending')`).Scan(&full) != nil {
		unavailable(w)
		return
	}
	if full || wait > 0 {
		paused(w)
		return
	}
	c.id = ulid.MustNew()
	_, e = t.Exec(ctx, `WITH old AS (
 UPDATE email_challenge SET closed_at=clock_timestamp(),state='closed',close_reason='resend',code_mac=NULL
 WHERE email_norm=$1 AND purpose=$2 AND closed_at IS NULL RETURNING id)
 UPDATE email_delivery SET state='cancelled',finished_at=clock_timestamp() WHERE challenge_id IN (SELECT id FROM old) AND state IN ('pending','sending')`, c.email, c.kind)
	if e == nil {
		_, e = t.Exec(ctx, `INSERT INTO email_challenge(id,purpose,email_norm,user_id,version_at_issue)
 VALUES($1,$2,$3,NULLIF($4,''),CASE WHEN $4='' THEN NULL ELSE $5::bigint END)`, c.id, c.kind, c.email, c.uid, c.ver)
	}
	if e == nil {
		_, e = t.Exec(ctx, `INSERT INTO email_delivery(id,challenge_id,kind) VALUES($1,$2,$3)`, ulid.MustNew(), c.id, c.kind)
	}
	if e != nil || t.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	httpx.WriteJSON(w, 202, map[string]any{"status": "accepted", "retry_after": 60, "expires_in": 600})
}

func userQuota(uid string) quota { return quota{"send_user", uid, []window{{3600, 5}, {86400, 10}}} }
func (h *Handler) Register(w http.ResponseWriter, r *http.Request) {
	var req struct{ Email, Password, Code, Nickname string }
	if !decode(w, r, &req) {
		return
	}
	if len(req.Nickname) > 256 {
		httpx.Err(w, httpx.BadRequest("BAD_REQUEST", "昵称过长"))
		return
	}
	h.consume(w, r, challenge{email: req.Email, kind: "register"}, req.Code, req.Password, req.Nickname, "")
}

func (h *Handler) Reset(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email, Code string
		Password    string `json:"new_password"`
	}
	if !decode(w, r, &req) {
		return
	}
	h.consume(w, r, challenge{email: req.Email, kind: "reset"}, req.Code, req.Password, "", "")
}

func (h *Handler) Verify(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code     string
		Password string `json:"current_password"`
	}
	if !decode(w, r, &req) {
		return
	}
	var c challenge
	if hash, ok := h.own(w, r, &c); ok {
		h.consume(w, r, c, req.Code, req.Password, "", hash)
	}
}

func (h *Handler) consume(w http.ResponseWriter, r *http.Request, c challenge, code, password, nick, oldHash string) {
	if code == "" {
		httpx.Err(w, httpx.BadRequest("EMAIL_CODE_REQUIRED", "请输入验证码"))
		return
	}
	if !digits.MatchString(code) {
		invalid(w)
		return
	}
	if !address(c.email) {
		httpx.Err(w, httpx.BadRequest("EMAIL_INVALID", "邮箱格式无效"))
		return
	}
	c.email = norm(c.email)
	own := c.kind == "verify_existing"
	if !own && !policy(c.email, password) {
		httpx.Err(w, httpx.BadRequest("PASSWORD_POLICY", "请使用至少 15 个字符、最多 72 字节的非常用密码"))
		return
	}
	if !h.enabled(c.kind) {
		paused(w)
		return
	}
	if _, ok := h.reserve(w, r, quota{"check_ip", httpx.ClientIP(r), []window{{600, 30}}}, quota{"check_email", c.email, []window{{900, 15}}}); !ok {
		return
	}
	ctx := r.Context()
	if own {
		if !h.acquire(ctx) {
			return
		}
		ok := passhash.Verify(oldHash, password)
		<-h.slots
		if !ok {
			httpx.Err(w, httpx.NewError(403, "REAUTH_FAILED", "当前密码不正确"))
			return
		}
	}
	var uid, key string
	var ver int64
	var stored []byte
	e := h.pool.QueryRow(ctx, `SELECT id,coalesce(user_id,''),coalesce(version_at_issue,0),key_id,code_mac
 FROM email_challenge WHERE email_norm=$1 AND purpose=$2 AND state='active' AND expires_at>clock_timestamp()`, c.email, c.kind).Scan(&c.id, &uid, &ver, &key, &stored)
	if e != nil && e != pgx.ErrNoRows {
		unavailable(w)
		return
	}
	if e == pgx.ErrNoRows {
		stored = make([]byte, 32)
	}
	if !own {
		c.uid, c.ver = uid, ver
	}
	digest := h.digest(c, code)
	match := hmac.Equal(digest, stored)
	if c.id == "" || key != h.cfg.KeyID || uid != c.uid || ver != c.ver {
		invalid(w)
		return
	}
	if !match {
		_, e = h.pool.Exec(ctx, `UPDATE email_challenge SET failed_attempts=failed_attempts+1,
   state=CASE WHEN failed_attempts=4 THEN 'closed' ELSE state END,
   closed_at=CASE WHEN failed_attempts=4 THEN clock_timestamp() END,
   close_reason=CASE WHEN failed_attempts=4 THEN 'attempts' END,
   code_mac=CASE WHEN failed_attempts<4 THEN code_mac END
   WHERE id=$1 AND state='active' AND expires_at>clock_timestamp()`, c.id)
		if e != nil {
			unavailable(w)
			return
		}
		invalid(w)
		return
	}
	var hash string
	if !own {
		if !h.acquire(ctx) {
			return
		}
		hash, e = passhash.Hash(password)
		<-h.slots
		if e != nil {
			unavailable(w)
			return
		}
	}
	t, e := h.pool.Begin(ctx)
	if e != nil {
		unavailable(w)
		return
	}
	defer t.Rollback(ctx)
	if h.mailbox(ctx, t, c.email) != nil {
		unavailable(w)
		return
	}
	var final []byte
	e = t.QueryRow(ctx, `SELECT code_mac FROM email_challenge WHERE id=$1 AND state='active' AND email_norm=$2 AND purpose=$3
  AND coalesce(user_id,'')=$4 AND coalesce(version_at_issue,0)=$5 AND key_id=$6 FOR UPDATE`, c.id, c.email, c.kind, c.uid, c.ver, key).Scan(&final)
	if e != nil && e != pgx.ErrNoRows {
		unavailable(w)
		return
	}
	if !hmac.Equal(final, digest) {
		invalid(w)
		return
	}
	var at time.Time
	switch c.kind {
	case "register":
		c.uid = ulid.MustNew()
		e = t.QueryRow(ctx, `INSERT INTO "user"(id,email,password_hash,nickname,email_verified_at)
   VALUES($1,$2,$3,$4,clock_timestamp()) ON CONFLICT(email) DO NOTHING RETURNING email_verified_at`, c.uid, c.email, hash, nick).Scan(&at)
	case "verify_existing":
		e = t.QueryRow(ctx, `UPDATE "user" SET email_verified_at=clock_timestamp(),updated_at=clock_timestamp()
   WHERE id=$1 AND email=$2 AND auth_version=$3 AND password_hash=$4 AND email_verified_at IS NULL AND deleted_at IS NULL RETURNING email_verified_at`, c.uid, c.email, c.ver, oldHash).Scan(&at)
	case "reset":
		e = t.QueryRow(ctx, `UPDATE "user" SET password_hash=$4,password_changed_at=clock_timestamp(),updated_at=clock_timestamp(),auth_version=auth_version+1
   WHERE id=$1 AND email=$2 AND auth_version=$3 AND deleted_at IS NULL AND email_verified_at IS NOT NULL RETURNING password_changed_at`, c.uid, c.email, c.ver, hash).Scan(&at)
		if e == nil {
			_, e = t.Exec(ctx, `UPDATE email_challenge SET state='closed',closed_at=clock_timestamp(),code_mac=NULL,close_reason='reset'
    WHERE (email_norm=$1 OR user_id=$2) AND id<>$3 AND closed_at IS NULL`, c.email, c.uid, c.id)
		}
		if e == nil {
			_, e = t.Exec(ctx, `INSERT INTO email_delivery(id,user_id,kind,event_version,created_at) VALUES($1,$2,'password_changed',$3,$4)`, ulid.MustNew(), c.uid, c.ver+1, at)
		}
	}
	if e == pgx.ErrNoRows {
		invalid(w)
		return
	}
	if e != nil {
		unavailable(w)
		return
	}
	tag, e := t.Exec(ctx, `UPDATE email_challenge SET state='consumed',consumed_at=clock_timestamp(),closed_at=clock_timestamp(),code_mac=NULL WHERE id=$1 AND expires_at>clock_timestamp()`, c.id)
	if e != nil {
		unavailable(w)
		return
	}
	if tag.RowsAffected() != 1 {
		invalid(w)
		return
	}
	if t.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	switch c.kind {
	case "register":
		h.tokens(w, 201, c.uid, 0, true)
	case "reset":
		httpx.WriteJSON(w, 200, map[string]any{"status": "password_reset", "reauth_required": true})
	default:
		httpx.WriteJSON(w, 200, map[string]any{"email_verified": true, "email_verified_at": at})
	}
}
