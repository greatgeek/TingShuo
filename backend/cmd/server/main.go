// HTTP 服务入口（§6 API：REST + JSON，前缀 /api/v1，JWT Bearer 认证）。
// 启动：go run ./cmd/server（backend/ 目录下，读 .env.dev / .env）
package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/greatgeek/TingShuo/backend/internal/aiask"
	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/dev"
	"github.com/greatgeek/TingShuo/backend/internal/dict"
	"github.com/greatgeek/TingShuo/backend/internal/english"
	"github.com/greatgeek/TingShuo/backend/internal/favorite"
	"github.com/greatgeek/TingShuo/backend/internal/game"
	"github.com/greatgeek/TingShuo/backend/internal/generate"
	"github.com/greatgeek/TingShuo/backend/internal/grammar"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/internal/knowledge"
	"github.com/greatgeek/TingShuo/backend/internal/lesson"
	"github.com/greatgeek/TingShuo/backend/internal/listening"
	"github.com/greatgeek/TingShuo/backend/internal/notebook"
	"github.com/greatgeek/TingShuo/backend/internal/picturebook"
	"github.com/greatgeek/TingShuo/backend/internal/podcast"
	"github.com/greatgeek/TingShuo/backend/internal/recitation"
	"github.com/greatgeek/TingShuo/backend/internal/review"
	"github.com/greatgeek/TingShuo/backend/internal/speech"
	"github.com/greatgeek/TingShuo/backend/internal/study"
	"github.com/greatgeek/TingShuo/backend/internal/training"
	"github.com/greatgeek/TingShuo/backend/internal/tts"
	"github.com/greatgeek/TingShuo/backend/internal/user"
	"github.com/greatgeek/TingShuo/backend/internal/videobook"
	"github.com/greatgeek/TingShuo/backend/internal/vocabanim"
	"github.com/greatgeek/TingShuo/backend/internal/word"
	"github.com/greatgeek/TingShuo/backend/internal/wordassoc"
	"github.com/greatgeek/TingShuo/backend/internal/wordclip"
	"github.com/greatgeek/TingShuo/backend/internal/wordphrase"
	"github.com/greatgeek/TingShuo/backend/internal/wordstudy"
	"github.com/greatgeek/TingShuo/backend/pkg/db"
	"github.com/greatgeek/TingShuo/backend/pkg/doubaopod"
	"github.com/greatgeek/TingShuo/backend/pkg/envcfg"
	"github.com/greatgeek/TingShuo/backend/pkg/jwtw"
	"github.com/greatgeek/TingShuo/backend/pkg/storage"
	"github.com/greatgeek/TingShuo/backend/pkg/ttsclient"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "server:", err)
		os.Exit(1)
	}
}

