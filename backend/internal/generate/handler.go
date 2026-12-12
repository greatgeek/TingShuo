// 材料上传：POST /lessons/{id}/materials（BYOK §3：客户端生成 → 服务端校验+增强+落库）。
package generate

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct{ pool *pgxpool.Pool }

func NewHandler(pool *pgxpool.Pool) *Handler { return &Handler{pool: pool} }

// dedupMaterials 材料内按句子文本去重（LLM 偶发输出内容重复的句子）：
// 保留首个，重复句丢弃，word_occurrence 中对重复句的引用重定向到保留句
// （否则该词的用法索引会出现同文重复条目）。
func dedupMaterials(out *GenerationOutput) {
	for mi := range out.Materials {
		m := &out.Materials[mi]
		keep := map[[2]string]string{} // 文本及短语读音 → 保留句的临时 ID
		drop := map[string]string{}    // 重复句临时 ID → 保留句临时 ID
		kept := make([]SentenceGen, 0, len(m.Sentences))
		for _, s := range m.Sentences {
			if first, dup := keep[s.dedupKey(m.Type)]; dup {
				drop[s.ID] = first
				continue
			}
			keep[s.dedupKey(m.Type)] = s.ID
			kept = append(kept, s)
		}
		if len(drop) == 0 {
			continue
		}
		m.Sentences = kept
		for wid, occ := range out.WordOccurrence {
			ns := make([]string, 0, len(occ.Sentences))
			seen := map[string]bool{}
			for _, sid := range occ.Sentences {
				if to, dup := drop[sid]; dup {
					sid = to
				}
				if !seen[sid] {
					ns = append(ns, sid)
					seen[sid] = true
				}
			}
			occ.Sentences = ns
			out.WordOccurrence[wid] = occ
		}
	}
}

