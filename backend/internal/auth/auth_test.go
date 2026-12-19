package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/internal/mail"
	"github.com/greatgeek/TingShuo/backend/pkg/jwtw"
	"github.com/greatgeek/TingShuo/backend/pkg/passhash"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRules(t *testing.T) {
	for _, v := range []struct {
		p     string
		valid bool
	}{
		{strings.Repeat("好", 14), false}, {strings.Repeat("中文", 7) + " ", true}, {strings.Repeat("中文", 12), true}, {strings.Repeat("中文", 12) + " ", false}, {"password12345678", false}, {"someone@example.test", false},
	} {
		if policy("someone@example.test", v.p) != v.valid {
			t.Fatal("password boundary")
		}
	}
	for _, s := range []string{"@example.test", "Foo <a@example.test>", "aa@a.test\r\n", "a@b.test,c@d.test", "a@-test.test", strings.Repeat("a", 65) + "@example.test"} {
		if address(s) {
			t.Fatal("invalid address accepted")
		}
	}
	if !address(" A.B+tag@example.test ") {
		t.Fatal("valid address rejected")
	}
	h := Handler{cfg: Config{OTP: "fixture", KeyID: "a"}}
	c := challenge{id: "a", kind: "reset", email: "b", uid: "c"}
	v := h.digest(c, "000012")
	if !digits.MatchString("000012") || digits.MatchString("００００１２") || bytes.Equal(v, h.digest(c, "12")) {
		t.Fatal("code format")
	}
	for _, change := range []func(*challenge){func(x *challenge) { x.kind = "register" }, func(x *challenge) { x.uid = "" }, func(x *challenge) { x.ver++ }, func(x *challenge) { x.email = "d" }, func(x *challenge) { x.id = "e" }} {
		x := c
		change(&x)
		if bytes.Equal(v, h.digest(x, "000012")) {
			t.Fatal("unbound code")
		}
	}
	h.cfg.KeyID = "b"
	if bytes.Equal(v, h.digest(c, "000012")) {
		t.Fatal("key ID")
	}
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "[2001:db8::2]:567"
	r.Header.Set("X-Real-IP", "192.0.2.1")
	if httpx.ClientIP(r) != "2001:db8::2" {
		t.Fatal("spoofed ip")
	}
	r.RemoteAddr = "127.0.0.1:123"
	if httpx.ClientIP(r) != "192.0.2.1" {
		t.Fatal("proxy ip")
	}
}

type inbox struct {
	code          string
	result        mail.Result
	changed, sent int
}

func (i *inbox) SendCode(_ context.Context, _, _, code string) mail.Result {
	i.sent++
	i.code = code
	return i.result
}

func (i *inbox) SendPasswordChanged(context.Context, string, time.Time) mail.Result {
	i.changed++
	return i.result
}

