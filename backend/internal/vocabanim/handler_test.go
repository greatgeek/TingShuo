package vocabanim

import (
	"encoding/json"
	"fmt"
	"math"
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

// 对仓库随附的第16课全部 23 集再做一次跨文件检查，避免更新清单后播放器指向不存在的片段。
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
		Version  int
		Episodes []struct {
			Lesson                   int `json:"lesson_no"`
			Number                   int `json:"episode_no"`
			ID, Video, Poster, Cover string
			Words                    []struct {
				Key, Surface, Reading, Role, Poster, Audio string
				Source                                     string  `json:"source_lesson"`
				Story                                      string  `json:"story_clip"`
				Test                                       string  `json:"test_clip"`
				Start                                      float64 `json:"clip_start"`
				End                                        float64 `json:"clip_end"`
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
	if m.Version != 1 || len(m.Episodes) != 23 || len(eps) != 23 {
		t.Fatalf("unexpected lesson 16 bundle: version %d, %d episodes", m.Version, len(m.Episodes))
	}
	expected := map[string]string{
		"サークル": "サークル", "ウェブサイト": "ウェブサイト", "申し込み": "もうしこみ", "当選": "とうせん", "花見": "はなみ", "仲間": "なかま",
		"たち": "たち", "講演会": "こうえんかい", "参加": "さんか", "届く": "とどく", "始まる": "はじまる", "出発": "しゅっぱつ",
		"ところで": "ところで", "家": "うち", "何冊": "なんさつ", "サイン": "サイン", "歩く": "あるく", "相談": "そうだん",
		"散歩": "さんぽ", "音楽": "おんがく", "考える": "かんがえる",
		"パワーポイント": "パワーポイント", "議論": "ぎろん", "続く": "つづく",
		"日系企業": "にっけいきぎょう", "企業": "きぎょう", "社": "しゃ",
		"訪問": "ほうもん", "何度": "なんど", "大事": "だいじ",
		"タバコ": "タバコ", "止める": "やめる", "体": "からだ",
		"悪い": "わるい", "海外": "かいがい", "タオル": "タオル",
		"期末": "きまつ", "お腹": "おなか", "痛い": "いたい",
		"限": "げん", "結果": "けっか", "勝つ": "かつ",
		"スーパー": "スーパー", "林檎": "りんご", "アイス": "アイス",
		"ジュース": "ジュース", "顔色": "かおいろ", "財布": "さいふ",
		"頭": "あたま", "薬": "くすり", "病院": "びょういん",
		"患者": "かんじゃ", "残業": "ざんぎょう", "やっぱり": "やっぱり",
		"博物館": "はくぶつかん", "上野公園": "うえのこうえん", "体育館": "たいいくかん",
		"コンサート": "コンサート", "ドレス": "ドレス", "グッズ": "グッズ",
		"新幹線": "しんかんせん", "3時": "さんじ", "1時半": "いちじはん",
		"3限": "さんげん", "サマーセール": "サマーセール", "スパイダーマン(Spider-Man)": "スパイダーマン",
		"届ける": "とどける", "〜よね": "よね",
	}
	if len(expected) != 68 {
		t.Fatalf("expected 68 new words, got %d", len(expected))
	}
	keys := map[string]bool{}
	for i, a := range m.Episodes {
		if a.Lesson != 16 || a.Number != i+1 || a.ID != fmt.Sprintf("l16-ep%02d", i+1) {
			t.Fatalf("episode %d out of order: %s", i+1, a.ID)
		}
		length := eps[a.ID].Duration
		if length != 66.4 || len(a.Words) != 5 {
			t.Fatal(a.ID)
		}
		check(a.Video)
		check(a.Poster)
		check(a.Cover)
		roles := map[string]int{}
		var end float64
		seen := map[string]bool{}
		for j, w := range a.Words {
			if w.Surface == "" || seen[w.Surface] || keys[w.Key] || !strings.HasPrefix(w.Key, a.ID+"-") {
				t.Fatalf("%s: duplicate or invalid word %s (%s)", a.ID, w.Surface, w.Key)
			}
			seen[w.Surface], keys[w.Key] = true, true
			if w.Role == "new" {
				if reading, ok := expected[w.Surface]; !ok || reading != w.Reading || w.Source != "第16课" {
					t.Fatalf("%s: duplicate or invalid new word %s (%s)", a.ID, w.Surface, w.Reading)
				}
				delete(expected, w.Surface)
			}

			roles[w.Role]++
			if w.Start < end || w.End > length || math.Abs(w.Start-(3.2+12*float64(j))) > 1e-6 || math.Abs(w.End-w.Start-12) > 1e-6 || w.Story == w.Test {
				t.Fatal(w)
			}
			end = w.End
			check(w.Story)
			check(w.Test)
			check(w.Audio)
			check(w.Poster)
		}
		wantNew := 3
		if a.Number == 23 {
			wantNew = 2
		}
		if roles["new"] != wantNew || roles["review"] != 5-wantNew || len(a.Cues) != 20 {
			t.Fatal(a.ID)
		}
		end = 0
		for j, c := range a.Cues {
			w := a.Words[j/4]
			if c.Start < w.Start || c.End > w.End || c.JP == "" || ((j%4 == 1 || j%4 == 2) && c.JP != w.Surface) || (j%4 == 3 && c.JP != a.Cues[j-3].JP) {
				t.Fatalf("%s: unexpected cue %d: %s", a.ID, j, c.JP)
			}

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
	if len(keys) != 115 {
		t.Fatalf("expected 115 unique word keys, got %d", len(keys))
	}
	if len(expected) != 0 {
		t.Fatalf("missing new words: %v", expected)
	}
}
