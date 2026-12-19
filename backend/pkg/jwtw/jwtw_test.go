package jwtw

import (
	"github.com/golang-jwt/jwt/v5"
	"testing"
	"time"
)

func TestLegacy(t *testing.T) {
	s := New("local")
	claims := Claims{UserID: "a", Type: TypeRefresh, RegisteredClaims: jwt.RegisteredClaims{Subject: "a", IssuedAt: jwt.NewNumericDate(time.Now()), ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))}}
	legacy, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.secret)
	if _, e := s.Parse(legacy); e == nil {
		t.Fatal("no cutoff")
	}
	s.LegacyUntil = time.Now().Add(time.Hour)
	if c, e := s.Parse(legacy); e != nil || *c.Version != 0 {
		t.Fatal("legacy version")
	}
	s.LegacyUntil = time.Now().Add(-time.Hour)
	if _, e := s.Parse(legacy); e == nil {
		t.Fatal("cutoff")
	}
}
