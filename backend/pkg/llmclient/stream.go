package llmclient

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strings"
)

// ReadStream 读取兼容 chat/completions 的单行 data 帧。finish_reason=stop 或 [DONE] 都视为正常结束。
func ReadStream(r io.Reader, consume func(text, reasoning string) error) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "event: error" {
			return fmt.Errorf("上游返回错误事件")
		}
		raw, ok := strings.CutPrefix(line, "data:")
		if !ok {
			continue
		}
		data := strings.TrimSpace(raw)
		if data == "[DONE]" {
			return nil
		}
		var frame struct {
			Error   any `json:"error"`
			Choices []struct {
				Finish string `json:"finish_reason"`
				Delta  struct {
					Content   string `json:"content"`
					Reasoning string `json:"reasoning_content"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &frame); err != nil || frame.Error != nil {
			return fmt.Errorf("上游返回错误或无效数据")
		}
		if len(frame.Choices) == 0 {
			continue
		}
		c := frame.Choices[0]
		if c.Finish != "" && c.Finish != "stop" {
			return fmt.Errorf("上游未正常完成 (%s)", c.Finish)
		}
		if err := consume(c.Delta.Content, c.Delta.Reasoning); err != nil {
			return err
		}
		if c.Finish == "stop" {
			return nil
		}
	}
	if err := sc.Err(); err != nil {
		return err
	}
	return io.ErrUnexpectedEOF
}
