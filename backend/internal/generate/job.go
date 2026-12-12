// 生成任务服务端化（部署文档 §4 决策）：LLM 材料生成由服务端持 Key 代生成，
// 任务状态落 generation_job 表——服务重启/发布期间前端轮询不 404，可读到终态与已产出文本。
//
// 与 dev 包内存版的区别：dev 是本地试用代理（DEV_PROXY 关闭即消失）；本实现是生产主线，
// 带每用户每日频控（防 Key 盗刷）与 llm_call_log 成本观测。
package generate

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/pkg/llmclient"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// JobHandler 承载 /api/v1/generate/* 与 /api/v1/config。
type JobHandler struct {
	pool    *pgxpool.Pool
	llmHTTP *http.Client
}

func NewJobHandler(pool *pgxpool.Pool) *JobHandler {
	return &JobHandler{
		pool:    pool,
		llmHTTP: &http.Client{Timeout: 600 * time.Second}, // 推理模型全量生成可达数分钟
	}
}

// dailyLimit 每用户每日材料生成次数上限（防 Key 盗刷，部署文档 §4 安全要点）。
func dailyLimit() int {
	if n, err := strconv.Atoi(os.Getenv("GEN_DAILY_LIMIT")); err == nil && n > 0 {
		return n
	}
	return 10
}

// 单实例启动时清理上次进程已断开的 SSE。运行中仅回收超过 HTTP 硬超时的孤儿任务。
func CleanupStale(ctx context.Context, pool *pgxpool.Pool) error {
	clean := func(startup bool) error {
		tag, err := pool.Exec(ctx, `UPDATE generation_job SET status='failed', error='服务中断，请重新生成', updated_at=now()
			WHERE type='material' AND status IN ('pending','running') AND ($1 OR created_at < now()-interval '12 minutes')`, startup)
		if tag.RowsAffected() > 0 {
			slog.Warn("generation interrupted", "count", tag.RowsAffected())
		}
		return err
	}
	if err := clean(true); err != nil {
		return err
	}
	go func() {
		tick := time.NewTicker(time.Minute)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				if err := clean(false); err != nil {
					slog.Error("generation recovery", "error", err)
				}
			}
		}
	}()
	return nil
}

