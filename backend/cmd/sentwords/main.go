package main

import (
	"encoding/json"
	"os"
	"strings"

	ipa "github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

type word struct {
	Word    string `json:"word"`
	Reading string `json:"reading"`
	POS     string `json:"pos"`
	Surface string `json:"surface"`
}

// 只留语法化程度高、单独记意义不大的词；基础动词与常用副词保留，方便零基础学习。
var stop = map[string]bool{
	"こと": true, "もの": true, "やつ": true, "ところ": true, "とき": true, "ため": true,
	"ほう": true, "わけ": true, "はず": true, "つもり": true, "よう": true, "そう": true,
	"さん": true, "ちゃん": true, "君": true, "様": true,
	"事": true, "物": true, "方": true, "時": true, "所": true, "ない": true,
}

func kataToHira(s string) string {
	out := []rune(s)
	for i, r := range out {
		if r >= 0x30A1 && r <= 0x30F6 {
			out[i] = r - 0x60
		}
	}
	return string(out)
}

func posCN(pos []string) string {
	if len(pos) == 0 {
		return ""
	}
	switch pos[0] {
	case "名詞":
		if len(pos) > 1 && pos[1] == "形容動詞語幹" {
			return "ナ形容词"
		}
		return "名词"
	case "動詞":
		return "动词"
	case "形容詞":
		return "イ形容词"
	case "副詞":
		return "副词"
	case "連体詞":
		return "连体词"
	case "接続詞":
		return "连词"
	}
	return ""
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
	all := make([][]word, 0, len(doc.Sentences))
	for _, s := range doc.Sentences {
		seen := map[string]bool{}
		list := []word{}
		for _, m := range t.Tokenize(s.Jp) {
			if m.ID == tokenizer.BosEosID || m.Surface == "" {
				continue
			}
			posAll := m.POS()
			label := posCN(posAll)
			if label == "" {
				continue
			}
			if len(posAll) > 1 && (posAll[1] == "非自立" || posAll[1] == "接尾" || posAll[1] == "助動詞") {
				continue
			}
			if posAll[0] == "名詞" && len(posAll) > 1 && (posAll[1] == "代名詞" || posAll[1] == "数詞" || posAll[1] == "数") {
				continue
			}
			base, ok := m.BaseForm()
			if !ok || base == "" {
				base = m.Surface
			}
			if stop[base] || stop[m.Surface] || seen[base] {
				continue
			}
			// 单字只收汉字词（目/手/気 等），单假名多为助词性成分。
			if len([]rune(base)) < 2 && !hasKanji(base) {
				continue
			}
			reading := ""
			for _, bt := range t.Tokenize(base) {
				if bt.ID == tokenizer.BosEosID {
					continue
				}
				if r, ok := bt.Reading(); ok {
					reading += r
				}
			}
			seen[base] = true
			list = append(list, word{Word: base, Reading: strings.ToLower(kataToHira(reading)), POS: label, Surface: m.Surface})
		}
		if len(list) > 10 {
			list = list[:10]
		}
		all = append(all, list)
	}
	out, _ := json.MarshalIndent(all, "", "  ")
	os.Stdout.Write(out)
}

func hasKanji(s string) bool {
	for _, r := range s {
		if r >= 0x4E00 && r <= 0x9FFF {
			return true
		}
	}
	return false
}
