package generate

import (
	"reflect"
	"testing"

	"github.com/greatgeek/TingShuo/backend/internal/jatext"
)

func TestTextCompatibility(t *testing.T) {
	for _, text := range []string{"", "三時に会います。", "カイケイ", "请帮忙"} {
		if !reflect.DeepEqual(BuildRubyTokens(text), jatext.BuildRubyTokens(text)) ||
			Reading(text) != jatext.Reading(text) ||
			HasSimplifiedChinese(text) != jatext.HasSimplifiedChinese(text) {
			t.Fatalf("text mismatch for %q", text)
		}
	}
	if HasSimplifiedChinese("写真を撮る") || !HasSimplifiedChinese("请帮忙") {
		t.Fatal("simplified Chinese check changed")
	}
}
