package main

import (
	"encoding/json"
	"os"
	"unicode"

	ipa "github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

func kataToHira(s string) string {
	out := []rune(s)
	for i, r := range out {
		if r >= 0x30A1 && r <= 0x30F6 {
			out[i] = r - 0x60
		}
	}
	return string(out)
}

func hasKanji(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func main() {
	b, err := os.ReadFile(os.Args[1])
	if err != nil {
		panic(err)
	}
	var doc struct {
		Sentences []struct {
			Jp string `json:"jp"`
		} `json:"sentences"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		panic(err)
	}
	t, err := tokenizer.New(ipa.Dict())
	if err != nil {
		panic(err)
	}
	all := make([][][]any, 0, len(doc.Sentences))
	for _, s := range doc.Sentences {
		toks := make([][]any, 0, 16)
		for _, m := range t.Tokenize(s.Jp) {
			if m.ID == tokenizer.BosEosID || m.Surface == "" {
				continue
			}
			surface := m.Surface
			reading := ""
			if r, ok := m.Reading(); ok {
				reading = kataToHira(r)
			}
			var tok []any
			if hasKanji(surface) && reading != "" {
				tok = append(tok, surface, reading)
			} else {
				tok = append(tok, surface, nil)
			}
			if base, ok := m.BaseForm(); ok && base != "" && base != surface {
				posAll := m.POS()
				pos := ""
				if len(posAll) > 0 {
					pos = posAll[0]
				}
				if pos == "名詞" || pos == "動詞" || pos == "形容詞" || pos == "副詞" {
					tok = append(tok, base)
				}
			}
			toks = append(toks, tok)
		}
		all = append(all, toks)
	}
	out, _ := json.Marshal(all)
	os.Stdout.Write(out)
}
