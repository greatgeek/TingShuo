//go:build e2e

package mail

import (
	"crypto/x509"
	"errors"
	"os"
)

func (s *SMTP) configureTLS() error {
	pem, e := os.ReadFile("fixture.crt")
	s.roots = x509.NewCertPool()
	if os.Getenv("APP_ENV") != "test" || s.Host != "127.0.0.1" || e != nil || !s.roots.AppendCertsFromPEM(pem) {
		return errors.New("expected isolated test SMTP")
	}
	return nil
}