func run() error {
	// 邮件和限流密钥只接受启动进程注入，禁止从项目配置文件回退。
	secrets := auth.ProcessSecrets()
	_ = envcfg.Load(".env.dev", ".env")

	dsn, err := envcfg.MustGet("DATABASE_URL")
	if err != nil {
		return err
	}
	jwtSecret, err := envcfg.MustGet("JWT_SECRET")
	if err != nil {
		return err
	}
	cfg, err := auth.FromEnv(jwtSecret, secrets)
	if err != nil {
		return err
	}
	listen, err := envcfg.MustGet("LISTEN_ADDR")
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, dsn)
	if err != nil {
		return err
	}
	defer pool.Close()

	signer := jwtw.New(jwtSecret)
	var applied time.Time
	if err := pool.QueryRow(ctx, "SELECT applied_at FROM schema_migrations WHERE version=46").Scan(&applied); err != nil {
		return fmt.Errorf("email authentication requires migration 46")
	}
	signer.LegacyUntil = applied.Add(jwtw.RefreshTTL)
	if cutoff := os.Getenv("AUTH_LEGACY_JWT_UNTIL"); cutoff != "" {
		until, err := time.Parse(time.RFC3339, cutoff)
		if err != nil || until.After(signer.LegacyUntil) {
			return fmt.Errorf("invalid legacy JWT cutoff")
		}
		signer.LegacyUntil = until
	}

	// 上次进程残留的 running/pending 生成任务置 failed（上游连接随进程死亡不可恢复）
	if err := generate.CleanupStale(ctx, pool); err != nil {
		return err
	}

	store, err := storage.New(
		mustEnv("S3_ENDPOINT"), mustEnv("S3_ACCESS_KEY"), mustEnv("S3_SECRET_KEY"),
		mustEnv("S3_BUCKET_AUDIO"), mustEnv("S3_BUCKET_RECORDING"))
	if err != nil {
		return err
	}

	azureKey, azureRegion := mustEnv("AZURE_SPEECH_KEY"), mustEnv("AZURE_SPEECH_REGION")
	azureTTS := ttsclient.New(azureKey, azureRegion)
	speechH := speech.NewHandler(azureKey, azureRegion)

	authH := auth.NewHandler(pool, signer)
	authH.Start(ctx, cfg)
	userH := user.NewHandler(pool)
	lessonH := lesson.NewHandler(pool)
	reviewH := review.NewHandler(pool)
	genH := generate.NewHandler(pool)
	jobH := generate.NewJobHandler(pool)
	ttsH := tts.NewHandler(pool, store, azureTTS)
	podH := podcast.NewHandler(pool, doubaopod.New(os.Getenv("DOUBAO_TTS_API_KEY")), store)
	if err := podH.StartWorker(ctx); err != nil {
		return err
	}
	favH := favorite.NewHandler(pool)
	gameH := game.NewHandler(pool)
	wordH := word.NewHandler(pool)
	knH := knowledge.NewHandler(pool)
	vbH := videobook.NewHandler(pool)
	clipH := wordclip.NewHandler(pool)
	clipH.SetMediaRoot(podcast.MediaRoot())
	assocH := wordassoc.NewHandler(pool)
	phraseH := wordphrase.NewHandler(pool)
	wordclip.NewWorker(pool).Start(ctx)

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.RequestID)
	r.Use(dev.Cors) // 本地开发 CORS（试用页同源时无感，保留给分离开发场景）

	r.Get("/healthz", func(w http.ResponseWriter, req *http.Request) {
		if err := pool.Ping(req.Context()); err != nil {
			httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "db_down"})
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Route("/api/v1", func(api chi.Router) {
		// 全 API 每 IP 限流（300/分钟，突发 120）：防扫描与滥用
		api.Use(httpx.Limit(httpx.NewLimiter(300, 120), httpx.ClientIP))
		// API 响应一律禁缓存：避免浏览器启发式缓存把旧数据（如修复前的句子）留给页面
		api.Use(func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				w.Header().Set("Cache-Control", "no-store")
				next.ServeHTTP(w, req)
			})
		})
		// 公开端点：认证类单独更严限流（防暴力破解）
		api.Group(func(pub chi.Router) {
			pub.Get("/auth/capabilities", authH.Capabilities)
			pub.Post("/auth/email/send-code", authH.SendCode)
			pub.Post("/auth/password/reset", authH.Reset)
			pub.Post("/auth/register", authH.Register)
			pub.With(httpx.Limit(httpx.NewLimiter(10, 15), httpx.ClientIP)).Post("/auth/login", authH.Login)
			pub.With(httpx.Limit(httpx.NewLimiter(30, 30), httpx.ClientIP)).Post("/auth/refresh", authH.Refresh)
		})

		// 播客音频流：浏览器 <audio> 直连（携 Play 换的短时效票据），带不了 Authorization 头，
		// 所以挂在鉴权组外——票据本身即授权（单对象、单用户、30 分钟）。
		api.Group(func(pub chi.Router) {
			pub.Use(httpx.Limit(httpx.NewLimiter(60, 30), httpx.ClientIP))
			pub.Get("/podcast/{id}/file", podH.File)
		})

		// 鉴权端点
		api.Group(func(sec chi.Router) {
			sec.Use(authH.Middleware)
			sec.Get("/me", userH.Me)
			space := english.New(pool)
			sec.Put("/me/language", space.Switch)
			sec.Get("/english", space.Read)
			sec.Get("/english/workspace", space.Workspace)
			sec.Put("/english/workspace", space.Workspace)
			sec.Get("/english/reference", space.Reference)
			sec.Post("/english", space.Write)
			sec.Post("/me/email/send-code", authH.SendOwn)
			sec.Post("/me/email/verify", authH.Verify)
			sec.Put("/me", userH.Update)

			dictH := dict.NewHandler(pool, azureTTS, store)
			sec.Get("/dict/search", dictH.Search)
			sec.Get("/dict/entries/{entry_id}", dictH.Entry)
			sec.Get("/dict/fallback", dictH.Fallback)
			sec.Get("/dict/audio", dictH.Audio)

			pbH := picturebook.NewHandler(pool)
			sec.Get("/picturebooks", pbH.List)
			sec.Get("/picturebooks/{id}", pbH.Detail)
			sec.Put("/picturebooks/{id}/progress", pbH.Progress)
			sec.Post("/picturebooks/{id}/hotspots/{hotspot_id}/collect", pbH.Collect)

			sec.Get("/words/library", wordH.Library)
			sec.Get("/words/library/stats", wordH.LibraryStats)
			sec.Get("/words/origins", wordH.Origins)
			sec.Get("/knowledge/search", knH.Search)
			sec.Get("/knowledge/node", knH.Node)
			sec.Get("/knowledge/relations", knH.Relations)
			sec.Post("/knowledge/relations/hide", knH.HideRelation)
			aiH := aiask.NewHandler(pool)
			sec.Post("/ai/ask", aiH.Ask)
			sec.Get("/ai/chat", aiH.Chat)
			sec.Delete("/ai/chat", aiH.ChatClear)
			sec.Get("/words/{id}/usage", wordH.Usage)
			sec.Get("/words/{id}/association", assocH.Get)
			sec.Get("/words/{id}/phrases", phraseH.Get)
			sec.Get("/words/{id}/hook", assocH.Hook)
			sec.Get("/words/{id}/clips", clipH.Clips)
			sec.Post("/words/{id}/clips", clipH.Enqueue)
			sec.Post("/words/clips/backfill", clipH.Backfill)

			vaH := vocabanim.NewHandler(pool)
			sec.Get("/vocab-animation/overview", vaH.Overview)
			sec.Get("/vocab-animation/due", vaH.Due)
			sec.Post("/vocab-animation/recall", vaH.Recall)
			sec.Post("/vocab-animation/progress", vaH.Progress)

			wsH := wordstudy.NewHandler(pool, azureTTS, store)
			sec.Get("/game/dirs", gameH.Dirs)
			sec.Get("/game/stage", gameH.Stage)
			sec.Post("/game/questions", gameH.Questions)
			sec.Post("/game/result", gameH.Result)

			sec.Get("/word-study/status", wsH.Status)
			sec.Get("/word-study/dir/{dir_id}/quiz", wsH.DirQuiz)
			sec.Post("/word-study/dir/{dir_id}/enrich", wsH.EnrichDir)
			sec.Get("/word-study/new", wsH.NewWords)
			sec.Get("/word-study/due", wsH.DueWords)
			sec.Post("/word-study/{word_id}/result", wsH.Result)
			sec.Get("/word-study/{word_id}/audio", wsH.Audio)
			sec.Get("/word-study/{word_id}/sentences", wsH.NbSentences)

			nbH := notebook.NewHandler(pool)
			sec.Get("/notebooks", nbH.List)
			sec.Post("/notebooks", nbH.Create)
			sec.Post("/notebooks/{id}/dirs", nbH.CreateDir)
			sec.Get("/notebooks/{id}/tree", nbH.Tree)
			sec.Get("/notebooks/dir/{dir_id}/words", nbH.DirWords)
			sec.Get("/notebooks/dir/{dir_id}/feed", clipH.Feed)
			sec.Post("/notebooks/dir/{dir_id}/words", assocH.AddWord)
			sec.Delete("/notebooks/dir/{dir_id}/words/{word_id}", assocH.RemoveWord)
			sec.Get("/notebooks/dir/{dir_id}/copy", nbH.CopyWords)
			sec.Get("/notebooks/favorites", nbH.Favorites)
			sec.Post("/notebooks/{id}/share", nbH.Share)
			sec.Get("/shared/notebooks", nbH.ListShared)
			sec.Get("/shared/notebooks/{id}", nbH.SharedDetail)
			sec.Get("/shared/notebooks/{id}/dir/{dir_id}/words", nbH.SharedDirWords)
			sec.Post("/shared/notebooks/{id}/favorite", nbH.Favorite)
			sec.Delete("/shared/notebooks/{id}/favorite", nbH.Unfavorite)

			recH := recitation.NewHandler(pool, store)
			sec.Get("/recitation/lessons", recH.List)
			sec.Get("/recitation/lessons/{id}", recH.Detail)
			sec.Post("/recitation/reading", recH.Reading)
			sec.Get("/recitation/lessons/{id}/audio", recH.Audio)
			sec.Post("/recitation/lessons/{id}/progress", recH.Progress)

			trH := training.NewHandler(pool)
			sec.Get("/training/summary", trH.Summary)
			sec.Get("/training/today", trH.Today)
			sec.Post("/training/result", trH.Result)

			lsH := listening.NewHandler(pool)
			sec.Get("/listening/lessons", lsH.List)
			sec.Get("/listening/lessons/{id}", lsH.Detail)
			sec.Post("/listening/lessons/{id}/sections/{no}/submit", lsH.Submit)

			stH := study.NewHandler(pool)
			sec.Post("/study/ping", stH.Ping)
			sec.Get("/study/overview", stH.Overview)
			sec.Get("/study/calendar", stH.Calendar)
			sec.Get("/study/day/{date}", stH.Day)
			sec.Get("/study/settings", stH.GetSettings)
			sec.Put("/study/settings", stH.PutSettings)

			sec.Get("/videobooks/series", vbH.Series)
			sec.Get("/videobooks/series/{id}/episodes", vbH.Episodes)
			sec.Get("/videobooks/episodes/{id}/sentences", vbH.Sentences)
			sec.Get("/videobooks/episodes/{id}/words", vbH.Words)
			sec.Get("/videobooks/episodes/{id}/grammar", vbH.Grammar)
			sec.Get("/videobooks/words/association", assocH.GetVideo)

			gpH := grammar.NewHandler(pool)
			sec.Get("/grammar/lessons", gpH.Lessons)
			sec.Get("/grammar/lessons/{no}", gpH.Lesson)
			sec.Get("/grammar/points/{id}/clips", clipH.GrammarClips)
			sec.Get("/grammar/quiz", gpH.Quiz)
			sec.Post("/grammar/quiz/attempt", gpH.Attempt)

			sec.Post("/speech/recognize", speechH.Recognize)
			sec.Post("/audio/say", ttsH.Say)
			sec.Post("/podcast/jobs", podH.CreateJob)
			sec.Get("/podcast/jobs/latest", podH.LatestJob)
			sec.Get("/podcast/jobs/{id}", podH.GetJob)
			sec.Get("/podcast/estimate", podH.Estimate)
			sec.Get("/podcast/lesson-audio", podH.LessonAudio)
			sec.Get("/podcast/{id}/play", podH.Play)
			sec.Get("/podcast/by-lesson/{lesson_id}", podH.Latest)
			sec.Get("/podcast/by-dir/{dir_id}", podH.LatestDir)

			sec.Post("/favorites", favH.AddSentence)
			sec.Delete("/favorites/sentences/{sentence_id}", favH.RemoveSentence)
			sec.Get("/favorites/sentences", favH.ListSentences)
			sec.Post("/favorites/materials", favH.ToggleMaterial)
			sec.Get("/favorites/materials", favH.ListMaterials)

			sec.Post("/audio/check", ttsH.Check)
			sec.Post("/audio/synthesize", ttsH.Synthesize)
			sec.Post("/audio/presign", ttsH.Presign)
			sec.Post("/audio/register", ttsH.Register)
			sec.Get("/audio/{id}/file", ttsH.File)

			// 本地开发试用代理（生产 DEV_PROXY=false 关闭，见 internal/dev 注释）
			if dev.Enabled() {
				if devH, derr := dev.NewHandler(); derr == nil {
					sec.Get("/dev/config", devH.Config)
					sec.Post("/dev/llm/start", devH.StartLLM)
					sec.Get("/dev/llm/poll", devH.PollLLM)
					sec.Post("/dev/tts", devH.TTSProxy)
					sec.Post("/dev/upload", devH.Upload)
				} else {
					fmt.Fprintln(os.Stderr, "dev 代理未启用:", derr)
				}
			}

			sec.Post("/lessons", lessonH.Create)
			sec.Get("/lessons", lessonH.List)
			sec.Get("/lessons/{id}", lessonH.Get)
			sec.Delete("/lessons/{id}", lessonH.Delete)
			sec.Post("/lessons/{id}/restore", lessonH.Restore)
			sec.Post("/lessons/{id}/materials", genH.Upload)

			// 生成任务服务端化（部署文档 §4）：服务端持 Key 代生成，任务落 generation_job
			sec.Get("/config", jobH.Config)
			sec.Post("/generate/start", jobH.Start)
			sec.Get("/generate/poll", jobH.Poll)

			sec.Post("/reviews", reviewH.Add)
			sec.Get("/reviews/due", reviewH.Due)
			sec.Get("/reviews/count", reviewH.Count)
			sec.Get("/reviews/pool", reviewH.Pool)
			sec.Post("/reviews/{id}/result", reviewH.SubmitResult)
			sec.Post("/reviews/{id}/master", reviewH.Master)
		})
	})

	// 原声片段媒体（audio/image/video）同源缓存转发：<audio>/<img> 带不了
	// Authorization，公开但只放行 word_clip 里存在的片段；首访回源 CDN 后
	// 落盘 MEDIA_DIR/clips，之后同源直出（Range 由 ServeContent 支持）。
	r.Group(func(pub chi.Router) {
		pub.Use(httpx.Limit(httpx.NewLimiter(300, 150), httpx.ClientIP))
		pub.Method(http.MethodGet, "/clipmedia/{kind}/{seg}", http.HandlerFunc(clipH.Media))
		pub.Method(http.MethodHead, "/clipmedia/{kind}/{seg}", http.HandlerFunc(clipH.Media))
	})

	// 听力/本课播客等媒体走独立目录：生产 MEDIA_DIR=/opt/tingshuo/media，
	// deploy.sh 整目录替换 src 时不会被清掉（2026-11-23 线上听力音频被清事故）。
	if md := podcast.MediaRoot(); md != "" {
		r.Handle("/media/*", noCache(http.StripPrefix("/media/", http.FileServer(http.Dir(md)))))
	}

	// 桌面前端静态托管：优先仓库根的 web/（正式代码库），回退 backend/web/
	// no-cache：前端迭代期保证浏览器拿到最新 JS/CSS
	for _, dir := range []string{"../web", "web"} {
		if _, err := os.Stat(dir); err == nil {
			r.Handle("/*", noCache(http.FileServer(http.Dir(dir))))
			break
		}
	}

	srv := &http.Server{
		Addr:              listen,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
	}
	revision := "unknown"
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, v := range info.Settings {
			if v.Key == "vcs.revision" {
				revision = v.Value
			}
		}
	}
	slog.Info("server starting", "address", listen, "revision", revision)
	defer slog.Info("server stopped", "revision", revision)
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		return err
	}
	return nil
}

// mustEnv 取必填环境变量，缺失即退出（部署文档 §5：缺 Key 启动即报错）。
func mustEnv(key string) string {
	v, err := envcfg.MustGet(key)
	if err != nil {
		fmt.Fprintln(os.Stderr, "server:", err)
		os.Exit(1)
	}
	return v
}

// noCache 静态资源禁缓存中间件（前端迭代期）。
func noCache(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		next.ServeHTTP(w, r)
	})
}
