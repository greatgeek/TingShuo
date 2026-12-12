package generate

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/greatgeek/TingShuo/backend/pkg/llmclient"
	"github.com/jackc/pgx/v5"
)

type wordRef struct {
	ID      string `json:"word_id"`
	Surface string `json:"surface"`
	Reading string `json:"reading"`
	Key     bool   `json:"is_key"`
}

func loadWords(ctx context.Context, tx pgx.Tx, id string) ([]wordRef, error) {
	rows, err := tx.Query(ctx, `SELECT w.id,w.surface,coalesce(w.reading,''),lw.is_key FROM lesson_word lw JOIN word w ON w.id=lw.word_id WHERE lw.lesson_id=$1 ORDER BY w.created_at,w.id`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[wordRef])
}

// 旧版客户端的提示按词面索引。明确覆盖其示例，短语 speaker 仍展示词面。
func bindPrompt(messages []map[string]string, refs []wordRef, mode string) error {
	if len(refs) == 0 || len(messages) == 0 {
		return fmt.Errorf("课程词表或生成消息为空")
	}
	last := messages[len(messages)-1]
	content := last["content"]
	if (mode == "phrases" || strings.Contains(content, `"type":"phrases"`) || strings.Contains(content, "每个词生成**恰好一个搭配短语")) && len(refs) > MaxPhrases {
		return fmt.Errorf("短语包最多 %d 词，请拆分词单后生成", MaxPhrases)
	}
	if strings.TrimSpace(content) == "" {
		return fmt.Errorf("生成消息为空")
	}
	content = strings.NewReplacer("key 是词的 surface", "key 是词的 word_id", "word_id 用词的 surface", "word_id 用下表的 word_id").Replace(content)
	// 旧提示的示例也要改成真实键，避免模型照抄词面。
	content = strings.NewReplacer(`"word_occurrence":{"精算":`, `"word_occurrence":{"`+refs[0].ID+`":`, `"word_id":"精算"`, `"word_id":"`+refs[0].ID+`"`).Replace(content)
	table, _ := json.Marshal(refs)
	last["content"] = content + "\n最终词表（按词面和读音匹配）：" + string(table) + "\n覆盖示例中的词面键。word_occurrence 每个键和 substitution_items 的 word_id 必须原样复制上表 word_id。同形不同读音分别列出，不能合并。"
	return nil
}

// 历史包允许无歧义的词面。两种键指向同一个词时拒绝覆盖。
func normalizeWords(out *GenerationOutput, refs []wordRef) error {
	byID, bySurface := map[string]bool{}, map[string]string{}
	for _, v := range refs {
		byID[v.ID] = true
		if _, ok := bySurface[v.Surface]; ok {
			bySurface[v.Surface] = ""
		} else {
			bySurface[v.Surface] = v.ID
		}
	}
	resolve := func(k string) string {
		if byID[k] {
			return k
		}
		return bySurface[k]
	}
	occ := make(map[string]WordOcc, len(out.WordOccurrence))
	for k, v := range out.WordOccurrence {
		id := resolve(k)
		if _, dup := occ[id]; id == "" || dup {
			return fmt.Errorf("未知、重复或有歧义的词 %q，请使用词 ID", k)
		}
		occ[id] = v
	}
	out.WordOccurrence = occ
	for i, v := range out.Substitutions {
		id := resolve(v.WordID)
		if id == "" {
			return fmt.Errorf("造句词 %q 需要有效的本课词 ID", v.WordID)
		}
		out.Substitutions[i].WordID = id
	}
	return nil
}

// 持久化前按任务启动时的词单规范化。旧短语包允许依据唯一的 speaker 补回漏项。
func canonicalOutput(text string, refs []wordRef) (string, error) {
	var out GenerationOutput
	if err := json.Unmarshal([]byte(llmclient.ExtractJSON(text)), &out); err != nil {
		return text, fmt.Errorf("生成结果解析失败: %w", err)
	}
	if err := normalizeWords(&out, refs); err != nil {
		return text, err
	}
	counts := map[string]int{}
	speakers := map[string][]string{}
	for _, ref := range refs {
		counts[ref.Surface]++
	}
	for _, m := range out.Materials {
		if m.Type != "phrases" {
			continue
		}
		for _, s := range m.Sentences {
			if s.Speaker != nil {
				speakers[*s.Speaker] = append(speakers[*s.Speaker], s.ID)
			}
		}
	}
	for _, ref := range refs {
		occ := out.WordOccurrence[ref.ID]
		if occ.Skipped || len(occ.Sentences) > 0 {
			continue
		}
		ids := speakers[ref.Surface]
		if counts[ref.Surface] != 1 || len(ids) != 1 {
			return text, fmt.Errorf("生成结果缺少词 ID %s 的复现记录", ref.ID)
		}
		out.WordOccurrence[ref.ID] = WordOcc{Sentences: ids}
	}
	data, err := json.Marshal(out)
	if err != nil {
		return text, err
	}
	return string(data), nil
}
