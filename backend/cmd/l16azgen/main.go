package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/podcast"
	"github.com/greatgeek/TingShuo/backend/pkg/envcfg"
)

const scriptDir = "G:/TingShuo/podcast-samples/l16/mix"

type word struct {
	Surface string `json:"surface"`
	Reading string `json:"reading"`
	Meaning string `json:"meaning"`
}

type script struct {
	Title  string `json:"title"`
	Words  []word `json:"words"`
	Blocks []struct {
		Kind  string         `json:"kind"`
		Word  *int           `json:"word"`
		Lines []podcast.Line `json:"lines"`
	} `json:"blocks"`
}

type timedWord struct {
	word
	StartMS int64 `json:"start_ms"`
	EndMS   int64 `json:"end_ms"`
}

type segment struct {
	podcast.Segment
	Kind string `json:"kind"`
	Word int    `json:"word"`
}

type episode struct {
	Number     string      `json:"number"`
	Title      string      `json:"title"`
	DurationMS int64       `json:"duration_ms"`
	Segments   []segment   `json:"segments"`
	Words      []timedWord `json:"words"`
}

type indexEpisode struct {
	Number     string `json:"number"`
	Title      string `json:"title"`
	DurationMS int64  `json:"duration_ms"`
	WordCount  int    `json:"word_count"`
	Src        string `json:"src"`
	Meta       string `json:"meta"`
	Words      []word `json:"words"`
}

func (s script) validate(number string) ([]scriptLine, error) {
	var violations []error
	var lines []scriptLine
	wordBlocks := 0
	for i, block := range s.Blocks {
		wordIndex := -1
		switch block.Kind {
		case "word":
			wordIndex = wordBlocks
			if block.Word == nil || *block.Word != wordIndex || wordIndex >= len(s.Words) {
				violations = append(violations, fmt.Errorf("第 %d 块的 word 下标无效，预期为 %d", i+1, wordIndex))
			}
			if len(block.Lines) == 0 {
				violations = append(violations, fmt.Errorf("第 %d 个单词块没有台词", i+1))
			}
			wordBlocks++
		case "intro", "quiz", "outro":
		default:
			violations = append(violations, fmt.Errorf("第 %d 块的 kind 无效：%q", i+1, block.Kind))
		}

		for j, line := range block.Lines {
			lineNumber := len(lines) + 1
			if strings.TrimSpace(line.Text) == "" {
				violations = append(violations, fmt.Errorf("第 %d 行文本为空", lineNumber))
			}
			if line.Role != podcast.RoleA && line.Role != podcast.RoleB {
				violations = append(violations, fmt.Errorf("第 %d 行的 role 无效：%q", lineNumber, line.Role))
			}
			if strings.ContainsFunc(line.Text, func(r rune) bool { return unicode.Is(unicode.Han, r) }) &&
				!strings.ContainsFunc(line.Text, isKana) {
				fmt.Fprintf(os.Stderr, "ep%s 第 %d 行警告：含汉字且没有假名\n", number, lineNumber)
			}

			trailingBreak := int64(600)
			if j+1 < len(block.Lines) {
				trailingBreak = 450
				if line.Role == block.Lines[j+1].Role {
					trailingBreak = 300
				}
			}
			lines = append(lines, scriptLine{
				segment: segment{
					Segment: podcast.Segment{Role: line.Role, Text: line.Text},
					Kind:    block.Kind, Word: wordIndex,
				},
				trailingBreak: trailingBreak,
			})
		}
	}
	if wordBlocks != len(s.Words) {
		violations = append(violations, fmt.Errorf("word 块数量 %d 与单词数量 %d 不一致", wordBlocks, len(s.Words)))
	}
	if len(lines) == 0 {
		violations = append(violations, errors.New("脚本没有台词"))
	}
	return lines, errors.Join(violations...)
}

type scriptLine struct {
	segment
	trailingBreak int64
}

func synthesize(client *azureClient, number string, data []byte) (episode, []byte, error) {
	var s script
	if err := json.Unmarshal(data, &s); err != nil {
		return episode{}, nil, fmt.Errorf("解析脚本 JSON：%w", err)
	}
	lines, err := s.validate(number)
	if err != nil {
		return episode{}, nil, err
	}

	words := make([]timedWord, len(s.Words))
	for i, w := range s.Words {
		words[i].word = w
	}
	var audio []byte
	var start int64
	segments := make([]segment, 0, len(lines))
	for i, line := range lines {
		mp3, duration, err := client.synthesizeLine(line)
		if err != nil {
			return episode{}, nil, fmt.Errorf("第 %d 行：%w", i+1, err)
		}
		fmt.Printf("  第 %d/%d 行 %d ms\n", i+1, len(lines), duration)
		line.StartMS = start
		line.EndMS = start + duration - line.trailingBreak
		segments = append(segments, line.segment)
		audio = append(audio, mp3...)
		start += duration

		if line.Word >= 0 {
			w := &words[line.Word]
			if i == 0 || lines[i-1].Word != line.Word {
				w.StartMS = line.StartMS
			}
			w.EndMS = line.EndMS
		}
	}
	last := len(lines) - 1
	duration := segments[last].EndMS + lines[last].trailingBreak
	return episode{Number: number, Title: s.Title, DurationMS: duration, Segments: segments, Words: words}, audio, nil
}

