package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"unicode"

	ipa "github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

type item struct {
	Lemma      string  `json:"lemma"`
	Surface    string  `json:"surface"`
	Reading    string  `json:"reading"`
	POS        string  `json:"pos"`
	Count      int     `json:"count"`
	First      int     `json:"first"`
	FirstJP    string  `json:"first_jp"`
	FirstStart float64 `json:"first_start"`
}

var stop = map[string]bool{
	"こと": true, "もの": true, "やつ": true, "ところ": true, "とき": true, "ため": true,
	"ほう": true, "わけ": true, "はず": true, "つもり": true, "よう": true, "そう": true,
	"どう": true, "こう": true, "ああ": true, "いる": true, "ある": true, "する": true,
	"なる": true, "できる": true, "やる": true, "くる": true, "いく": true, "くれる": true,
	"もらう": true, "あげる": true, "おれ": true, "お前": true, "わたし": true, "僕": true,
	"あんた": true, "さん": true, "ちゃん": true, "君": true, "人": true, "奴": true,
	"事": true, "物": true, "方": true, "時": true, "所": true,
}

func hasKanji(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func isKata(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if !(r >= 0x30A0 && r <= 0x30FF) {
			return false
		}
	}
	return true
}

func main() {
	b, err := os.ReadFile(os.Args[1])
	if err != nil {
		panic(err)
	}
	var doc struct {
		Sentences []struct {
			Start float64 `json:"start"`
			Jp    string  `json:"jp"`
		} `json:"sentences"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		panic(err)
	}
	t, err := tokenizer.New(ipa.Dict())
	if err != nil {
		panic(err)
	}
	counts := map[string]*item{}
	for i, s := range doc.Sentences {
		for _, m := range t.Tokenize(s.Jp) {
			if m.ID == tokenizer.BosEosID || m.Surface == "" {
				continue
			}
			posAll := m.POS()
			pos := ""
			if len(posAll) > 0 {
				pos = posAll[0]
			}
			if pos != "名詞" && pos != "動詞" && pos != "形容詞" && pos != "副詞" {
				continue
			}
			if len(posAll) > 1 && (posAll[1] == "非自立" || posAll[1] == "接尾" || posAll[1] == "助動詞") {
				continue
			}
			if pos == "名詞" && len(posAll) > 1 && (posAll[1] == "代名詞" || posAll[1] == "数詞") {
				continue
			}
			if (pos == "名詞" || pos == "副詞") && !hasKanji(m.Surface) && !isKata(m.Surface) {
				continue
			}
			base, ok := m.BaseForm()
			if !ok || base == "" {
				base = m.Surface
			}
			if stop[base] || stop[m.Surface] || len([]rune(base)) < 2 || base == "ない" {
				continue
			}
			key := base
			it := counts[key]
			if it == nil {
				reading := ""
				for _, bt := range t.Tokenize(base) {
					if bt.ID == tokenizer.BosEosID {
						continue
					}
					if r, ok := bt.Reading(); ok {
						reading += r
					}
				}
				reading = strings.ToLower(reading)
				it = &item{Lemma: base, Surface: base, Reading: reading, POS: pos, First: i + 1, FirstJP: s.Jp, FirstStart: s.Start}
				counts[key] = it
			}
			it.Count++
			if it.Surface == "" {
				it.Surface = m.Surface
			}
		}
	}
	out := make([]*item, 0, len(counts))
	for _, v := range counts {
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].First < out[j].First
	})
	if len(out) > 120 {
		out = out[:120]
	}
	b2, _ := json.MarshalIndent(out, "", "  ")
	os.Stdout.Write(b2)
	fmt.Println()
}
