package doubaopod

import (
	"strings"
	"testing"
)

func TestRoundCompletion(t *testing.T) {
	prefix := "event: 360\n" + `data: {"data":"YQ=="}` + "\n"
	for _, end := range []string{"event: 362", "", "event: 360", "event: 362\n" + `data: {"code":500}`} {
		_, err := readRounds(strings.NewReader(prefix+end), 1, nil)
		if (err == nil) != (end == "event: 362") {
			t.Fatal(end, err)
		}
	}
}
