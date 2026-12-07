// 影视本逐句生词提取 v2：每句最多 10 个，保留原句形与中文词性。
// 用法：go run ./cmd/vbwords <sentences.json> <out.json>
package main

import (
	"encoding/json"
	"os"
	"strings"
	"unicode"

	ipa "github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

type word struct {
	Word    string `json:"word"`
	Reading string `json:"reading"`
	POS     string `json:"pos"`
	Surface string `json:"surface"`
}

var stop = map[string]bool{
	"こと": true, "もの": true, "やつ": true, "ところ": true, "とき": true, "ため": true,
	"ほう": true, "わけ": true, "はず": true, "つもり": true, "よう": true,
	"さん": true, "ちゃん": true, "君": true, "奴": true,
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
func kataToHira(s string) string {
	out := []rune(s)
	for i, r := range out {
		if r >= 0x30A1 && r <= 0x30F6 {
			out[i] = r - 0x60
		}
	}
	return string(out)
}

func main() {
	if len(os.Args) < 3 {
		panic("usage: vbwords <sentences.json> <out.json>")
	}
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
			pos := ""
			if len(posAll) > 0 {
				pos = posAll[0]
			}
			switch pos {
			case "名詞", "動詞", "形容詞", "形容動詞", "副詞", "連体詞", "接続詞", "感動詞":
			default:
				continue
			}
			if len(posAll) > 1 && (posAll[1] == "非自立" || posAll[1] == "接尾" || posAll[1] == "助動詞") {
				continue
			}
			if pos == "名詞" && len(posAll) > 1 && posAll[1] == "数詞" {
				continue
			}
			isPronoun := pos == "名詞" && len(posAll) > 1 && posAll[1] == "代名詞"
			if (pos == "名詞" || pos == "副詞") && !hasKanji(m.Surface) && !isKata(m.Surface) && !isPronoun {
				continue
			}
			base, ok := m.BaseForm()
			if !ok || base == "" {
				base = m.Surface
			}
			if stop[base] || stop[m.Surface] || len([]rune(base)) < 2 || base == "ない" || seen[base] {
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
			zh := ""
			switch pos {
			case "名詞":
				if len(posAll) > 1 && posAll[1] == "代名詞" {
					zh = "代词"
				} else {
					zh = "名词"
				}
			case "動詞":
				zh = "动词"
			case "形容詞":
				zh = "イ形容词"
			case "形容動詞":
				zh = "ナ形容词"
			case "副詞":
				zh = "副词"
			case "連体詞":
				zh = "连体词"
			case "接続詞":
				zh = "连词"
			case "感動詞":
				zh = "感叹词"
			}
			seen[base] = true
			list = append(list, word{Word: base, Reading: strings.ToLower(kataToHira(reading)), POS: zh, Surface: m.Surface})
			if len(list) >= 10 {
				break
			}
		}
		all = append(all, list)
	}
	out, _ := json.Marshal(all)
	if err := os.WriteFile(os.Args[2], out, 0644); err != nil {
		panic(err)
	}
}
