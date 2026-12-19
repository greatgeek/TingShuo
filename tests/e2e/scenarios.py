import time
from itertools import count
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect
from upstream import phrases

WORDS = [dict(surface=w, reading=r, meaning=m) for w, r, m in [
    ("駅", "えき", "车站"), ("雨", "あめ", "雨水"), ("猫", "ねこ", "猫咪"),
    ("山", "やま", "山峰"), ("空", "そら", "天空")]]
PASSWORD = "local-only-test-123"


def seed_notebook(sql, uid):
    book = "nb" + uid
    sql(f"""
        INSERT INTO notebook(id,user_id,name) VALUES('{book}','{uid}','回归本');
        INSERT INTO notebook_dir(id,notebook_id,name)
          VALUES('a{book}','{book}','甲'),('b{book}','{book}','乙'),('p{book}','{book}','第5课');
        INSERT INTO notebook_word(id,notebook_id,dir_id,word_id,sort_order)
          SELECT id,'{book}',CASE WHEN surface='空' THEN 'b{book}' ELSE 'a{book}' END,id,
                 CASE WHEN surface='駅' THEN 0 ELSE 1 END
          FROM word WHERE user_id='{uid}';
        INSERT INTO notebook_word(id,notebook_id,dir_id,word_id)
          SELECT 'p'||id,'{book}','p{book}',id FROM word WHERE user_id='{uid}' AND surface='駅';
    """)


