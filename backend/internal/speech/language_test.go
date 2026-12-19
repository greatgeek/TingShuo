package speech

import (
	"bytes"
	"encoding/binary"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSpeechLanguage(t *testing.T) {
	wav := make([]byte, 48)
	copy(wav, "RIFF")
	copy(wav[8:], "WAVE")
	binary.LittleEndian.PutUint16(wav[20:], 1)
	binary.LittleEndian.PutUint16(wav[22:], 1)
	binary.LittleEndian.PutUint32(wav[24:], 16000)
	binary.LittleEndian.PutUint16(wav[34:], 16)
	for _, tc := range []struct{ query, want string }{
		{"", "ja-JP"}, {"?language=en-US", "en-US"}, {"?language=unknown", "ja-JP"},
	} {
		h := NewHandler("test", "test")
		h.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if got := r.URL.Query().Get("language"); got != tc.want {
				t.Fatalf("got %s want %s", got, tc.want)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"DisplayText":"OK","RecognitionStatus":"Success"}`))}, nil
		})
		w := httptest.NewRecorder()
		h.Recognize(w, httptest.NewRequest("POST", "/speech/recognize"+tc.query, bytes.NewReader(wav)))
		if w.Code != 200 || !strings.Contains(w.Body.String(), "OK") {
			t.Error(w.Code, w.Body.String())
		}
	}
}
