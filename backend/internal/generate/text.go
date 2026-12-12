package generate

import "github.com/greatgeek/TingShuo/backend/internal/jatext"

// 保留生成流程及现有工具使用的入口。独立的文本处理直接使用 jatext。
func BuildRubyTokens(text string) [][]any { return jatext.BuildRubyTokens(text) }
func Reading(text string) string          { return jatext.Reading(text) }
func KanaCrossCheck(ruby [][]any, llmKana string) float64 {
	return jatext.KanaCrossCheck(ruby, llmKana)
}
func CorrectReading(surface, stored string) string { return jatext.CorrectReading(surface, stored) }
func IsJapaneseWord(surface string) bool           { return jatext.IsJapaneseWord(surface) }
func HasSimplifiedChinese(s string) bool           { return jatext.HasSimplifiedChinese(s) }
