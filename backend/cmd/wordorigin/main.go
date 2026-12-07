// 回填片假名外来语的语源：优先 JMdict languageSource，其次允许的中文名词英文释义。
// 只处理生词本与影视本里出现过的片假名词；结果写入 word_origin，可重复跑。
// 用法：在 backend/ 目录下 go run ./cmd/wordorigin
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/greatgeek/TingShuo/backend/pkg/envcfg"
	"github.com/jackc/pgx/v5/pgxpool"
)

var katakanaRe = regexp.MustCompile(`^[ァ-ヺー・]+$`)

type gloss struct {
	Lang string `json:"lang"`
	Text string `json:"text"`
}

type langSource struct {
	Lang  string `json:"lang"`
	Text  string `json:"text"`
	Wasei bool   `json:"wasei"`
}

type sense struct {
	Gloss          []gloss      `json:"gloss"`
	LanguageSource []langSource `json:"languageSource"`
	Misc           []string     `json:"misc"`
	Pos            []string     `json:"partOfSpeech"`
}

type target struct {
	Surface string
	Reading string
}

type origin struct {
	Lang       string
	LangLabel  string
	Text       string
	Kind       string
	Source     string
	Confidence float64
	Note       string
	Rank       int
}

// JMdict 缺语源、但属于常见外来语的补充项；人工确认，优先于词典兜底。
var manualOrigins = map[string]origin{
	"アサーティブ": {Lang: "eng", LangLabel: "英语", Text: "assertive", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"オッケー":   {Lang: "eng", LangLabel: "英语", Text: "OK", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"カレー":    {Lang: "eng", LangLabel: "英语", Text: "curry", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"サヴァン":   {Lang: "fre", LangLabel: "法语", Text: "savant", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"サマーセール": {Lang: "eng", LangLabel: "英语", Text: "summer sale", Kind: "wasei", Source: "manual", Confidence: 1, Note: "和製英語", Rank: 0},
	"ゼロ":     {Lang: "eng", LangLabel: "英语", Text: "zero", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"ペットボトル": {Lang: "eng", LangLabel: "英语", Text: "PET bottle", Kind: "wasei", Source: "manual", Confidence: 1, Note: "和製英語", Rank: 0},
	"ページ":    {Lang: "eng", LangLabel: "英语", Text: "page", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"ライブツアー": {Lang: "eng", LangLabel: "英语", Text: "live tour", Kind: "wasei", Source: "manual", Confidence: 1, Note: "和製英語", Rank: 0},
	"レモン":    {Lang: "eng", LangLabel: "英语", Text: "lemon", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
	"ワン":     {Lang: "eng", LangLabel: "英语", Text: "one", Kind: "loan", Source: "manual", Confidence: 1, Rank: 0},
}

var langLabels = map[string]string{
	"eng": "英语", "ger": "德语", "deu": "德语", "fre": "法语", "fra": "法语",
	"ita": "意大利语", "spa": "西班牙语", "por": "葡萄牙语", "dut": "荷兰语", "nld": "荷兰语",
	"rus": "俄语", "lat": "拉丁语", "gre": "希腊语", "ell": "希腊语", "ara": "阿拉伯语",
	"kor": "韩语", "chi": "汉语", "san": "梵语", "hin": "印地语", "tha": "泰语",
}

func langLabel(code string) string {
	if v, ok := langLabels[code]; ok {
		return v
	}
	if code == "" {
		return ""
	}
	return strings.ToUpper(code)
}

func has(list []string, vals ...string) bool {
	for _, v := range list {
		for _, want := range vals {
			if v == want {
				return true
			}
		}
	}
	return false
}

func allowedGlossPos(pos []string) bool {
	if len(pos) == 0 {
		return false
	}
	for _, p := range pos {
		if p == "adv" || p == "aux" {
			return false
		}
	}
	for _, p := range pos {
		if p == "n" || p == "ns" || p == "n-suf" || p == "n-pref" || p == "adj-na" {
			return true
		}
	}
	return false
}

func badMisc(misc []string) bool {
	return has(misc, "col", "slang", "on-mim", "chn", "arch", "obs", "derog", "net-sl", "vulg",
		"person name", "given name", "surname", "place name", "organization name")
}

var (
	parenRe = regexp.MustCompile(`\([^)]*\)`)
	glossRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9 '&.\-]*$`)
)

func cleanGloss(s string) string {
	s = parenRe.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

func pickOrigin(senses []sense, hasKanji bool) (origin, bool, bool) {
	// 返回：选中语源, 是否命中, 是否只有人名/地名等专名
	nameOnly := len(senses) > 0
	var best origin
	found := false
	for _, s := range senses {
		isName := has(s.Misc, "person name", "given name", "surname", "place name", "organization name") || has(s.Pos, "name")
		if !isName {
			nameOnly = false
		}
		if isName {
			continue
		}
		for _, ls := range s.LanguageSource {
			txt := strings.TrimSpace(ls.Text)
			if txt == "" {
				continue
			}
			o := origin{
				Lang: ls.Lang, LangLabel: langLabel(ls.Lang), Text: txt,
				Kind: "loan", Source: "jmdict", Confidence: 1, Rank: 1,
			}
			if ls.Wasei {
				o.Kind = "wasei"
				o.Note = "和製英語"
				o.Rank = 3
			}
			if has(s.Misc, "abbr") {
				if o.Kind == "loan" {
					o.Kind = "abbr"
				}
				o.Note = strings.TrimSpace(o.Note + " 缩写")
			}
			if !found || o.Rank < best.Rank {
				best, found = o, true
			}
		}
		if badMisc(s.Misc) || !allowedGlossPos(s.Pos) {
			continue
		}
		if hasKanji && len(s.LanguageSource) == 0 {
			continue
		}
		glang, glabel := "eng", "英语"
		gkind, gnote, gconf := "loan", "词典英文释义", 0.6
		if len(s.LanguageSource) > 0 {
			ls := s.LanguageSource[0]
			if ls.Lang != "" {
				glang, glabel = ls.Lang, langLabel(ls.Lang)
			}
			gnote, gconf = "原词按词典释义", 0.7
			if ls.Wasei {
				gkind, gnote = "wasei", "和製英語"
			}
		}
		for _, g := range s.Gloss {
			txt := cleanGloss(g.Text)
			if txt == "" || len([]rune(txt)) > 40 || !glossRe.MatchString(txt) {
				continue
			}
			o := origin{
				Lang: glang, LangLabel: glabel, Text: txt,
				Kind: gkind, Source: "jmdict-gloss", Confidence: gconf, Rank: 4,
				Note: gnote,
			}
			if has(s.Misc, "abbr") {
				if o.Kind == "loan" {
					o.Kind = "abbr"
				}
			}
			if !found || o.Rank < best.Rank {
				best, found = o, true
			}
			break
		}
	}
	return best, found, nameOnly
}

func main() {
	_ = envcfg.Load(".env.dev", ".env")
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL 未设置")
		os.Exit(1)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connect:", err)
		os.Exit(1)
	}
	defer pool.Close()

	rows, err := pool.Query(ctx, `
		SELECT DISTINCT surface, COALESCE(reading, '') FROM word
		UNION
		SELECT DISTINCT word, COALESCE(reading, '') FROM video_word`)
	if err != nil {
		fmt.Fprintln(os.Stderr, "targets:", err)
		os.Exit(1)
	}
	var targets []target
	for rows.Next() {
		var t target
		if err := rows.Scan(&t.Surface, &t.Reading); err != nil {
			fmt.Fprintln(os.Stderr, "scan target:", err)
			os.Exit(1)
		}
		if katakanaRe.MatchString(t.Surface) {
			targets = append(targets, t)
		}
	}
	rows.Close()
	sort.Slice(targets, func(i, j int) bool {
		if targets[i].Surface == targets[j].Surface {
			return targets[i].Reading < targets[j].Reading
		}
		return targets[i].Surface < targets[j].Surface
	})

	stats := map[string]int{}
	var missing []string
	var names []string
	saved := 0
	save := func(t target, o origin) error {
		key := t.Surface + "\x1f" + t.Reading
		_, err := pool.Exec(ctx, `
			INSERT INTO word_origin (word_key, surface, reading, lang, lang_label, origin, kind, source, confidence, note, updated_at)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
			ON CONFLICT (word_key) DO UPDATE SET
			  lang=EXCLUDED.lang, lang_label=EXCLUDED.lang_label, origin=EXCLUDED.origin,
			  kind=EXCLUDED.kind, source=EXCLUDED.source, confidence=EXCLUDED.confidence,
			  note=EXCLUDED.note, updated_at=now()`,
			key, t.Surface, t.Reading, o.Lang, o.LangLabel, o.Text, o.Kind, o.Source, o.Confidence, strings.TrimSpace(o.Note))
		return err
	}
	for _, t := range targets {
		if o, ok := manualOrigins[t.Surface]; ok {
			if err := save(t, o); err != nil {
				fmt.Fprintln(os.Stderr, "upsert", t.Surface, err)
				os.Exit(1)
			}
			saved++
			stats["kind:"+o.Kind]++
			stats["lang:"+o.Lang]++
			stats["source:"+o.Source]++
			continue
		}
		var raw []byte
		var hasKanji bool
		err := pool.QueryRow(ctx, `
			SELECT de.senses,
			       EXISTS (SELECT 1 FROM dict_form k WHERE k.entry_id = de.id AND k.kind = 'k')
			FROM dict_form df JOIN dict_entry de ON de.id = df.entry_id
			WHERE df.form = $1
			ORDER BY df.common DESC, de.common DESC
			LIMIT 1`, t.Surface).Scan(&raw, &hasKanji)
		if err != nil {
			missing = append(missing, t.Surface)
			stats["missing"]++
			continue
		}
		var senses []sense
		if json.Unmarshal(raw, &senses) != nil {
			missing = append(missing, t.Surface)
			stats["missing"]++
			continue
		}
		o, ok, nameOnly := pickOrigin(senses, hasKanji)
		if nameOnly {
			names = append(names, t.Surface)
			stats["name"]++
			continue
		}
		if !ok || o.Text == "" {
			missing = append(missing, t.Surface)
			stats["missing"]++
			continue
		}
		if err := save(t, o); err != nil {
			fmt.Fprintln(os.Stderr, "upsert", t.Surface, err)
			os.Exit(1)
		}
		saved++
		stats["kind:"+o.Kind]++
		stats["lang:"+o.Lang]++
		stats["source:"+o.Source]++
	}

	fmt.Printf("targets=%d saved=%d missing=%d names=%d\n", len(targets), saved, len(missing), len(names))
	keys := make([]string, 0, len(stats))
	for k := range stats {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		fmt.Printf("  %s=%d\n", k, stats[k])
	}
	if len(missing) > 0 {
		sample := missing
		if len(sample) > 80 {
			sample = sample[:80]
		}
		fmt.Println("missing sample:", strings.Join(sample, "、"))
	}
	report := map[string]any{"targets": targets, "missing": missing, "names": names, "stats": stats}
	b, _ := json.MarshalIndent(report, "", "  ")
	_ = os.WriteFile("E:/tmp/word-origin-report.json", b, 0644)
}