func stageFile(path string, data []byte) (string, error) {
	f, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+"-*")
	if err != nil {
		return "", err
	}
	_, writeErr := f.Write(data)
	if err := errors.Join(writeErr, f.Close()); err != nil {
		_ = os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

func writeEpisode(base string, ep episode, audio []byte) error {
	meta, err := json.MarshalIndent(ep, "", "  ")
	if err != nil {
		return err
	}
	mp3Path, metaPath := base+".mp3", base+".json"
	audioTemp, err := stageFile(mp3Path, audio)
	if err != nil {
		return err
	}
	defer os.Remove(audioTemp)
	metaTemp, err := stageFile(metaPath, meta)
	if err != nil {
		return err
	}
	defer os.Remove(metaTemp)

	// Publish metadata last so an interrupted replacement is eligible for retry.
	if err := os.Remove(metaPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.Rename(audioTemp, mp3Path); err != nil {
		return err
	}
	return os.Rename(metaTemp, metaPath)
}

func printStats(ep episode, audioBytes int64, status string) {
	chars := 0
	for _, s := range ep.Segments {
		chars += utf8.RuneCountInString(s.Text)
	}
	fmt.Printf("ep%s %s，%d 行 / %d 字 / %d ms / MP3 %d 字节\n",
		ep.Number, status, len(ep.Segments), chars, ep.DurationMS, audioBytes)
}

func readEpisode(base string) (episode, int64, error) {
	info, err := os.Stat(base + ".mp3")
	if err != nil {
		return episode{}, 0, err
	}
	if !info.Mode().IsRegular() {
		return episode{}, 0, fmt.Errorf("%s.mp3 不是普通文件", base)
	}
	meta, err := os.ReadFile(base + ".json")
	if err != nil {
		return episode{}, 0, err
	}
	var ep episode
	if err := json.Unmarshal(meta, &ep); err != nil {
		return episode{}, 0, fmt.Errorf("解析 %s.json：%w", base, err)
	}
	return ep, info.Size(), nil
}

func writeIndex(dir string) error {
	index := struct {
		Episodes []indexEpisode `json:"episodes"`
	}{Episodes: make([]indexEpisode, 0, 6)}
	for i := 1; i <= 6; i++ {
		number := fmt.Sprintf("%02d", i)
		name := "ep" + number
		ep, _, err := readEpisode(filepath.Join(dir, name))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		words := make([]word, len(ep.Words))
		for j, w := range ep.Words {
			words[j] = w.word
		}
		index.Episodes = append(index.Episodes, indexEpisode{
			Number: number, Title: ep.Title, DurationMS: ep.DurationMS, WordCount: len(words),
			Src: name + ".mp3", Meta: name + ".json", Words: words,
		})
	}
	data, err := json.MarshalIndent(index, "", "  ")
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "index.json")
	temp, err := stageFile(path, data)
	if err != nil {
		return err
	}
	defer os.Remove(temp)
	return os.Rename(temp, path)
}

func run(only string, force bool) error {
	if only != "" && (len(only) != 2 || only[0] < '0' || only[0] > '9' ||
		only[1] < '0' || only[1] > '9' || only == "00") {
		return errors.New("-only 必须是 01 到 99")
	}

	dir := filepath.Join("..", "web", "l16-pod")
	envDir := "."
	if _, err := os.Stat(filepath.Join("backend", "go.mod")); err == nil {
		dir = filepath.Join("web", "l16-pod")
		envDir = "backend"
	}
	if err := envcfg.Load(filepath.Join(envDir, ".env.dev"), filepath.Join(envDir, ".env")); err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	numbers := []string{"01", "02", "03", "04", "05", "06"}
	if only != "" {
		numbers = []string{only}
	}
	var client *azureClient
	var generated, skipped, missing, failed int
	for _, number := range numbers {
		name := "ep" + number
		data, err := os.ReadFile(filepath.Join(scriptDir, name+".script.json"))
		if errors.Is(err, os.ErrNotExist) {
			missing++
			continue
		}
		base := filepath.Join(dir, name)
		if err == nil && !force {
			ep, size, readErr := readEpisode(base)
			if readErr == nil {
				printStats(ep, size, "已存在")
				skipped++
				continue
			}
			if !errors.Is(readErr, os.ErrNotExist) {
				err = readErr
			}
		}
		if err == nil && client == nil {
			client, err = newAzureClient()
		}
		if err == nil {
			var ep episode
			var audio []byte
			ep, audio, err = synthesize(client, number, data)
			if err == nil {
				err = writeEpisode(base, ep, audio)
			}
			if err == nil {
				printStats(ep, int64(len(audio)), "已生成")
				generated++
				continue
			}
		}
		fmt.Fprintf(os.Stderr, "%s 失败：%v\n", name, err)
		failed++
	}

	indexErr := writeIndex(dir)
	fmt.Printf("汇总：生成 %d 集，跳过 %d 集，缺少脚本 %d 集，失败 %d 集\n", generated, skipped, missing, failed)
	if indexErr != nil {
		return fmt.Errorf("写入 index.json：%w", indexErr)
	}
	if failed > 0 {
		return fmt.Errorf("%d 集处理失败", failed)
	}
	return nil
}

func main() {
	only := flag.String("only", "", "只处理指定集号（01 到 99）")
	force := flag.Bool("force", false, "重新合成已有输出的集")
	flag.Parse()
	if err := run(*only, *force); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
