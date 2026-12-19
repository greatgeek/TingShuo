package english

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWorkspace(t *testing.T) {
	h := New(nil)
	for _, tc := range []struct {
		slot, value string
		share, ok   bool
	}{
		{"book:abc", `{"name":"test","extra":"private","dirs":[{"name":"foo","words":["weak-w0"]}]}`, true, true},
		{"book:abc", `{"name":"test","dirs":[{"name":"foo","words":["weak-s0"]}]}`, false, false},
		{"book:abc", `{"name":"test","dirs":[{"name":"foo","words":[]}]}`, true, false},
		{"quiz:weak", "{}", true, false}, {"ja:weak", "{}", false, false}, {"read:link", "2", false, false},
		{"read:link", `{"line":1}`, false, true}, {"recite:weak", `{"line":42}`, false, false},
		{"film:weak", "-1", false, false}, {"story:plans", "9", false, true},
		{"card:1", `{"due":"2026-02-30","level":2}`, false, false},
		{"card:1", `{"due":"2026-02-28","level":2}`, false, true},
		{"mark:weak-w0", `"pass"`, false, false}, {"stage:weak-w0", `"again"`, false, true},
	} {
		u := update{Slot: tc.slot, Value: json.RawMessage(tc.value), Publish: tc.share}
		if h.validateUpdate(&u) != tc.ok || strings.Contains(string(u.Value), "private") {
			t.Errorf("invalid check %+v", tc)
		}
	}
}
