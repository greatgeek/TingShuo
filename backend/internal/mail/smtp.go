// Package mail sends fixed transactional messages over implicit TLS.
package mail

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
	"html"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"strings"
	"time"
)

type Result string

const (
	Sent             Result = "sent"
	Temporary        Result = "temporary"
	Permanent        Result = "permanent"
	InvalidRecipient Result = "invalid_recipient"
	Unknown          Result = "unknown"
)

type Mailer interface {
	SendCode(context.Context, string, string, string) Result
	SendPasswordChanged(context.Context, string, time.Time) Result
}

type SMTP struct {
	Host, Port, Username, Password, From, Name, ReplyTo string
	roots                                               *x509.CertPool
}

func (s *SMTP) Validate() error {
	for _, a := range []string{s.From, s.ReplyTo, s.Username} {
		if m, e := mail.ParseAddress(a); e != nil || m.Address != a || strings.ContainsAny(a, "\r\n") {
			return errors.New("invalid mail address configuration")
		}
	}
	if s.Password == "" || strings.ContainsAny(s.Name, "\r\n") {
		return errors.New("invalid SMTP configuration")
	}
	return s.configureTLS()
}

func (s *SMTP) SendCode(ctx context.Context, to, purpose, code string) Result {
	op := map[string]string{"register": "注册", "reset": "找回密码", "verify_existing": "确认邮箱"}[purpose]
	if op == "" {
		return Permanent
	}
	return s.send(ctx, to, "【听说】"+op+"验证码", "你正在申请"+op+"。验证码为 "+code+"，10 分钟内有效，仅限本次操作。请勿转发，非本人操作请忽略。")
}

func (s *SMTP) SendPasswordChanged(ctx context.Context, to string, when time.Time) Result {
	return s.send(ctx, to, "【听说】密码已更新", "密码已于 "+when.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02 15:04:05")+"（北京时间）更新。所有设备需重新登录。若非本人操作，请联系 "+s.ReplyTo+"。请勿提供密码或验证码。")
}

func classify(err error, uncertain bool) Result {
	var e *textproto.Error
	if errors.As(err, &e) {
		if e.Code >= 500 {
			return Permanent
		}
		return Temporary
	}
	if uncertain {
		return Unknown
	}
	return Temporary
}

func (s *SMTP) send(ctx context.Context, to, title, body string) Result {
	d := tls.Dialer{Config: &tls.Config{ServerName: s.Host, MinVersion: tls.VersionTLS12, RootCAs: s.roots}}
	conn, e := d.DialContext(ctx, "tcp", net.JoinHostPort(s.Host, s.Port))
	if e != nil {
		return Temporary
	}
	defer conn.Close()
	if deadline, ok := ctx.Deadline(); ok {
		conn.SetDeadline(deadline)
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	c, e := smtp.NewClient(conn, s.Host)
	if e != nil {
		return classify(e, false)
	}
	defer c.Close()
	auth := smtp.PlainAuth("", s.Username, s.Password, s.Host)
	if ok, modes := c.Extension("AUTH"); ok && !strings.Contains(modes, "PLAIN") && strings.Contains(modes, "LOGIN") {
		auth = &loginAuth{user: s.Username, password: s.Password}
	}
	if e = c.Auth(auth); e != nil {
		return classify(e, false)
	}
	if e = c.Mail(s.From); e != nil {
		return classify(e, false)
	}
	if e = c.Rcpt(to); e != nil {
		var pe *textproto.Error
		if errors.As(e, &pe) && (pe.Code == 551 || strings.Contains(pe.Msg, "5.1.1")) {
			return InvalidRecipient
		}
		return classify(e, false)
	}
	w, e := c.Data()
	if e != nil {
		return classify(e, false)
	}
	from := (&mail.Address{Name: s.Name, Address: s.From}).String()
	_, e = fmt.Fprintf(w, "From: %s\r\nReply-To: %s\r\nDate: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=ts-mail\r\n\r\n", from, s.ReplyTo, time.Now().Format(time.RFC1123Z), mime.BEncoding.Encode("UTF-8", title))
	if e != nil {
		return Temporary
	}
	for _, part := range [][2]string{{"plain", body}, {"html", "<p>" + html.EscapeString(body) + "</p>"}} {
		_, e = fmt.Fprintf(w, "--ts-mail\r\nContent-Type: text/%s; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n%s\r\n", part[0], base64.StdEncoding.EncodeToString([]byte(part[1])))
		if e != nil {
			return Temporary
		}
	}
	if _, e = w.Write([]byte("--ts-mail--\r\n")); e != nil {
		return Temporary
	}
	if e = w.Close(); e != nil {
		return classify(e, true)
	}
	return Sent
}

type loginAuth struct {
	user, password string
	step           int
}

func (a *loginAuth) Start(server *smtp.ServerInfo) (string, []byte, error) {
	if !server.TLS {
		return "", nil, errors.New("SMTP requires TLS")
	}
	return "LOGIN", nil, nil
}
func (a *loginAuth) Next(_ []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	a.step++
	switch a.step {
	case 1:
		return []byte(a.user), nil
	case 2:
		return []byte(a.password), nil
	}
	return nil, errors.New("invalid SMTP challenge")
}
