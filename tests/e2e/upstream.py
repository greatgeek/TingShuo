"""Loopback-only Azure, streaming chat and the S3 operations used by MinIO Go."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TONE = Path(__file__).with_name("tone.mp3").read_bytes()


def phrases(word="駅", text="駅に行く"):
    sentence = dict(id="s1", speaker=word, text=text, translation="去车站", sort_order=1)
    return dict(materials=[dict(id="p", type="phrases", sentences=[sentence])],
                word_occurrence={word: ["s1"]})


class Upstream(ThreadingHTTPServer):
    def __init__(self, log):
        super().__init__(("127.0.0.1", 0), Handler)
        self.log = log
        self.objects = {"/audio/lesson.mp3": TONE}
        self.release = threading.Event()
        self.release.set()
        self.audio_started = threading.Event()
        self.audio_finished = threading.Event()
        self.audio_release = threading.Event()
        self.audio_release.set()
        self.chats = 0
        self.invalid_once = False
        self.syntheses = 0
        self.url = f"http://127.0.0.1:{self.server_port}"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(fmt % args, file=self.server.log, flush=True)

    def reply(self, data=b"", mime="audio/mpeg", status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Last-Modified", self.date_time_string())
        self.send_header("ETag", '"0123456789abcdef0123456789abcdef"')
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if query.startswith("location"):
            return self.reply(b"<LocationConstraint>us-east-1</LocationConstraint>", "application/xml")
        if path.rstrip("/") in ("/audio", "/recording"):
            return self.reply()
        if path not in self.server.objects:
            return self.send_error(404)
        if self.command == "GET" and not self.server.audio_release.is_set():
            self.server.audio_started.set()
            try:
                if not self.server.audio_release.wait(15):
                    return self.send_error(504)
                self.reply(self.server.objects[path])
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass  # The Go client can abort when the browser leaves the screen.
            finally:
                self.server.audio_finished.set()
            return
        self.reply(self.server.objects[path])

    def do_PUT(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        # MinIO signs the body in AWS chunks. The only upload here is one small MP3.
        if self.headers.get("X-Amz-Decoded-Content-Length"):
            raw = raw.split(b"\r\n", 1)[1][:int(self.headers["X-Amz-Decoded-Content-Length"])]
        if raw != TONE:
            return self.send_error(400, "unexpected MP3 payload")
        self.server.objects[self.path.split("?")[0]] = raw
        self.reply()

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        s = self.server
        if self.path == "/cognitiveservices/v1" and b"<speak" in body:
            s.syntheses += 1
            return self.reply(TONE)
        if self.path != "/chat/completions":
            return self.send_error(400)
        if not json.loads(body).get("stream"):
            # The first word in the playlist triggers a background collocation request.
            items = [dict(text=t, reading=r, zh=z) for t, r, z in [
                ("駅を出る", "えきをでる", "出站"), ("駅を探す", "えきをさがす", "找车站"),
                ("駅に行く", "えきにいく", "去车站"), ("駅で待つ", "えきでまつ", "在车站等"),
                ("駅の前", "えきのまえ", "车站前面")]]
            content = json.dumps({"items": [{"id": 1, "phrases": items}]})
            return self.reply(json.dumps({"choices": [{"message": {"content": content}}]}).encode(),
                              "application/json")
        s.chats += 1
        if not s.release.wait(30):
            return self.send_error(504)
        content = {} if s.invalid_once else phrases()
        s.invalid_once = False
        event = {"choices": [{"delta": {"content": json.dumps(content, ensure_ascii=False)}}]}
        self.reply(f"data: {json.dumps(event)}\n\ndata: [DONE]\n\n".encode(), "text/event-stream")
