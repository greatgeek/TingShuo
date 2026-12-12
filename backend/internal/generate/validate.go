// 句子/译文入库前校验：语言纯度、长度、译文存在且为中文。生成链路与 QA 工具共用。
package generate

import "regexp"

var hiraganaRe = regexp.MustCompile(`[ぁ-ん]`)
var hanRe = regexp.MustCompile(`[一-鿯]`)

// ValidSentence 生成句子落库门槛：非空、长度上限、日文纯净、译文为中文且无假名泄漏。
func ValidSentence(text, translation string) bool {
	if text == "" || translation == "" {
		return false
	}
	if len([]rune(text)) > 120 {
		return false
	}
	if HasSimplifiedChinese(text) {
		return false
	}
	if !hanRe.MatchString(translation) || hiraganaRe.MatchString(translation) {
		return false
	}
	return true
}