func TestEmailPostgres(t *testing.T) {
	dsn := os.Getenv("TINGSHUO_TEST_DB")
	if dsn == "" {
		t.Skip("requires e2e/run.py --all private cluster")
	}
	cfg, e := pgxpool.ParseConfig(dsn)
	if e != nil || cfg.ConnConfig.Host != "127.0.0.1" || cfg.ConnConfig.Database != "audit_test" || len(cfg.ConnConfig.Fallbacks) != 0 {
		t.Fatal("local audit_test required")
	}
	schema := "auth_" + strings.ToLower(ulid.MustNew())
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	ctx := context.Background()
	pool, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		t.Fatal("connect")
	}
	defer pool.Close()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := pool.Exec(ctx, q, args...); e != nil {
			t.Fatal("fixture SQL failed")
		}
	}
	check := func(q string) {
		t.Helper()
		var ok bool
		if e := pool.QueryRow(ctx, q).Scan(&ok); e != nil || !ok {
			t.Fatal("database invariant")
		}
	}
	exec("CREATE SCHEMA " + schema)
	defer exec("DROP SCHEMA " + schema + " CASCADE")
	for _, file := range []string{"000001_init.up", "000046_email_auth.up", "000046_email_auth.up", "000046_email_auth.down", "000046_email_auth.down", "000046_email_auth.up"} {
		b, e := os.ReadFile("../../migrations/" + file + ".sql")
		if e != nil {
			t.Fatal("migration missing")
		}
		exec(string(b))
	}
	box := &inbox{result: mail.Sent}
	jwtKey := ulid.MustNew()
	h := NewHandler(pool, jwtw.New(jwtKey))
	h.signer.LegacyUntil = time.Now().Add(time.Hour)
	h.cfg = Config{Mailer: box, OTP: ulid.MustNew() + ulid.MustNew(), Rate: ulid.MustNew() + ulid.MustNew(), KeyID: "a", Register: true, Verify: true, Reset: true, Timeout: time.Second, Hour: 100, Day: 500}
	type fields = map[string]string
	request := func(fn http.HandlerFunc, data fields, token string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(data)
		r := httptest.NewRequest("POST", "/", bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
			h.Middleware(fn).ServeHTTP(rec, r)
		} else {
			fn(rec, r)
		}
		return rec
	}
	call := func(fn http.HandlerFunc, data fields, tok string, status int) map[string]any {
		t.Helper()
		r := request(fn, data, tok)
		if r.Code != status {
			t.Fatalf("status %d want %d", r.Code, status)
		}
		var obj map[string]any
		if json.Unmarshal(r.Body.Bytes(), &obj) != nil {
			t.Fatal("bad JSON")
		}
		return obj
	}
	run := func() {
		t.Helper()
		if ok, e := h.deliverOne(ctx); e != nil || !ok {
			t.Fatal("worker failed")
		}
	}
	advance := func() {
		exec("UPDATE auth_rate_event SET occurred_at=occurred_at-interval '16 minutes' WHERE scope<>'outbound'")
	}
	const email = "new@example.test"
	const pwd = "local long phrase"
	reg := fields{"email": email, "password": pwd}
	send := func(email, kind string) fields { return fields{"email": email, "purpose": kind} }
	if call(h.Register, reg, "", 400)["error"].(map[string]any)["code"] != "EMAIL_CODE_REQUIRED" {
		t.Fatal("missing code")
	}
	call(h.Login, reg, "", 401)
	check(`SELECT NOT EXISTS(SELECT FROM "user")`)
	oldHash, _ := passhash.Hash("short123")
	exec(`INSERT INTO "user"(id,email,password_hash,deleted_at) VALUES('old','old@example.test',$1,NULL),('gone','gone@example.test',$1,now())`, oldHash)
	accepted := request(h.SendCode, send(email, "register"), "")
	if accepted.Code != 202 {
		t.Fatal("not accepted")
	}
	for _, addr := range []string{"old@example.test", "gone@example.test", "absent@example.test"} {
		r := request(h.SendCode, send(addr, "reset"), "")
		if r.Code != 202 || r.Body.String() != accepted.Body.String() {
			t.Fatal("enumeration")
		}
	}
	for range 4 {
		run()
	}
	if box.sent != 1 {
		t.Fatal("suppression")
	}
	check(`SELECT count(*)=2 FROM "user"`)
	r := request(h.SendCode, send(email, "reset"), "")
	if r.Code != 429 || r.Header().Get("Retry-After") == "" {
		t.Fatal("cooldown")
	}
	call(h.SendCode, send("fifth@example.test", "reset"), "", 202)
	run()
	call(h.SendCode, send("sixth@example.test", "reset"), "", 429)
	correct := box.code
	reg["code"] = "000000"
	if correct == reg["code"] {
		reg["code"] = "000001"
	}
	for range 5 {
		call(h.Register, reg, "", 400)
	}
	reg["code"] = correct
	call(h.Register, reg, "", 400)
	check(`SELECT count(*)=1 FROM email_challenge WHERE failed_attempts=5 AND state='closed' AND code_mac IS NULL`)
	advance()
	call(h.SendCode, send(email, "register"), "", 202)
	run()
	exec("UPDATE email_challenge SET issued_at=now()-interval '11 minutes',expires_at=now() WHERE state='active'")
	reg["code"] = box.code
	call(h.Register, reg, "", 400)
	advance()
	call(h.SendCode, send(email, "register"), "", 202)
	run()
	reg["code"] = box.code
	out := make(chan *httptest.ResponseRecorder, 20)
	for range 20 {
		go func() { out <- request(h.Register, reg, "") }()
	}
	var session map[string]any
	successes := 0
	for range 20 {
		r := <-out
		switch r.Code {
		case 201:
			successes++
			json.Unmarshal(r.Body.Bytes(), &session)
		case 400, 429:
		default:
			t.Fatal("concurrent submit", r.Code)
		}
	}
	if successes != 1 || session["email_verified"] != true {
		t.Fatal("single consumption")
	}
	advance()
	call(h.Register, reg, "", 400)
	login := fields{"email": email, "password": pwd}
	second := call(h.Login, login, "", 200)
	legacy := func(typ string) string {
		uid := session["user_id"].(string)
		claims := jwtw.Claims{UserID: uid, Type: typ, RegisteredClaims: jwt.RegisteredClaims{Subject: uid, IssuedAt: jwt.NewNumericDate(time.Now()), ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))}}
		v, e := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(jwtKey))
		if e != nil {
			t.Fatal("legacy signing")
		}
		return v
	}
	legacyAccess, legacyRefresh := legacy(jwtw.TypeAccess), fields{"refresh_token": legacy(jwtw.TypeRefresh)}
	call(h.Refresh, legacyRefresh, "", 200)
	call(h.Capabilities, fields{}, legacyAccess, 200)
	access := session["access_token"].(string)
	refresh := fields{"refresh_token": session["refresh_token"].(string)}
	if len(call(h.Refresh, refresh, "", 200)) != 1 {
		t.Fatal("refresh contract")
	}
	call(h.SendCode, send(email, "reset"), "", 202)
	run()
	reset := fields{"email": email, "new_password": "a different long phrase", "code": box.code}
	exec(`ALTER TABLE email_delivery ADD CONSTRAINT fail_notice CHECK(kind<>'password_changed')`)
	call(h.Reset, reset, "", 503)
	check(`SELECT auth_version=0 FROM "user" WHERE email='new@example.test'`)
	exec("ALTER TABLE email_delivery DROP CONSTRAINT fail_notice")
	if data := call(h.Reset, reset, "", 200); data["reauth_required"] != true || len(data) != 2 {
		t.Fatal("reset session")
	}
	run()
	if box.changed != 1 {
		t.Fatal("missing notification")
	}
	call(h.Reset, reset, "", 400)
	call(h.Refresh, legacyRefresh, "", 401)
	call(h.Capabilities, fields{}, legacyAccess, 401)
	for _, s := range []map[string]any{session, second} {
		call(h.Refresh, fields{"refresh_token": s["refresh_token"].(string)}, "", 401)
		call(h.SendOwn, fields{}, s["access_token"].(string), 401)
	}
	call(h.Login, login, "", 401)
	login["password"] = reset["new_password"]
	fresh := call(h.Login, login, "", 200)
	call(h.Refresh, fields{"refresh_token": fresh["refresh_token"].(string)}, "", 200)
	call(h.SendOwn, fields{}, access, 401)
	advance()
	old := call(h.Login, fields{"email": "old@example.test", "password": "short123"}, "", 200)
	if old["email_verified"] != false {
		t.Fatal("legacy account")
	}
	token := old["access_token"].(string)
	call(h.SendOwn, fields{}, token, 202)
	run()
	verify := fields{"current_password": "wrong", "code": box.code}
	call(h.Verify, verify, token, 403)
	verify["current_password"] = "short123"
	call(h.Verify, verify, token, 200)
	check(`SELECT email_verified_at IS NOT NULL AND auth_version=0 FROM "user" WHERE id='old'`)
	advance()
	box.result = mail.Permanent
	call(h.SendCode, send("bad@example.test", "register"), "", 202)
	run()
	check(`SELECT count(*)=1 FROM email_delivery d JOIN email_challenge c ON c.id=d.challenge_id WHERE d.state='dead' AND c.code_mac IS NULL AND c.state='closed'`)
	box.result = mail.Unknown
	call(h.SendCode, send("unknown@example.test", "register"), "", 202)
	run()
	check(`SELECT count(*)=1 FROM email_delivery d JOIN email_challenge c ON c.id=d.challenge_id WHERE d.state='unknown' AND c.state='active'`)
	advance()
	box.result = mail.Sent
	call(h.SendCode, send("again@example.test", "register"), "", 202)
	run()
	prev := box.code
	advance()
	call(h.SendCode, send("again@example.test", "register"), "", 202)
	call(h.Register, fields{"email": "again@example.test", "password": pwd, "code": prev}, "", 400)
	run()
	check(`SELECT count(*)=1 FROM email_challenge WHERE email_norm='again@example.test' AND close_reason='resend' AND code_mac IS NULL`)
	h.cfg.Hour = 1
	call(h.SendCode, send("budget@example.test", "register"), "", 503)
	exec(`UPDATE "user" SET deleted_at=now() WHERE id='old'`)
	call(h.SendOwn, fields{}, token, 401)
}

func TestStrictJSON(t *testing.T) {
	for _, raw := range []string{`{"email":"a","email":"b"}`, `{"email":null}`, `{"email":42}`, `{}{}`, `{"nickname":"a"}`, "{" + strings.Repeat(" ", 8192) + "}"} {
		r := httptest.NewRequest("POST", "/", strings.NewReader(raw))
		r.Header.Set("Content-Type", "application/json")
		if decode(httptest.NewRecorder(), r, &struct{ Email string }{}) {
			t.Fatal("invalid body accepted")
		}
	}
}
