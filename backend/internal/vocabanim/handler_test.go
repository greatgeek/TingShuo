package vocabanim

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/greatgeek/TingShuo/backend/internal/review"
)

func TestManifest(t *testing.T) {
	good := `{"version":1,"episodes":[{"id":"ep","duration":60,"words":[{"key":"abc","surface":"写真","reading":"しゃしん"}]}]}`
	eps, err := parse([]byte(good))
	if err != nil || eps["ep"].find("abc").Surface != "写真" || eps["ep"].find("../abc").Key != "" {
		t.Fatal(err)
	}
	for _, s := range []string{"{}", `{"version":1,"episodes":[{"id":"../ep","duration":60,"words":[{"key":"abc","surface":"写真","reading":"しゃしん"}]}]}`, `{"version":1,"episodes":[{"id":"ep","duration":2,"words":[{},{}]}]}`} {
		if _, err := parse([]byte(s)); err == nil {
			t.Fatal(s)
		}
	}
}

func TestMatch(t *testing.T) {
	rows := []candidate{{surface: "サークル", reading: "circle"}, {surface: "ウェブサイト", reading: "website"}, {surface: "見る", reading: "みる"}, {surface: "見る", reading: "みる", meaning: "看见"}}
	for i, s := range []string{"サークル", "ウェブサイト"} {
		if match(word{Surface: s, Reading: s}, rows) != &rows[i] {
			t.Fatal(s)
		}
	}
	if match(word{Surface: "見る", Reading: "みる", Meaning: "看"}, rows) != &rows[3] || match(word{Surface: "花見"}, rows) != nil {
		t.Fatal("匹配错误")
	}
}

func TestGrade(t *testing.T) {
	for _, x := range []struct {
		r      string
		h      int
		want   string
		result review.Result
		hint   bool
	}{
		{"said", 0, "said", review.Pass, false},
		{"said", 1, "thought", review.Pass, true},
		{"thought", 0, "thought", review.Pass, true},
		{"forgot", 2, "forgot", review.Fail, false},
		{"watch_forgot", 0, "watch_forgot", review.Fail, false},
	} {
		if r, g, h := grade(x.r, x.h); r != x.want || g != x.result || h != x.hint {
			t.Fatal(x)
		}
	}
}

func TestDaily(t *testing.T) {
	for _, r := range []review.Result{review.Pass, review.Fail} {
		if !shouldApply(false, false, r) || shouldApply(true, false, r) != (r == review.Fail) || shouldApply(false, true, r) || shouldApply(true, true, r) {
			t.Fatal(r)
		}
	}
}

// 对仓库随附的前两集再做一次跨文件检查，避免更新清单后播放器指向不存在的片段。
func TestLesson16Bundle(t *testing.T) {
	root := "../../../web/vocab-animation"
	raw, err := os.ReadFile(filepath.Join(root, "index.json"))
	if os.IsNotExist(err) {
		t.Skip("web assets unavailable in backend-only checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	eps, err := parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Episodes []struct {
			ID, Video, Poster, Cover string
			Words                    []struct {
				Role, Poster, Audio string
				Story               string  `json:"story_clip"`
				Test                string  `json:"test_clip"`
				Start               float64 `json:"clip_start"`
				End                 float64 `json:"clip_end"`
			}
			Cues []struct {
				Start, End float64
				JP         string
				Tokens     []struct{ S string }
			}
		}
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	check := func(name string) {
		if !filepath.IsLocal(name) || strings.Contains(name, ":") {
			t.Fatalf("invalid asset %q", name)
		}
		stat, err := os.Stat(filepath.Join(root, name))
		if err != nil || stat.IsDir() || stat.Size() == 0 {
			t.Fatalf("missing asset %s", name)
		}
	}
	found := 0
	for _, a := range m.Episodes {
		if a.ID != "l16-ep01" && a.ID != "l16-ep02" {
			continue
		}
		found++
		length := eps[a.ID].Duration
		if length < 60 || length > 90 || len(a.Words) != 5 {
			t.Fatal(a.ID)
		}
		check(a.Video)
		check(a.Poster)
		check(a.Cover)
		roles := map[string]int{}
		var end float64
		for _, w := range a.Words {
			roles[w.Role]++
			if w.Start < end || w.End > length || w.End-w.Start < 8 || w.End-w.Start > 15 || w.Story == w.Test {
				t.Fatal(w)
			}
			end = w.End
			check(w.Story)
			check(w.Test)
			check(w.Audio)
			check(w.Poster)
		}
		if roles["new"] != 3 || roles["review"] != 2 || len(a.Cues) == 0 {
			t.Fatal(a.ID)
		}
		end = 0
		for _, c := range a.Cues {
			var jp string
			for _, tok := range c.Tokens {
				jp += tok.S
			}
			if c.Start < end || c.End <= c.Start || c.End > length || jp != c.JP {
				t.Fatal(c)
			}
			end = c.End
		}
	}
	if found != 2 {
		t.Fatal("missing episode")
	}
}