// Upload 校验、增强（振り仮名）、落库材料包，返回 临时ID→真实ID 映射与校验 warnings。
// body 顶层 mode 字段：空 = 完整材料包（draft 课一次性上传）；"phrases" = 生词短语包
// （ready 课后按需追加，FR-2.15 搭配卡；校验放宽、不覆盖词复现统计、不改课程状态）。
func (h *Handler) Upload(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	lessonID := chi.URLParam(r, "id")

	var req struct {
		Mode             string `json:"mode"`
		GenerationOutput `json:",inline"`
	}
	if e := httpx.DecodeLoose(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	out := req.GenerationOutput

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(r.Context())
	ctx := r.Context()

	// 先锁课程，再用独立语句读取最新材料和词单。
	var lockedID string
	err = tx.QueryRow(ctx, `
		SELECT id FROM daily_lesson WHERE id = $1 AND user_id = $2 AND archived_at IS NULL FOR UPDATE`,
		lessonID, userID).Scan(&lockedID)
	if err != nil && err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.NotFound("课程不存在或不属于当前用户"))
		return
	}
	// 模式互斥按「材料存在性」判断（不依赖课程状态）：
	// 句子模式与短语模式可任意先后补全，各自只允许一份
	if req.Mode == "phrases" {
		var cnt int
		if err = tx.QueryRow(ctx, `
			SELECT count(*) FROM material WHERE lesson_id = $1 AND type = 'phrases'`,
			lessonID).Scan(&cnt); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		if cnt > 0 {
			httpx.Err(w, httpx.Conflict("PHRASES_EXISTS", "生词短语已生成"))
			return
		}
	} else {
		var cnt int
		if err = tx.QueryRow(ctx, `
			SELECT count(*) FROM material WHERE lesson_id = $1 AND type IN ('dialogue', 'passage')`,
			lessonID).Scan(&cnt); err != nil {
			httpx.Err(w, httpx.Internal(err.Error()))
			return
		}
		if cnt > 0 {
			httpx.Err(w, httpx.Conflict("MATERIALS_EXISTS", "对话/短文材料已生成"))
			return
		}
	}

	refs, err := loadWords(ctx, tx, lessonID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	words := map[string]bool{}
	for _, v := range refs {
		words[v.ID] = v.Key
	}
	if err := normalizeWords(&out, refs); err != nil {
		httpx.Err(w, httpx.BadRequest("WORD_ID_INVALID", err.Error()))
		return
	}
	for _, m := range out.Materials {
		if (req.Mode == "phrases") != (m.Type == "phrases") {
			httpx.Err(w, httpx.BadRequest("MODE_INVALID", "材料类型与上传模式不符"))
			return
		}
		for _, sent := range m.Sentences {
			if !ValidSentence(sent.Text, sent.Translation) {
				httpx.Err(w, httpx.BadRequest("SENTENCE_INVALID", "句子或译文未通过校验 "+sent.ID))
				return
			}
		}
	}
	// 材料内句子文本去重：LLM 偶发输出内容重复的句子（不同临时 ID、相同文本），
	// 保留首个，后续重复句的 word_occurrence 引用重定向到保留句
	dedupMaterials(&out)

	if problems := out.Validate(words, req.Mode != "phrases"); len(problems) > 0 {
		httpx.WriteJSON(w, http.StatusBadRequest, map[string]any{
			"error": map[string]string{
				"code": "MATERIALS_INVALID", "message": "材料校验未通过（schema 见 §5.3）"},
			"problems": problems,
		})
		return
	}

	matIDMap := map[string]string{}  // mid → 真实 material id
	sentIDMap := map[string]string{} // sid → 真实 sentence id
	var warnings []string

	for _, m := range out.Materials {
		realMatID := ulid.MustNew()
		matIDMap[m.ID] = realMatID
		if _, err = tx.Exec(ctx, `
			INSERT INTO material (id, lesson_id, type, scene, role_a, role_b, title, sort_order)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			realMatID, lessonID, m.Type, m.Scene, m.RoleA, m.RoleB, m.Title, m.SortOrder); err != nil {
			httpx.Err(w, httpx.Internal("材料落库失败: "+err.Error()))
			return
		}
		for _, s := range m.Sentences {
			ruby := BuildRubyTokens(s.Text)
			if ratio := KanaCrossCheck(ruby, s.Kana); ratio < 0.5 && s.Kana != "" {
				warnings = append(warnings, "kana_mismatch:"+s.ID)
			}
			rubyJSON, _ := json.Marshal(ruby)
			realSentID := ulid.MustNew()
			sentIDMap[s.ID] = realSentID
			if _, err = tx.Exec(ctx, `
				INSERT INTO sentence (id, material_id, lesson_id, sort_order, speaker, text, kana, ruby_tokens, translation, para_no)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
				realSentID, realMatID, lessonID, s.SortOrder, s.Speaker, s.Text, s.Kana, rubyJSON, s.Translation, s.ParaNo); err != nil {
				httpx.Err(w, httpx.Internal("句子落库失败: "+err.Error()))
				return
			}
		}
	}

	for i, qa := range out.QAItems {
		if _, err = tx.Exec(ctx, `
			INSERT INTO qa_item (id, lesson_id, type, prompt, prompt_translation, answer, sort_order)
			VALUES ($1, $2, 'qa', $3, $4, $5, $6)`,
			ulid.MustNew(), lessonID, qa.Prompt, qa.PromptZh, qa.Answer, i+1); err != nil {
			httpx.Err(w, httpx.Internal("问答落库失败: "+err.Error()))
			return
		}
	}
	for i, sub := range out.Substitutions {
		if _, err = tx.Exec(ctx, `
			INSERT INTO qa_item (id, lesson_id, type, prompt, prompt_translation, answer, sort_order)
			VALUES ($1, $2, 'substitution', $3, $4, $5, $6)`,
			ulid.MustNew(), lessonID, sub.WordID, sub.PromptZh, sub.Answer, i+1); err != nil {
			httpx.Err(w, httpx.Internal("造句任务落库失败: "+err.Error()))
			return
		}
	}

	// 词复现统计仅完整包更新（短语包不覆盖统计）；课程状态两种模式都置 ready
	if req.Mode != "phrases" {
		for wid, occ := range out.WordOccurrence {
			skipReason := occ.SkipReason
			if _, err = tx.Exec(ctx, `
				UPDATE lesson_word SET
					occurrence_count = $3, skipped = $4, skip_reason = $5
				WHERE lesson_id = $1 AND word_id = $2`,
				lessonID, wid, len(occ.Sentences), occ.Skipped, skipReason); err != nil {
				httpx.Err(w, httpx.Internal("词复现统计更新失败: "+err.Error()))
				return
			}
		}
	}

	// 词↔句子关联展开（word_sentence）：生词可索引到其短语与出现的句子（两种模式通用）。
	// word_occurrence 的值是句子临时 ID，经 sentIDMap 换真实句子 ID；幂等冲突忽略
	// （同一课重复上传被前置 409 拦截，此处 DO NOTHING 仅为防御）。
	for wid, occ := range out.WordOccurrence {
		if occ.Skipped {
			continue
		}
		for _, tmpSid := range occ.Sentences {
			realSid, ok := sentIDMap[tmpSid]
			if !ok {
				continue // 引用不存在句已被校验拦下，防御跳过
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO word_sentence (word_id, sentence_id, lesson_id)
				VALUES ($1, $2, $3)
				ON CONFLICT (word_id, sentence_id) DO NOTHING`,
				wid, realSid, lessonID); err != nil {
				httpx.Err(w, httpx.Internal("词句关联写入失败: "+err.Error()))
				return
			}
		}
	}
	if _, err = tx.Exec(ctx, `
		UPDATE daily_lesson SET status = 'ready', updated_at = now() WHERE id = $1`,
		lessonID); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if err = tx.Commit(ctx); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}

	if warnings == nil {
		warnings = []string{}
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"status":       "ready",
		"material_ids": matIDMap,
		"sentence_ids": sentIDMap,
		"warnings":     warnings,
	})
}
