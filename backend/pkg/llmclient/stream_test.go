package llmclient

import (
	"strings"
	"testing"
)

func TestCompletion(t *testing.T) {
	prefix := `data: {"choices":[{"delta":{"content":"abc"}}]}` + "\n"
	for _, end := range []string{"data: [DONE]", "", "data: {bad}\ndata: [DONE]", `data: {"choices":[{"finish_reason":"length"}]}` + "\ndata: [DONE]", `data: {"error":"oops"}` + "\ndata: [DONE]"} {
		var got string
		err := ReadStream(strings.NewReader(prefix+end), func(s, _ string) error { got += s; return nil })
		if got != "abc" || (err == nil) != (end == "data: [DONE]") {
			t.Fatal(end, err, got)
		}
	}
}

func TestFinishStopWithoutDone(t *testing.T) {
	stream := `data: {"choices":[{"delta":{"content":"abc"}}]}` + "\n" +
		`data: {"choices":[{"finish_reason":"stop","delta":{"content":"!"}}]}`
	var got string
	err := ReadStream(strings.NewReader(stream), func(s, _ string) error { got += s; return nil })
	if err != nil || got != "abc!" {
		t.Fatal(err, got)
	}
}
