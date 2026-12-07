// 一次性工具：给词卡短语生成振り仮名 token（与课程句子同一套读音规则）。
// 用法：go run ./cmd/phraseruby <in.json> <out.json>
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"

	"github.com/greatgeek/TingShuo/backend/internal/generate"
)

func main() {
	if len(os.Args) < 3 {
		fmt.Fprintln(os.Stderr, "usage: phraseruby <in.json> <out.json>")
		os.Exit(1)
	}
	b, err := os.ReadFile(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, "read:", err)
		os.Exit(1)
	}
	var doc map[string][]struct {
		Jp string `json:"jp"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		fmt.Fprintln(os.Stderr, "parse:", err)
		os.Exit(1)
	}
	uniq := map[string]bool{}
	for _, list := range doc {
		for _, p := range list {
			if p.Jp != "" {
				uniq[p.Jp] = true
			}
		}
	}
	keys := make([]string, 0, len(uniq))
	for k := range uniq {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	out := make(map[string][][]any, len(keys))
	for _, k := range keys {
		out[k] = generate.BuildRubyTokens(k)
	}
	ob, err := json.Marshal(out)
	if err != nil {
		fmt.Fprintln(os.Stderr, "marshal:", err)
		os.Exit(1)
	}
	if err := os.WriteFile(os.Args[2], ob, 0644); err != nil {
		fmt.Fprintln(os.Stderr, "write:", err)
		os.Exit(1)
	}
	fmt.Printf("phrases=%d\n", len(out))
}
