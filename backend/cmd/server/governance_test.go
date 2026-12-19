package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/greatgeek/TingShuo/backend/internal/aiask"
	"github.com/greatgeek/TingShuo/backend/internal/auth"
	"github.com/greatgeek/TingShuo/backend/internal/game"
	"github.com/greatgeek/TingShuo/backend/internal/generate"
	"github.com/greatgeek/TingShuo/backend/internal/httpx"
	"github.com/greatgeek/TingShuo/backend/internal/lesson"
	"github.com/greatgeek/TingShuo/backend/internal/podcast"
	"github.com/greatgeek/TingShuo/backend/internal/review"
	"github.com/greatgeek/TingShuo/backend/internal/word"
	"github.com/greatgeek/TingShuo/backend/internal/wordstudy"
	"github.com/greatgeek/TingShuo/backend/pkg/jwtw"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type queryCounter struct {
	atomic.Int64
	versions atomic.Int64
}

func (c *queryCounter) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if strings.Contains(data.SQL, `FROM "user" WHERE id=$1 AND auth_version=$2`) {
		c.versions.Add(1)
		return ctx
	}
	c.Add(1)
	return ctx
}
func (c *queryCounter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// 只接受显式指定的本机测试库。每次用独立 schema，所有上游请求发到 httptest。
func TestLocalPostgres(t *testing.T) {
	dsn := os.Getenv("TINGSHUO_TEST_DB")
	if dsn == "" {
		t.Skip("set TINGSHUO_TEST_DB to a local audit_test database")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil || cfg.ConnConfig.Host != "127.0.0.1" || cfg.ConnConfig.Database != "audit_test" {
		t.Fatal("expected local audit_test")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	schema := "test_" + strings.ToLower(ulid.MustNew())
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	counter := new(queryCounter)
	cfg.ConnConfig.Tracer = counter
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(sql, err)
		}
	}
	check := func(sql string, args ...any) {
		t.Helper()
		var ok bool
		if err := pool.QueryRow(ctx, sql, args...).Scan(&ok); err != nil || !ok {
			t.Fatal(sql, err)
		}
	}
	exec("CREATE SCHEMA " + schema)
	defer exec("DROP SCHEMA " + schema + " CASCADE")
	files, err := filepath.Glob("../../migrations/*.up.sql")
	if err != nil || len(files) == 0 {
		t.Fatal(err)
	}
	for _, file := range files {
		data, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		exec(string(data))
	}
	for _, table := range []string{"word_clip", "grammar_clip"} {
		check(`SELECT EXISTS(SELECT FROM pg_indexes WHERE schemaname=current_schema()
			AND tablename=$1 AND indexdef LIKE '% USING btree (segment_id)')`, table)
	}
	uid := ulid.MustNew()
	exec(`INSERT INTO "user"(id,email,password_hash) VALUES($1,'demo@test','dummy')`, uid)
	signer := jwtw.New("local-test")
	token, _, err := signer.IssuePair(uid, ulid.MustNew, 0)
	if err != nil {
		t.Fatal(err)
	}
	r := chi.NewRouter()
	r.Use(auth.NewHandler(pool, signer).Middleware)
	l := lesson.NewHandler(pool)
	r.Post("/lessons", l.Create)
	r.Get("/lessons", l.List)
	r.Get("/lessons/{id}", l.Get)
	r.Delete("/lessons/{id}", l.Delete)
	r.Post("/lessons/{id}/restore", l.Restore)
	r.Post("/lessons/{id}/materials", generate.NewHandler(pool).Upload)
	j := generate.NewJobHandler(pool)
	r.Post("/start", j.Start)
	r.Get("/poll", j.Poll)
	r.Post("/ask", aiask.NewHandler(pool).Ask)
	r.Post("/podcast", podcast.NewHandler(pool, nil, nil).CreateJob)
	ws := wordstudy.NewHandler(pool, nil, nil)
	r.Get("/stats", ws.Status)
	r.Get("/new", ws.NewWords)
	r.Get("/due", ws.DueWords)
	r.Get("/dir/{dir_id}", ws.DirQuiz)
	r.Post("/words/{word_id}", ws.Result)
	rv := review.NewHandler(pool)
	r.Post("/reviews/{id}", rv.SubmitResult)
	r.Get("/reviews/count", rv.Count)
	r.Get("/reviews/due", rv.Due)
	wordH := word.NewHandler(pool)
	r.Get("/words/library", wordH.Library)
	r.Get("/words/library/stats", wordH.LibraryStats)
	r.Post("/game", game.NewHandler(pool).Result)
	request := func(method, path, body, key string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Idempotency-Key", key)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	call := func(method, path, body string, status int) map[string]any {
		t.Helper()
		rec := request(method, path, body, "")
		if rec.Code != status {
			t.Fatalf("%s %d %s", path, rec.Code, rec.Body)
		}
		var out map[string]any
		if rec.Body.Len() > 0 {
			if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
				t.Fatal(err, rec.Body)
			}
		}
		return out
	}
	checkCount := func(stats, list string, want int) {
		t.Helper()
		got := call("GET", stats, "", 200)
		full := call("GET", list, "", 200)
		if len(got) != 1 || got["count"] != float64(want) || got["count"] != full["count"] || len(full["items"].([]any)) != want {
			t.Fatalf("%s: %v, list count %v, want %d", stats, got, full["count"], want)
		}
	}
	checkCount("/reviews/count", "/reviews/due", 0)
	checkCount("/words/library/stats", "/words/library", 0)
	race := func(path, body, key string) map[int]int {
		t.Helper()
		responses := make(chan *httptest.ResponseRecorder, 8)
		for range 8 {
			go func() { responses <- request("POST", path, body, key) }()
		}
		codes := map[int]int{}
		for range 8 {
			rec := <-responses
			codes[rec.Code]++
			if rec.Code >= 500 {
				t.Error(path, rec.Body)
			}
		}
		t.Log(path, codes)
		return codes
	}
	const create = `{"lesson_date":"2026-12-01","words":[{"surface":"今日","reading":"きょう","meaning":"今天"},{"surface":"今日","reading":"こんにち","meaning":"现在"}]}`
	bad := strings.Replace(create, "きょう", "bad\\u0000", 1)
	call("POST", "/lessons", bad, 500)
	check("SELECT count(*)=0 FROM daily_lesson")
	out := call("POST", "/lessons", create, 201)
	id := out["lesson_id"].(string)
	ids := out["word_ids"].([]any)
	a, b := ids[0].(string), ids[1].(string)
	if a == b {
		t.Fatal(ids)
	}
	call("POST", "/lessons", bad, 500)
	check("SELECT count(*)=2 FROM lesson_word")
	call("POST", "/lessons", create, 200)
	path := "/lessons/" + id
	pack := fmt.Sprintf(`{"mode":"phrases","materials":[{"id":"p","type":"phrases","sentences":[{"id":"a","text":"今日は晴れです","translation":"今天晴天"},{"id":"b","text":"今日の社会では","translation":"在当今社会"}]}],"word_occurrence":{"%s":["a"],"%s":["b"]}}`, a, b)
	if c := race(path+"/materials", pack, ""); c[201] != 1 || c[409] != 7 {
		t.Fatal(c)
	}
	check("SELECT count(*)=2 AND count(distinct word_id)=2 AND count(distinct sentence_id)=2 FROM word_sentence")
	if call("POST", "/lessons", create, 409)["same_words"] != true {
		t.Fatal("same words")
	}
	if call("POST", "/lessons", strings.Replace(create, "きょう", "べつ", 1), 409)["same_words"] != false {
		t.Fatal("reading change")
	}
	call("GET", path, "", 200)
	if c := race("/podcast", fmt.Sprintf(`{"lesson_id":"%s"}`, id), ""); c[202] != 1 || c[200] != 7 {
		t.Fatal(c)
	}
	check("SELECT count(*)=1 FROM podcast_job")
	exec(`INSERT INTO podcast_episode(id,user_id,lesson_id,cache_key,script,timeline,storage_key,duration_ms,rounds) VALUES('ep',$1,$2,'x','[]','[]','x',1,1)`, uid, id)
	exec(`INSERT INTO review_item(id,user_id,sentence_id,source,due_date) SELECT 'rv',$1,sentence_id,'manual',current_date FROM word_sentence LIMIT 1`, uid)
	exec(`INSERT INTO review_item(id,user_id,sentence_id,source,due_date) VALUES('missing',$1,'missing','manual',current_date)`, uid)
	exec(`INSERT INTO review_item(id,user_id,sentence_id,source,due_date,mastered)
		SELECT 'done',$1,id,'manual',current_date,true FROM sentence WHERE id<>(SELECT sentence_id FROM review_item WHERE id='rv')`, uid)
	checkCount("/reviews/count?date=2100-01-01", "/reviews/due?date=2100-01-01", 1)
	checkCount("/reviews/count?date=2000-01-01", "/reviews/due?date=2000-01-01", 0)
	checkCount("/words/library/stats", "/words/library", 2)
	checkCount("/words/library/stats?q=bad", "/words/library?q=bad", 0)
	firstToken := token
	exec(`INSERT INTO "user"(id,email,password_hash) VALUES('other','other@example.test','dummy')`)
	token, _, err = signer.IssuePair("other", ulid.MustNew, 0)
	if err != nil {
		t.Fatal(err)
	}
	checkCount("/reviews/count?date=2100-01-01", "/reviews/due?date=2100-01-01", 0)
	checkCount("/words/library/stats", "/words/library", 0)
	token = firstToken
	exec("DELETE FROM review_item WHERE id IN ('missing','done')")
	if c := race("/reviews/rv", `{"result":"pass"}`, ""); c[200] != 8 {
		t.Fatal(c)
	}
	check("SELECT interval_days=2 FROM review_item")
	exec(`INSERT INTO notebook(id,user_id,name) VALUES('nb',$1,'test')`, uid)
	exec(`INSERT INTO notebook_dir(id,notebook_id,name) VALUES('dir','nb','test');
		INSERT INTO notebook_word(id,notebook_id,dir_id,word_id) SELECT id,'nb','dir',id FROM word`)
	if c := race("/podcast", `{"dir_id":"dir"}`, ""); c[202] != 1 || c[200] != 7 {
		t.Fatal(c)
	}
	exec(`INSERT INTO word_review_item(id,word_id,user_id,status,interval_days) SELECT id,id,user_id,'mastered',30 FROM word;
		UPDATE word SET mastery='learned'`)
	if c := race("/words/"+a, `{"result":"fail"}`, "retry"); c[200] != 8 {
		t.Fatal(c)
	}
	if rec := request("POST", "/words/"+a, `{"result":"pass"}`, "retry"); rec.Code != 409 {
		t.Fatal(rec.Body)
	}
	gameBody := fmt.Sprintf(`{"dir_id":"dir","game":"listen","details":[{"word_id":"%s","correct":false},{"word_id":"%s","correct":false}]}`, b, b)
	exec("ALTER TABLE word ADD CONSTRAINT reject_weak CHECK (id<>'" + b + "' OR mastery<>'weak')")
	call("POST", "/game", gameBody, 500)
	check("SELECT count(*)=0 FROM game_round")
	check("SELECT status='mastered' FROM word_review_item WHERE word_id=$1", b)
	exec("ALTER TABLE word DROP CONSTRAINT reject_weak")
	if c := race("/game", gameBody, ""); c[200] != 8 {
		t.Fatal(c)
	}
	check("SELECT count(*)=1 FROM game_round")
	check(`SELECT count(*)=2 FROM word_review_item c JOIN word w ON w.id=c.word_id
		WHERE status='learning' AND mastery='weak' AND interval_days=1 AND due_date=current_date+1 AND error_count=1`)
	exec("UPDATE word_review_item SET due_date=current_date")
	call("GET", "/due?mode=listening", "", 200)
	call("GET", "/new", "", 200)
	counter.Store(0)
	counter.versions.Store(0)
	call("GET", "/dir/dir?mode=listening", "", 200)
	if counter.versions.Load() != 1 {
		t.Fatal("expected exactly one version check")
	}
	small := counter.Load()
	exec(`INSERT INTO word(id,user_id,surface,meaning) SELECT i::text,$1,'詞'||i,'义'||i FROM generate_series(1,100)i`, uid)
	exec(`INSERT INTO notebook_word(id,notebook_id,dir_id,word_id) SELECT id,'nb','dir',id FROM word ON CONFLICT DO NOTHING`)
	counter.Store(0)
	words := call("GET", "/dir/dir?mode=listening", "", 200)["words"].([]any)
	t.Logf("quiz queries 2 words=%d 102 words=%d", small, counter.Load())
	if counter.versions.Load() != 2 {
		t.Fatal("missing or duplicate version check")
	}
	if len(words) != 102 || small != counter.Load() || small > 4 {
		t.Fatal(len(words), small, counter.Load())
	}
	if call("GET", "/stats", "", 200)["word_count"] != float64(102) {
		t.Fatal("stats")
	}

	var drop atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		delta, _ := json.Marshal(pack)
		fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%s}}]}\n\n", delta)
		if !drop.Load() {
			fmt.Fprint(w, "data: [DONE]\n\n")
		}
	}))
	defer upstream.Close()
	t.Setenv("LLM_BASE_URL", upstream.URL)
	t.Setenv("LLM_API_KEY", "dummy")
	t.Setenv("GEN_DAILY_LIMIT", "2")
	start := fmt.Sprintf(`{"lesson_id":"%s","messages":[{"role":"user","content":"pack"}]}`, id)
	var slots []func()
	for range 3 {
		release, ok := httpx.ReserveLLM(uid)
		if !ok {
			t.Fatal("reserve")
		}
		slots = append(slots, release)
	}
	call("POST", "/start", start, 429)
	check("SELECT count(*)=0 FROM generation_job")
	for _, release := range slots {
		release()
	}
	// 第一次写成功终态失败。序列独立于事务，下一次重试可以成功。
	exec(`CREATE SEQUENCE attempts;
		CREATE FUNCTION fail_once() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
		IF NEW.status='succeeded' AND nextval('attempts')=1 THEN RAISE EXCEPTION 'injected'; END IF;
		RETURN NEW;
		END $$;
		CREATE TRIGGER fail_first BEFORE UPDATE ON generation_job FOR EACH ROW EXECUTE FUNCTION fail_once()`)
	for _, broken := range []bool{false, true} {
		drop.Store(broken)
		job := call("POST", "/start", start, 201)["task_id"].(string)
		other, _, err := signer.IssuePair("other", ulid.MustNew, 0)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("GET", "/poll?id="+job, nil)
		req.Header.Set("Authorization", "Bearer "+other)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != 404 {
			t.Fatal("job ownership", rec.Code)
		}
		for i := 0; ; i++ {
			st := call("GET", "/poll?id="+job, "", 200)
			if st["done"] == true {
				if (st["err"] != "") != broken || !strings.Contains(st["text"].(string), b) {
					t.Fatal(st)
				}
				break
			}
			if i >= 300 {
				t.Fatal("poll timeout")
			}
			time.Sleep(20 * time.Millisecond)
		}
		answer := request("POST", "/ask", `{"text":"今日","question":"読み方"}`, "")
		if strings.Contains(answer.Body.String(), "event: done") == broken || strings.Contains(answer.Body.String(), "event: error") != broken {
			t.Fatal(answer.Body)
		}
	}
	check("SELECT last_value=2 FROM attempts")
	check("SELECT count(*)=2 FROM ai_chat")
	check("SELECT requests=2 FROM ai_daily_usage")
	call("POST", "/start", start, 429)
	exec(`INSERT INTO generation_job(id,lesson_id,type,status) VALUES('orphan',$1,'material','running')`, id)
	if err := generate.CleanupStale(ctx, pool); err != nil {
		t.Fatal(err)
	}
	check("SELECT count(*)=1 FROM generation_job WHERE status='succeeded'")
	check("SELECT count(*)=2 FROM generation_job WHERE status='failed'")
	// 只剩一次日额度，8 个并发请求只能创建一项。
	t.Setenv("GEN_DAILY_LIMIT", "4")
	if c := race("/start", start, ""); c[201] != 1 || c[429] != 7 {
		t.Fatal(c)
	}
	for i := 0; ; i++ {
		var count int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM llm_call_log WHERE lesson_id=$1", id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count == 3 {
			break
		}
		if i >= 100 {
			t.Fatal("worker timeout")
		}
		time.Sleep(20 * time.Millisecond)
	}
	replace := func(body string) string { return strings.Replace(body, "{", `{"replace_lesson_id":"`+id+`",`, 1) }
	call("POST", "/lessons", replace(bad), 500)
	check("SELECT archived_at IS NULL FROM daily_lesson WHERE id=$1", id)
	call("POST", "/lessons", replace(create), 201)
	if call("GET", path, "", 200)["lesson"].(map[string]any)["archived"] != true {
		t.Fatal("archive")
	}
	call("POST", "/lessons", replace(create), 409)
	check("SELECT count(*)=1 FROM podcast_episode WHERE lesson_id=$1", id)
	call("POST", path+"/restore", "", 200)
	call("DELETE", path, "", 204)
	call("POST", "/lessons", bad, 500)
	call("POST", path+"/restore", "", 200)
	check("SELECT status='ready' AND archived_at IS NULL FROM daily_lesson WHERE id=$1", id)
	check("SELECT count(*)=4 FROM generation_job WHERE lesson_id=$1", id)
	check("SELECT count(*)=1 FROM review_item")
	check("SELECT count(*)=2 FROM word_sentence")
	exec(`INSERT INTO daily_lesson(id,user_id,lesson_date,status) SELECT i::text,$1,date '2026-12-01'-i,'ready' FROM generate_series(1,101)i`, uid)
	page := call("GET", "/lessons", "", 200)
	more := call("GET", "/lessons?cursor="+page["next_cursor"].(string), "", 200)
	if len(page["lessons"].([]any)) != 100 || len(more["lessons"].([]any)) != 2 {
		t.Fatal("pagination")
	}
	t.Log("history 100 + 2, original lesson restored")
}
