package english

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/greatgeek/TingShuo/backend/pkg/ttsclient"
)

func TestSpaceKeys(t *testing.T) {
	h := New(nil)
	for _, c := range []change{
		{Action: "progress", Kind: "course", Item: "weak", Line: 7, Step: 8},
		{Action: "add", Kind: "unknown", Item: "link-w2"},
		{Action: "pass", Kind: "meaning", Item: "plans-s9"},
		{Action: "tick", Seconds: 15},
	} {
		if !h.valid(c) {
			t.Errorf("rejected %+v", c)
		}
	}
	for _, c := range []change{
		{Action: "progress", Kind: "course", Item: "weak", Line: 8},
		{Action: "finish", Kind: "course", Item: "weak", Step: 4},
		{Action: "add", Kind: "unknown", Item: "weak-s0"},
		{Action: "pass", Kind: "word", Item: "weak-w2"},
		{Action: "remove", Kind: "course", Item: "link"},
		{Action: "add", Kind: "favorite", Item: "ja"},
		{Action: "tick", Seconds: 100},
	} {
		if h.valid(c) {
			t.Errorf("accepted %+v", c)
		}
	}
}
func TestCoursePack(t *testing.T) {
	var books []struct {
		ID    string
		Lines []struct{ Text, Zh, Note string }
		Words []struct {
			Text, IPA, Zh, Pair, Example, Translation string
			Line                                      int
		}
		Quiz []struct {
			Options      []string
			Answer, Line int
		}
	}
	if err := json.Unmarshal(courses, &books); err != nil || len(books) < 3 {
		t.Fatal("missing sample lessons", err)
	}
	check := func(id string, k string, i int) {
		p := fmt.Sprintf("../../../web/english/audio/%s-%s%d.mp3", id, k, i)
		b, e := os.ReadFile(p)
		if e != nil || !ttsclient.ValidMP3(b) {
			t.Error(p)
		}
	}
	for _, b := range books {
		if len(b.Lines) < 6 || len(b.Quiz) < 2 || len(b.Words) < 4 {
			t.Fatal(b.ID)
		}
		for i, v := range b.Lines {
			if v.Text == "" || v.Zh == "" || v.Note == "" {
				t.Fatal(b.ID, i)
			}
			check(b.ID, "s", i)
		}
		for i, v := range b.Words {
			if v.Line < 0 || v.Line >= len(b.Lines) || v.Text == "" || v.Zh == "" || v.IPA == "" || v.Pair == "" || v.Example == "" || v.Translation == "" {
				t.Fatal(b.ID, i)
			}
			check(b.ID, "w", i)
			check(b.ID, "x", i)
		}
		for _, q := range b.Quiz {
			if q.Answer < 0 || q.Answer >= len(q.Options) || q.Line < 0 || q.Line >= len(b.Lines) {
				t.Fatal(b.ID, q)
			}
		}
	}
}
