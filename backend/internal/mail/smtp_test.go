package mail

import (
	"errors"
	"net/smtp"
	"net/textproto"
	"testing"
)

func TestOutcomes(t *testing.T) {
	timeout := errors.New("timeout")
	if classify(timeout, true) != Unknown || classify(timeout, false) != Temporary ||
		classify(&textproto.Error{Code: 451}, true) != Temporary || classify(&textproto.Error{Code: 550}, true) != Permanent {
		t.Fatal("SMTP category")
	}
	a := &loginAuth{}
	if _, _, e := a.Start(&smtp.ServerInfo{}); e == nil {
		t.Fatal("plaintext SMTP allowed")
	}
	if _, _, e := a.Start(&smtp.ServerInfo{TLS: true}); e != nil {
		t.Fatal("TLS rejected")
	}
}