class Flows(unittest.TestCase):
    clients = count(1)

    def setUp(self):
        self.log = (self.artifacts / (self._testMethodName + ".log")).open("w", encoding="utf8")
        self.addCleanup(self.log.close)
        self.ctx = self.browser.new_context(base_url=self.base, service_workers="block",
                                            extra_http_headers={"X-Real-IP": f"192.0.2.{next(self.clients)}"})
        self.addCleanup(self.ctx.close)
        self.page = p = self.ctx.new_page()
        self.el = p.locator
        p.set_default_timeout(8000)
        self.errors, self.dialogs = [], []
        self.addCleanup(self.capture_failure)
        self.addCleanup(self.fixture.release.set)
        self.fixture.invalid_once = False
        self.requests = []
        self.write("browser", self.browser.version)

        def guard(route):
            url = route.request.url
            if url.startswith(self.base + "/"):
                return route.continue_()
            self.errors.append("external request blocked: " + urlsplit(url).netloc)
            route.abort()

        self.ctx.route("**/*", guard)
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.on("dialog", self.dialog)
        p.on("request", self.record)
        p.on("response", self.response)
        p.on("requestfailed", lambda r: self.write(r.failure, urlsplit(r.url).path))
        p.on("console", lambda m: self.write(m.type, m.text) if m.type == "error" else None)
        p.goto("/")
        self.email = self._testMethodName + "@example.test"
        self.click("#auth-register")
        self.el("#login-email").fill(self.email)
        self.click("#auth-send")
        self.el("#auth-code").fill(self.fixture.inbox.take(self.email))
        self.el("#login-pass").fill(PASSWORD)
        with p.expect_response("**/auth/register") as registration:
            self.click("#login-btn")
        self.assertEqual(registration.value.status, 201)
        self.assertTrue(registration.value.json()["email_verified"])
        self.uid = registration.value.json()["user_id"]
        expect(self.el("#sc-home")).to_be_visible()

    def write(self, *args):
        print(f"{time.monotonic():.3f}", *args, file=self.log, flush=True)

    def dialog(self, dialog):
        self.write("dialog", dialog.message)
        self.dialogs.append(dialog.message)
        dialog.dismiss()

    def response(self, response):
        path = urlsplit(response.url).path
        self.write(response.status, path)
        if response.status >= 500 and not (self._testMethodName == "test_transient_poll_failure"
                                           and path == "/api/v1/generate/poll" and response.status == 503):
            self.errors.append(f"{response.status} {path}")

    def record(self, request):
        path = urlsplit(request.url).path
        self.write(request.method, path)
        self.requests.append(path)

    def tearDown(self):
        self.assertFalse(self.errors)
        self.assertFalse(self.dialogs)

    def capture_failure(self):
        result = self._outcome.result
        if any(case is self for case, _ in result.errors + result.failures):
            self.write("errors", self.errors)
            if not self.page.is_closed():
                self.page.screenshot(path=self.artifacts / (self._testMethodName + ".png"),
                                     full_page=True, timeout=4000, mask=[self.el("input, #userchip, #email-reminder, #auth-status")])

    def login(self):
        self.el("#login-email").fill(self.email)
        self.el("#login-pass").fill(PASSWORD)
        self.click("#login-btn")

    def click(self, selector):
        self.el(selector).click()

    def api(self, path, data=None):
        return self.page.evaluate("""([path, data]) => api(path, data ?
            {method:'POST', body:JSON.stringify(data)} : {})""", [path, data])

    def lesson(self, day="2026-01-01", words=None):
        return self.api("/lessons", dict(lesson_date=day, words=words or WORDS[:1]))

    def material(self, day="2026-01-01", index=0):
        w = WORDS[index]
        lesson = self.lesson(day, [w])
        key = lesson["word_ids"][0]
        pack = phrases(w["surface"], w["surface"] + "を見る")
        pack["word_occurrence"] = {key: ["s1"]}
        path = "/lessons/" + lesson["lesson_id"]
        self.api(path + "/materials", dict(mode="phrases", **pack))
        return self.api(path)

    def open_history(self, day="2026-01-01"):
        self.el("#history-list button").filter(has_text=day).click()
        expect(self.el("#sc-learn")).to_be_visible()
        self.click("#vw-phrases")
        expect(self.el("#sents .sent")).to_have_count(1)

    def generate(self):
        self.click("#home-main-btn")
        self.el("#words-input").fill("駅｜えき｜名詞｜车站")
        self.click("#mode-phrases")
        self.click("#submit-words-btn")
        self.page.wait_for_function("localStorage.ts_task != null")
        return self.page.evaluate("JSON.parse(localStorage.ts_task)")

    def generated(self, task):
        expect(self.el("#sc-learn")).to_be_visible(timeout=15000)
        expect(self.el("#sents .spk")).to_have_text("駅")
        self.assertIsNone(self.page.evaluate("localStorage.getItem('ts_task')"))
        full = self.api("/lessons/" + task["lesson_id"])
        self.assertEqual([m["type"] for m in full["materials"]], ["phrases"])
        self.assertEqual([s["text"] for s in full["materials"][0]["sentences"]], ["駅に行く"])

    def test_verified_reset(self):
        self.click("#logout-btn")
        self.sql("UPDATE auth_rate_event SET occurred_at=occurred_at-interval '61 seconds' WHERE scope='send_email'")
        self.click("#auth-forgot")
        self.el("#login-email").fill(self.email)
        self.el("#login-email").press("Enter")
        code = self.fixture.inbox.take(self.email)
        expect(self.el("#auth-send")).to_be_disabled()
        expect(self.el("#auth-send")).to_contain_text("秒后重发")
        self.el("#auth-code").fill(code)
        new = "a different local phrase"
        self.el("#login-pass").fill(new)
        self.el("#auth-confirm-pass").fill(PASSWORD)
        self.click("#login-btn")
        expect(self.el("#login-err")).to_contain_text("不一致")
        self.assertNotIn("/api/v1/auth/password/reset", self.requests)
        self.el("#auth-confirm-pass").fill(new)
        with self.page.expect_response("**/auth/password/reset") as reset:
            self.el("#auth-confirm-pass").press("Enter")
        self.assertEqual(reset.value.status, 200)
        expect(self.el("#auth-status")).to_contain_text("重新登录")
        self.assertTrue(self.page.evaluate("!localStorage.ts_token && !localStorage.ts_refresh"))
        self.assertTrue(self.fixture.inbox.changed[self.email].wait(8))
        self.el("#login-pass").fill(new)
        self.click("#login-btn")
        expect(self.el("#sc-home")).to_be_visible()
        self.assertEqual(self.api("/me")["id"], self.uid)

    def test_verify_existing(self):
        self.sql(f"""UPDATE "user" SET email_verified_at=NULL WHERE id='{self.uid}';
            UPDATE auth_rate_event SET occurred_at=occurred_at-interval '61 seconds' WHERE scope='send_email'""")
        self.page.reload()
        expect(self.el("#email-reminder")).to_be_visible()
        self.click("#verify-open")
        self.click("#verify-send")
        self.el("#verify-code").fill(self.fixture.inbox.take(self.email))
        self.el("#verify-pass").fill("wrong")
        self.click("#verify-submit")
        expect(self.el("#verify-err")).to_contain_text("当前密码")
        self.assertNotIn("/api/v1/auth/refresh", self.requests)
        self.el("#verify-pass").fill(PASSWORD)
        self.click("#verify-submit")
        expect(self.el("#email-reminder")).to_be_hidden()
        self.assertTrue(self.api("/me")["email_verified_at"])

    def test_explicit_login_only(self):
        self.click("#logout-btn")
        self.el("#login-email").fill("typo@example.test")
        self.el("#login-pass").fill(PASSWORD)
        self.el("#login-pass").press("Enter")
        expect(self.el("#login-err")).to_contain_text("邮箱或密码")
        self.assertEqual(self.requests.count("/api/v1/auth/register"), 1)
        self.assertEqual(self.sql("""SELECT count(*) FROM "user" WHERE email='typo@example.test'"""), "0")
        self.click("#auth-register")
        self.el("#login-email").press("Escape")
        expect(self.el("#auth-title")).to_have_text("登录")
        self.assertEqual(self.requests.count("/api/v1/auth/email/send-code"), 1)

    def test_login_create_learn(self):
        self.click("#logout-btn")
        with self.page.expect_response("**/auth/login") as auth:
            self.login()
        self.assertEqual(auth.value.json()["user_id"], self.uid)
        task = self.generate()
        self.generated(task)
        self.page.reload()
        expect(self.el("#sc-learn.on #sents .spk")).to_have_text("駅")
        self.assertEqual(self.page.evaluate("LESSON.lesson.id"), task["lesson_id"])

    def test_resume_running_after_reload(self):
        self.fixture.release.clear()
        count = self.fixture.chats
        task = self.generate()
        self.page.reload()
        expect(self.el("#gen-status-btn")).to_have_text("查看进度")
        with self.page.expect_response("**/generate/poll?id=" + task["task_id"]) as poll:
            self.click("#gen-status-btn")
        self.assertFalse(poll.value.json()["done"])
        self.fixture.release.set()
        self.generated(task)
        self.assertEqual(self.fixture.chats, count + 1)

    def test_resume_completed_after_back(self):
        self.fixture.release.clear()
        task = self.generate()
        self.page.go_back()
        expect(self.el("#sc-create")).to_be_visible()
        self.fixture.release.set()
        self.page.wait_for_function("""async id => (await api('/generate/poll?id='+id)).done""",
                                    arg=task["task_id"], polling=200)
        self.page.go_back()
        expect(self.el("#gen-status-btn")).to_have_text("查看结果")
        self.click("#gen-status-btn")
        self.generated(task)

    def test_invalid_model_output_retries_once(self):
        self.fixture.invalid_once = True
        count = self.fixture.chats
        task = self.generate()
        expect(self.el("#gen-err")).to_contain_text("缺少词")
        path = "/lessons/" + task["lesson_id"]
        self.assertFalse(self.api(path)["materials"])
        self.click("#gen-retry")
        self.generated(task)
        self.assertEqual(self.fixture.chats - count, 2)
        self.assertEqual(self.requests.count("/api/v1/generate/start"), 2)

    def test_transient_poll_failure(self):
        self.page.route("**/generate/poll?*", lambda r: r.fulfill(status=503, json={}), times=1)
        self.generated(self.generate())
        self.assertGreaterEqual(self.requests.count("/api/v1/generate/poll"), 2)
        self.assertEqual(self.requests.count("/api/v1/generate/start"), 1)

    def review(self):
        sentence = self.material()["materials"][0]["sentences"][0]
        self.api("/reviews", dict(sentence_id=sentence["id"], source="manual"))
        self.sql(f"UPDATE review_item SET due_date=CURRENT_DATE-1 WHERE user_id='{self.uid}'")
        self.page.reload()
        self.click("#review-btn")
        self.click("[data-act=rv-reveal]")
        expect(self.el("#rv-detail")).to_be_visible()

    def retry_after_commit(self, path, selector):
        saved = []

        def lose_response(route):
            response = route.fetch(max_redirects=0)
            saved.append((response.status, route.request.headers.get("idempotency-key")))
            route.abort("failed")

        self.page.route(path, lose_response, times=1)
        with self.page.expect_event("dialog"):
            self.click(selector)
        self.dialogs.pop()
        self.assertEqual(saved[0][0], 200)
        self.assertRegex(saved[0][1], r"^[a-f0-9]{32}$")
        expect(self.el(selector)).to_be_enabled()
        # Exceed the server's 2s unkeyed deduplication window.
        self.page.wait_for_timeout(2200)
        with self.page.expect_response(path) as retry:
            self.click(selector)
        self.assertEqual(retry.value.status, 200)
        self.assertEqual(saved[0][1], retry.value.request.headers["idempotency-key"])

    def test_review_response_lost(self):
        self.review()
        self.retry_after_commit("**/reviews/*/result", "[data-act=rv-pass]")
        expect(self.el("#review-content .pass .n")).to_have_text("1")
        self.assertEqual(self.sql(f"SELECT interval_days FROM review_item WHERE user_id='{self.uid}'"), "2")
        self.page.reload()
        expect(self.el("#sc-home")).to_be_visible()
        self.assertEqual(self.api("/reviews/count")["count"], 0)

    def test_review_rejected_before_commit(self):
        self.review()
        self.page.route("**/reviews/*/result", lambda r: r.abort(), times=1)
        with self.page.expect_event("dialog"):
            self.click("[data-act=rv-fail]")
        self.dialogs.pop()
        self.assertEqual(self.api("/reviews/count")["count"], 1)
        self.click("[data-act=rv-fail]")
        expect(self.el("#review-content .fail .n")).to_have_text("1")
        self.assertEqual(self.sql(f"SELECT error_count FROM review_item WHERE user_id='{self.uid}'"), "1")

    def test_word_response_lost_and_practice(self):
        self.lesson()
        self.page.reload()
        expect(self.el("#wordstudy-desc")).to_contain_text("新学 1")
        self.click("#ws-new-btn")
        self.click("[data-act=ws-flip]")
        self.retry_after_commit("**/word-study/*/result", "[data-act=ws-fail]")
        self.click("[data-act=ws-retry-wrong]")
        self.click("[data-act=ws-flip]")
        self.click("[data-act=ws-pass]")
        expect(self.el("#wordstudy-content h2")).to_have_text("错题重测完成")
        self.assertEqual(self.sql(f"SELECT error_count FROM word_review_item WHERE user_id='{self.uid}'"), "1")
        self.assertEqual(self.api("/word-study/status")["fresh"], 0)
        self.assertEqual(sum("/word-study/" in r and r.endswith("/result") for r in self.requests), 2)


    def notebook(self, directory="甲"):
        self.lesson(words=WORDS)
        seed_notebook(self.sql, self.uid)
        self.click("#home-nb-btn")
        self.el("#nbp-list .nm").filter(has_text=directory).click()
        expect(self.el("#nb-words .wordrow")).to_have_count(4 if directory == "甲" else 1)

    def test_directory_quiz(self):
        self.notebook("乙")
        self.click("#nb-test-btn")
        self.el("#ws-front .ws-opt").filter(has_text="天空").click()
        expect(self.el("#ws-back .ws-mark")).to_have_text("答对了")
        self.click("[data-act=ws-next]")
        expect(self.el("#wordstudy-content h2")).to_have_text("目录测试完成")
        self.page.go_back()
        expect(self.el("#sc-notebook.on #nb-words")).to_contain_text("空")
        self.page.reload()
        expect(self.el("#sc-notebook.on #nb-words")).to_contain_text("空")
        self.assertEqual(self.sql(f"""SELECT w.surface FROM word_review_item r JOIN word w
            ON w.id=r.word_id WHERE r.user_id='{self.uid}'"""), "空")

    def test_game_round_persists(self):
        self.notebook()
        self.click("#nb-train-btn")
        expect(self.el("#game-stage-name")).to_contain_text("甲")
        self.el("#game-timed").uncheck()
        with self.page.expect_response("**/game/questions") as questions:
            self.click(".game-start[data-g=listen]")
        items = questions.value.json()["items"]
        self.assertEqual(len(items), 4)
        with self.page.expect_response("**/game/result") as result:
            for q in items:
                self.el("#g-opts").get_by_text(q["answer"], exact=True).click()
                expect(self.el("#game-feedback")).to_contain_text("听对了")
                self.click("#game-next-main")
        self.assertEqual(result.value.json()["today_rounds"], 1)
        self.click("#g-back")
        expect(self.el("#game-today")).to_contain_text("已完成 1 局")
        self.page.reload()
        expect(self.el("#sc-game.on #game-today")).to_contain_text("已完成 1 局")
        self.assertEqual(self.sql(f"SELECT total,correct FROM game_round WHERE user_id='{self.uid}'"), "4|4")

    def test_notebook_history(self):
        self.notebook()
        self.click("#nav-home")
        self.click("#home-nb-btn")
        expect(self.el("#sc-notebook.on #nb-words .wordrow")).to_have_count(4)
        self.click("#nb-tab-mine")
        self.el("#nbp-list .nm").filter(has_text="乙").click()
        expect(self.el("#nb-words")).to_contain_text("空")
        self.history("back")
        expect(self.el("#sc-notebook.on .nb-strip-path")).to_contain_text("甲")
        expect(self.el("#nb-words .wordrow")).to_have_count(4)
        self.history("forward")
        expect(self.el("#sc-notebook.on .nb-strip-path")).to_contain_text("乙")
        expect(self.el("#nb-words .wordrow")).to_have_count(1)
        expect(self.el("#nb-words")).to_contain_text("空")

    def history(self, direction):
        navigate = self.page.go_back if direction == "back" else self.page.go_forward
        navigate()
        expect(self.el("#sc-home")).to_be_visible()
        navigate()

    def test_lesson_history(self):
        a = self.material()
        b = self.material("2026-01-02", 1)
        self.page.reload()
        self.open_history()
        self.click("#nav-home")
        self.open_history("2026-01-02")
        expect(self.el("#sents .spk")).to_have_text("雨")
        for direction, lesson, word in [("back", a, "駅"), ("forward", b, "雨")]:
            self.history(direction)
            expect(self.el("#sc-learn.on #sents .spk")).to_have_text(word)
            self.assertEqual(self.page.evaluate("LESSON.lesson.id"), lesson["lesson"]["id"])
            expect(self.el("#vw-phrases")).to_have_class("on")

    def audio_lesson(self, index):
        self.material(index=index)
        self.page.reload()
        self.open_history()
        self.page.evaluate("""() => {
            window.events = [];
            audioCoordinator.subscribe((audio, type) => {
                window.events.push(type);
                window.observed = audio;
            });
        }""")

    def test_audio_hot_cache(self):
        self.audio_lesson(2)
        before = self.fixture.syntheses
        self.click("#sents .play")
        self.page.wait_for_function("window.observed?.currentTime > 0.1")
        self.page.wait_for_function("events.includes('ended')")
        self.click("#sents .play")
        self.page.wait_for_function("events.filter(e => e==='play').length === 2 && observed.currentTime > 0.1")
        self.assertEqual(self.fixture.syntheses, before + 1)
        self.assertEqual(sum(r.endswith("/file") for r in self.requests), 1)
        self.click("#vw-words")
        self.page.wait_for_function("observed.paused && events.includes('pause')")
        expect(self.el("#sents .wordrow")).to_have_count(1)

    def test_slow_audio_leave(self):
        self.audio_lesson(3)
        s = self.fixture
        s.audio_started.clear()
        s.audio_finished.clear()
        s.audio_release.clear()
        self.addCleanup(s.audio_release.set)
        with self.page.expect_request("**/audio/*/file"):
            self.click("#sents .play")
        # Service Playwright route events while waiting for the S3 GET.
        deadline = time.monotonic() + 5
        while not s.audio_started.is_set() and time.monotonic() < deadline:
            self.page.wait_for_timeout(25)
        self.assertTrue(s.audio_started.is_set())
        with self.page.expect_event("requestfailed", predicate=lambda r: r.url.endswith("/file")):
            self.click("#nav-home")
            expect(self.el("#sc-home")).to_be_visible()
        s.audio_release.set()
        self.assertTrue(s.audio_finished.wait(3))
        self.page.wait_for_function("!document.querySelector('#sents .sent.now')")
        self.page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        self.assertNotIn("play", self.page.evaluate("events"))

    def playlist(self):
        self.notebook()
        self.click("#nb-play-all")
        self.page.wait_for_function("PL && PL.audio.currentTime > 0.1 && !PL.audio.paused")

    def test_playlist_pause_resume_stop(self):
        self.playlist()
        self.click("#nb-now-pause")
        self.page.wait_for_function("PL.paused && PL.audio.paused")
        paused = self.page.evaluate("PL.audio.currentTime")
        self.click("#nb-now-pause")
        self.page.wait_for_function("t => !PL.paused && PL.audio.currentTime > t", arg=paused)
        self.page.evaluate("window.previous = PL.audio")
        self.click("#nb-now-stop")
        self.page.wait_for_function("!PL && previous.paused")
        expect(self.el("#nb-nowbar")).to_be_hidden()

    def test_document_pip(self):
        self.playlist()
        self.check_pip("nb-now-pip", "PL.audio")

    def test_recitation_pip(self):
        self.click("#home-rec-btn")
        self.click("#rec-list .rec-item")
        self.click("#rec-modes [data-mode=listen]")
        self.click("#rec-play")
        self.check_pip("rec-pip", "REC_AUDIO")
        self.assertIn("/api/v1/recitation/lessons/local/audio", self.requests)

    def test_podcast_pip(self):
        self.notebook("第5课")
        self.click("#nb-more-btn")
        self.click("#nb-lpod-btn")
        self.check_pip("lpod-pip", "LPOD.audio")
        self.assertIn("/media/podcast/word-5.mp3", self.requests)

    def test_no_pip_fallback(self):
        self.page.add_init_script("delete window.documentPictureInPicture")
        self.page.reload()
        self.assertFalse(self.page.evaluate("'documentPictureInPicture' in window"))
        self.playlist()
        expect(self.el("#nb-now-pip")).to_be_hidden()
        self.click("#nb-now-pause")
        self.page.wait_for_function("PL.paused && PL.audio.paused")

    def check_pip(self, button, player):
        self.assertTrue(self.page.evaluate("'documentPictureInPicture' in window"))
        self.page.wait_for_function(f"{player}?.currentTime > 0.1 && !{player}.paused")
        self.page.evaluate(f"window.sourceAudio = {player}")
        for action in ("expand", "close"):
            self.click("#" + button)
            self.page.wait_for_function("documentPictureInPicture.window?.document.querySelector('#gp-jp')?.textContent")
            self.assertTrue(self.page.evaluate("PIP_WIN === documentPictureInPicture.window"))
            if action == "expand":
                self.pip_click("play")
                self.page.wait_for_function("sourceAudio.paused")
                if button == "nb-now-pip":
                    expect(self.el("#nb-now-pause")).to_contain_text("继续")
                self.pip_click("play")
                self.page.wait_for_function("!sourceAudio.paused")
            self.pip_click(action)
            self.page.wait_for_function("!PIP_WIN && !documentPictureInPicture.window")
            self.assertEqual(self.page.evaluate("sourceAudio.paused"), action == "close")

    def pip_click(self, action):
        self.page.evaluate("""action => documentPictureInPicture.window.document
            .querySelector('[data-a="'+action+'"]').click()""", action)

