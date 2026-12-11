// pibotoken：把 Windows OCR 的逐字框按 kagome 分词结果合成词级热区（相对坐标）。
package main

import (
	"encoding/json"
	"os"
	"sort"
	"strings"
	"unicode"

	ipa "github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

type box struct {
	T string  `json:"t"`
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}
type line struct {
	Text  string `json:"text"`
	Words []box  `json:"words"`
	Box   *box   `json:"box,omitempty"`
}
type page struct {
	BookID string `json:"book_id"`
	PageNo int    `json:"page_no"`
	PX     int    `json:"px"`
	PY     int    `json:"py"`
	Lines  []line `json:"lines"`
}
type input struct {
	Pages []page `json:"pages"`
}
type hotspot struct {
	Surface string  `json:"surface"`
	Reading string  `json:"reading"`
	POS     string  `json:"pos"`
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
	W       float64 `json:"w"`
	H       float64 `json:"h"`
}
type outPage struct {
	BookID   string    `json:"book_id"`
	PageNo   int       `json:"page_no"`
	Hotspots []hotspot `json:"hotspots"`
}
type output struct {
	Pages []outPage `json:"pages"`
}

type cbox struct {
	ch rune
	b  box
}

func kataToHira(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= 0x30A1 && r <= 0x30F6 {
			r -= 0x60
		}
		b.WriteRune(r)
	}
	return b.String()
}

func hasKanji(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func union(boxes []box) (float64, float64, float64, float64) {
	x0, y0 := boxes[0].X, boxes[0].Y
	x1, y1 := boxes[0].X+boxes[0].W, boxes[0].Y+boxes[0].H
	for _, b := range boxes[1:] {
		if b.X < x0 {
			x0 = b.X
		}
		if b.Y < y0 {
			y0 = b.Y
		}
		if b.X+b.W > x1 {
			x1 = b.X + b.W
		}
		if b.Y+b.H > y1 {
			y1 = b.Y + b.H
		}
	}
	return x0, y0, x1 - x0, y1 - y0
}

func main() {
	var in input
	if err := json.NewDecoder(os.Stdin).Decode(&in); err != nil {
		panic(err)
	}
	t, err := tokenizer.New(ipa.Dict())
	if err != nil {
		panic(err)
	}
	out := output{}
	for _, pg := range in.Pages {
		res := outPage{BookID: pg.BookID, PageNo: pg.PageNo, Hotspots: []hotspot{}}
		for _, ln := range pg.Lines {
			words := ln.Words
			if len(words) == 0 && ln.Box != nil {
				var rs []rune
				for _, r := range ln.Text {
					if !unicode.IsSpace(r) && r != '　' {
						rs = append(rs, r)
					}
				}
				if len(rs) > 0 {
					step := ln.Box.W / float64(len(rs))
					for i, r := range rs {
						words = append(words, box{T: string(r), X: ln.Box.X + step*float64(i), Y: ln.Box.Y, W: step, H: ln.Box.H})
					}
				}
			}
			var chars []cbox
			for _, w := range words {
				rs := []rune(w.T)
				if len(rs) == 0 {
					continue
				}
				for i, r := range rs {
					// 多字符 OCR 块按字符数均分宽度，保证词框大致落在原位置
					b := w
					if len(rs) > 1 {
						step := w.W / float64(len(rs))
						b.X = w.X + step*float64(i)
						b.W = step
					}
					if unicode.IsSpace(r) || r == '\u3000' {
						continue
					}
					chars = append(chars, cbox{ch: r, b: b})
				}
			}
			if len(chars) == 0 {
				continue
			}
			text := make([]rune, len(chars))
			for i := range chars {
				text[i] = chars[i].ch
			}
			pos := 0
			for _, m := range t.Tokenize(string(text)) {
				if m.ID == tokenizer.BosEosID {
					continue
				}
				surface := m.Surface
				if surface == "" {
					continue
				}
				n := len([]rune(surface))
				if pos+n > len(chars) {
					break
				}
				// OCR 文本与分词表记必须逐字一致，否则跳过（由人工补/修）
				match := true
				for i := 0; i < n; i++ {
					if chars[pos+i].ch != []rune(surface)[i] {
						match = false
						break
					}
				}
				if !match {
					pos++
					continue
				}
				boxes := make([]box, 0, n)
				for i := 0; i < n; i++ {
					boxes = append(boxes, chars[pos+i].b)
				}
				pos += n
				p := m.POS()
				if len(p) > 0 && p[0] == "記号" {
					continue
				}
				// 纯标点/空白不生成热区
				onlyPunct := true
				for _, r := range surface {
					if unicode.IsLetter(r) || unicode.IsNumber(r) {
						onlyPunct = false
						break
					}
				}
				if onlyPunct {
					continue
				}
				reading, _ := m.Reading()
				reading = kataToHira(reading)
				if !hasKanji(surface) {
					reading = ""
				}
				posStr := strings.Join(p, ",")
				x, y, w, h := union(boxes)
				res.Hotspots = append(res.Hotspots, hotspot{
					Surface: surface, Reading: reading, POS: posStr,
					X: x / float64(pg.PX), Y: y / float64(pg.PY),
					W: w / float64(pg.PX), H: h / float64(pg.PY),
				})
			}
		}
		sort.SliceStable(res.Hotspots, func(i, j int) bool {
			if res.Hotspots[i].Y == res.Hotspots[j].Y {
				return res.Hotspots[i].X < res.Hotspots[j].X
			}
			return res.Hotspots[i].Y < res.Hotspots[j].Y
		})
		out.Pages = append(out.Pages, res)
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(out); err != nil {
		panic(err)
	}
}
