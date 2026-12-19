package auth

import (
	"context"
	"errors"
	"os"
	"strconv"
	"time"

	"github.com/greatgeek/TingShuo/backend/internal/mail"
)

type Config struct {
	Mailer                  mail.Mailer
	OTP, Rate, KeyID        string
	Timeout                 time.Duration
	Hour, Day               int
	Register, Reset, Verify bool
}

func setting(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

type secrets struct{ rate, otp, smtp string }

func ProcessSecrets() secrets {
	return secrets{os.Getenv("AUTH_RATE_KEY"), os.Getenv("OTP_HMAC_KEY"), os.Getenv("SMTP_PASSWORD")}
}

func FromEnv(jwtSecret string, keys secrets) (Config, error) {
	bad := errors.New("invalid email authentication configuration")
	c := Config{OTP: keys.otp, Rate: keys.rate, KeyID: setting("OTP_KEY_ID", "v1"),
		Register: setting("AUTH_REGISTRATION_MODE", "verified") == "verified", Reset: setting("AUTH_RESET_ENABLED", "true") == "true", Verify: setting("AUTH_VERIFY_EXISTING_ENABLED", "true") == "true"}
	mode := os.Getenv("APP_ENV")
	if (mode != "production" && mode != "test" && mode != "development") || (mode == "production" && os.Getenv("DEV_PROXY") != "false") || len(c.Rate) < 32 || c.Rate == jwtSecret || (len(c.OTP) > 0 && (len(c.OTP) < 32 || c.OTP == jwtSecret || c.Rate == c.OTP)) {
		return c, bad
	}
	if setting("MAIL_PROVIDER", "directmail") != "directmail" {
		return c, bad
	}
	if os.Getenv("MAIL_SEND_ENABLED") != "true" {
		return c, nil
	}
	c.Timeout, _ = time.ParseDuration(setting("MAIL_TIMEOUT", "5s"))
	c.Hour, _ = strconv.Atoi(setting("MAIL_HOURLY_CAP", "100"))
	c.Day, _ = strconv.Atoi(setting("MAIL_DAILY_CAP", "500"))
	if len(c.OTP) < 32 || c.Hour < 1 || c.Hour > 100 || c.Day < 1 || c.Day > 500 || c.Timeout <= 0 || c.Timeout > 5*time.Second || setting("SMTP_TLS_MODE", "ssl") != "ssl" {
		return c, bad
	}
	sender := setting("MAIL_FROM", "no-reply@auth.tingshuo.xin")
	s := &mail.SMTP{Host: setting("SMTP_HOST", "smtpdm.aliyun.com"), Port: setting("SMTP_PORT", "465"), Username: setting("SMTP_USERNAME", sender), Password: keys.smtp, From: sender, Name: setting("MAIL_FROM_NAME", "听说 TingShuo"), ReplyTo: setting("MAIL_REPLY_TO", "tingshuosite@163.com")}
	if e := s.Validate(); e != nil {
		return c, e
	}
	c.Mailer = s
	return c, nil
}

func (h *Handler) Start(ctx context.Context, c Config) {
	h.cfg = c
	go h.maintenance(ctx)
	if c.Mailer != nil {
		for range 2 {
			go h.worker(ctx)
		}
	}
}

func (h *Handler) enabled(kind string) bool {
	return len(h.cfg.OTP) >= 32 && map[string]bool{"register": h.cfg.Register, "reset": h.cfg.Reset, "verify_existing": h.cfg.Verify}[kind]
}
