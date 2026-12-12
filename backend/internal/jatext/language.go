// Package jatext 提供日语分词、读音和文本识别，不依赖课程生成流程。
package jatext

import "regexp"

// simplifiedRe 简体中文特征：仅简体字形与中文标点。日文文本不应出现。
// 注意排除日文正当用字：写（写真）、被（被害）等不得入表。
var simplifiedRe = regexp.MustCompile(`[时给请帮们吗呢把很还从对为务备门变适业让连买卖关开东车马鱼鸟龙风飞见觉现，；“”‘’]`)

func HasSimplifiedChinese(s string) bool { return simplifiedRe.MatchString(s) }
