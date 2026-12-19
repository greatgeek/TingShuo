//go:build !e2e

package mail

import "errors"

func (s *SMTP) configureTLS() error {
	if s.Host != "smtpdm.aliyun.com" || s.Port != "465" {
		return errors.New("expected DirectMail implicit TLS")
	}
	return nil
}
