package generate

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBindHomographs(t *testing.T) {
	refs := []wordRef{{"id1", "今日", "きょう", false}, {"id2", "今日", "こんにち", false}}
	msgs := []map[string]string{{"content": "key 是词的 surface"}}
	if err := bindPrompt(msgs, refs, ""); err != nil || !strings.Contains(msgs[0]["content"], "id2") {
		t.Fatal(err, msgs)
	}
	out := GenerationOutput{WordOccurrence: map[string]WordOcc{"id1": {Sentences: []string{"a"}}, "id2": {Sentences: []string{"b"}}}}
	if err := normalizeWords(&out, refs); err != nil || len(out.WordOccurrence) != 2 {
		t.Fatal(err)
	}
	out.WordOccurrence["今日"] = WordOcc{}
	if normalizeWords(&out, refs) == nil {
		t.Fatal("ambiguous surface")
	}
	if bindPrompt(msgs, make([]wordRef, 41), "phrases") == nil {
		t.Fatal("oversize")
	}
}

func TestCanonicalOutput(t *testing.T) {
	refs := []wordRef{{"a", "今日", "きょう", false}, {"b", "今日", "こんにち", false}}
	text := `{"materials":[{"type":"phrases","sentences":[{"id":"s1","text":"今日の社会","kana":"きょうのしゃかい"},{"id":"s2","text":"今日の社会","kana":"こんにちのしゃかい"}]}],"word_occurrence":{"a":["s1"],"b":["s2"]}}`
	got, err := canonicalOutput(text, refs)
	if err != nil {
		t.Fatal(err)
	}
	var out GenerationOutput
	if err := json.Unmarshal([]byte(got), &out); err != nil {
		t.Fatal(err)
	}
	dedupMaterials(&out)
	if len(out.Materials[0].Sentences) != 2 || len(out.Validate(map[string]bool{"a": false, "b": false}, false)) > 0 {
		t.Fatal(got)
	}
	if _, err := canonicalOutput(strings.Replace(text, `"b":`, `"今日":`, 1), refs); err == nil {
		t.Fatal("ambiguous")
	}
	old := `{"materials":[{"type":"phrases","sentences":[{"id":"s1","speaker":"今日"}]}],"substitution_items":[{"word_id":"今日"}]}`
	got, err = canonicalOutput(old, refs[:1])
	if err != nil || !strings.Contains(got, `"word_occurrence":{"a":["s1"]}`) || !strings.Contains(got, `"word_id":"a"`) {
		t.Fatal(got, err)
	}
}