// Start POST /api/v1/generate/start {lesson_id, messages} → {task_id}。
// model 由服务端 env 决定（Key 与模型不下放客户端）；messages 为对话上下文。
func (h *JobHandler) Start(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	var req struct {
		Mode     string              `json:"mode"`
		LessonID string              `json:"lesson_id"`
		Messages []map[string]string `json:"messages"`
	}
	if e := httpx.Decode(r, &req); e != nil {
		httpx.Err(w, e)
		return
	}
	if req.LessonID == "" || len(req.Messages) == 0 {
		httpx.Err(w, httpx.BadRequest("PARAMS_INVALID", "lesson_id 与 messages 不能为空"))
		return
	}

	ctx := r.Context()
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	defer tx.Rollback(ctx)
	// 用户行锁覆盖每日预算检查和任务插入，课程锁固定词单快照。
	var owner string
	err = tx.QueryRow(ctx, `SELECT u.id FROM "user" u JOIN daily_lesson l ON l.user_id=u.id WHERE l.id=$1 AND l.archived_at IS NULL FOR UPDATE OF u FOR SHARE OF l`, req.LessonID).Scan(&owner)
	if err == pgx.ErrNoRows {
		httpx.Err(w, httpx.NotFound("课程不存在"))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if owner != userID {
		httpx.Err(w, httpx.Forbidden("课程不属于当前用户"))
		return
	}
	refs, err := loadWords(ctx, tx, req.LessonID)
	if err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if err = bindPrompt(req.Messages, refs, req.Mode); err != nil {
		httpx.Err(w, httpx.BadRequest("GEN_INPUT_INVALID", err.Error()))
		return
	}

	// 频控：当日该用户材料生成次数
	var today int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM generation_job j
		JOIN daily_lesson l ON l.id = j.lesson_id
		WHERE l.user_id = $1 AND j.type = 'material' AND j.created_at >= CURRENT_DATE`,
		userID).Scan(&today); err != nil {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if today >= dailyLimit() {
		httpx.Err(w, httpx.NewError(429, "RATE_LIMITED",
			fmt.Sprintf("今日生成次数已达上限（%d 次/天），明天再来", dailyLimit())))
		return
	}

	model := os.Getenv("LLM_MODEL")
	jobID := ulid.MustNew()
	if _, err := tx.Exec(ctx, `
		INSERT INTO generation_job (id, lesson_id, type, status, attempts)
		VALUES ($1, $2, 'material', 'running', 1)`,
		jobID, req.LessonID); err != nil {
		httpx.Err(w, httpx.Internal("创建生成任务失败: "+err.Error()))
		return
	}

	release, ok := httpx.ReserveLLM(userID)
	if !ok {
		httpx.Err(w, httpx.NewError(429, "LLM_BUSY", "进行中的生成或问答过多，请稍后再试"))
		return
	}
	if err := tx.Commit(ctx); err != nil {
		release()
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	body, _ := json.Marshal(map[string]any{
		"model": model, "messages": req.Messages, "stream": true,
	})
	target := strings.TrimSuffix(os.Getenv("LLM_BASE_URL"), "/") + "/chat/completions"

	go func() {
		defer release()
		h.run(jobID, userID, req.LessonID, model, target, body, refs)
	}()

	httpx.WriteJSON(w, http.StatusCreated, map[string]string{"task_id": jobID})
}

// 数据库是轮询的唯一来源。进度和最终结果在同一个 worker 顺序写，终态不可逆。
func (h *JobHandler) persist(id, status, message, output string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	tag, err := h.pool.Exec(ctx, `UPDATE generation_job SET status=$2,error=NULLIF($3,''),output=$4,updated_at=now()
		WHERE id=$1 AND status='running'`, id, status, message, output)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		// 连接可能在提交成功后断开，重试不得改写终态。
		var existing string
		if err := h.pool.QueryRow(ctx, "SELECT status FROM generation_job WHERE id=$1", id).Scan(&existing); err != nil {
			return err
		}
		if existing != status {
			return fmt.Errorf("任务已结束 (%s)", existing)
		}
	}
	return nil
}

func (h *JobHandler) run(id, user, lesson, model, target string, body []byte, refs []wordRef) {
	started := time.Now()
	var output strings.Builder
	err := h.stream(id, target, body, &output)
	text := output.String()
	status, msg := "succeeded", ""
	if err == nil {
		text, err = canonicalOutput(text, refs)
	}
	if err != nil {
		status, msg = "failed", err.Error()
	}
	for attempt := 1; attempt <= 3; attempt++ {
		if attempt > 1 {
			time.Sleep(time.Second)
		}
		err = h.persist(id, status, msg, text)
		if err == nil {
			break
		}
		slog.Error("generation final write", "job", id, "status", status, "attempt", attempt, "error", err)
	}
	if err != nil {
		// 若提交结果不确定，条件更新不会反转已提交的成功。数据库持续不可用时交给超时回收。
		if e := h.persist(id, "failed", "保存生成结果失败，请重试", ""); e != nil {
			slog.Error("generation recovery pending", "job", id, "error", e)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if _, err := h.pool.Exec(ctx, `INSERT INTO llm_call_log (id,user_id,lesson_id,model,prompt_tokens,output_tokens,duration_ms)
		VALUES ($1,$2,$3,$4,0,$5,$6)`, ulid.MustNew(), user, lesson, model, utf8.RuneCountInString(text), time.Since(started).Milliseconds()); err != nil {
		slog.Error("generation cost log", "job", id, "error", err)
	}
}

func (h *JobHandler) stream(id, target string, body []byte, output *strings.Builder) error {
	req, err := http.NewRequest(http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+os.Getenv("LLM_API_KEY"))
	req.Header.Set("Content-Type", "application/json")
	resp, err := h.llmHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("上游请求失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("上游 HTTP %d: %s", resp.StatusCode, raw)
	}
	last := time.Now()
	err = llmclient.ReadStream(resp.Body, func(chunk, _ string) error {
		if chunk == "" {
			return nil
		}
		output.WriteString(chunk)
		if output.Len() > 1000 && degenerate(output.String()) {
			return fmt.Errorf("模型输出退化，请重新生成")
		}
		if time.Since(last) >= 2*time.Second {
			if err := h.persist(id, "running", "", output.String()); err != nil {
				slog.Warn("generation checkpoint", "job", id, "error", err)
			}
			last = time.Now()
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("读取上游中断: %w", err)
	}
	if strings.TrimSpace(output.String()) == "" {
		return fmt.Errorf("上游返回为空")
	}
	return nil
}

func degenerate(s string) bool {
	seen := map[rune]bool{}
	for i := 0; i < 200; i++ {
		c, n := utf8.DecodeLastRuneInString(s)
		seen[c] = true
		if len(seen) > 4 {
			return false
		}
		s = s[:len(s)-n]
	}
	return utf8.RuneCountInString(s) > 800
}

// Poll 只读取当前用户的任务，重启前后保持相同语义。
func (h *JobHandler) Poll(w http.ResponseWriter, r *http.Request) {
	userID := auth.FromContext(r.Context())
	id := r.URL.Query().Get("id")
	var status, errMsg string
	var output *string
	var createdAt time.Time
	err := h.pool.QueryRow(r.Context(), `
		SELECT j.status, coalesce(j.error,''), j.output, j.created_at
		FROM generation_job j JOIN daily_lesson l ON l.id = j.lesson_id
		WHERE j.id = $1 AND l.user_id = $2`, id, userID).
		Scan(&status, &errMsg, &output, &createdAt)
	if err != nil && err != pgx.ErrNoRows {
		httpx.Err(w, httpx.Internal(err.Error()))
		return
	}
	if err != nil {
		httpx.Err(w, httpx.NotFound("任务不存在"))
		return
	}
	text := ""
	if output != nil {
		text = *output
	}
	done := status != "pending" && status != "running"
	if done && status != "succeeded" && errMsg == "" {
		errMsg = "生成未完成，请重试"
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"done": done, "err": errMsg, "text": text,
		"elapsed_ms": time.Since(createdAt).Milliseconds(), "chars": len([]rune(text)),
	})
}

// Config GET /api/v1/config：仅暴露模型名（Key 永不下放客户端）。
func (h *JobHandler) Config(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, map[string]string{
		"llm_model": os.Getenv("LLM_MODEL"),
	})
}
