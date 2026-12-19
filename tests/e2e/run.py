"""Run from any directory. No DSN or application secrets are accepted."""
import argparse
import re
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import ExitStack, contextmanager
from pathlib import Path
from urllib.request import build_opener, ProxyHandler

from playwright.sync_api import sync_playwright
from inbox import Inbox
from upstream import TONE, Upstream
from scenarios import Flows, PASSWORD, WORDS, seed_notebook

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BACKEND = ROOT / "backend"
WINDOWS = os.name == "nt"
if WINDOWS:
    os.environ["PATH"] = os.pathsep.join(["G:/TingShuo/go1.24/go/bin",
                                         "G:/TingShuo/pgsql/bin", os.environ["PATH"]])
# Never inherit database, proxy or paid provider settings into the services.
CLEAN = {k: v for k, v in os.environ.items() if k.upper() in {
    "SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "TEMP", "TMP", "TMPDIR",
    "LANG", "LC_ALL", "PATHEXT", "SYSTEMDRIVE"
}}


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def database(tmp, artifacts):
    port = str(free_port())
    data = tmp / "pg"
    password = secrets.token_hex(16)
    pwfile = tmp / "pgpass.txt"
    pwfile.write_text(password + "\n", encoding="ascii")
    env = dict(CLEAN, PGHOST="127.0.0.1", PGPORT=port, PGUSER="postgres",
               PGPASSWORD=password, PGCLIENTENCODING="UTF8", PGCONNECT_TIMEOUT="3")

    def pg(*args):
        subprocess.run(args, env=env, cwd=tmp, check=True)

    pg("initdb", "-D", data, "-U", "postgres", "-A", "scram-sha-256",
       "--pwfile", pwfile, "--no-sync", "--no-locale", "-E", "UTF8")
    ctl = ["pg_ctl", "-D", data, "-w"]
    try:
        pg(*ctl, "-l", artifacts / "postgres.log", "-o",
           f"-h 127.0.0.1 -p {port} -F -c unix_socket_directories= -c log_min_error_statement=panic -c log_error_verbosity=terse", "start")
        pg("createdb", "audit_test")

        def sql(statement):
            return subprocess.check_output(
                ["psql", "-XAtqw", "-v", "ON_ERROR_STOP=1", "-d", "audit_test"],
                input=statement, encoding="utf-8", env=env, cwd=tmp).strip()

        print(f"Private PostgreSQL on 127.0.0.1:{port}", flush=True)
        yield f"postgres://postgres:{password}@127.0.0.1:{port}/audit_test?sslmode=disable", sql
    finally:
        if (data / "postmaster.pid").exists():
            pg(*ctl, "-m", "fast", "stop")


def checks(dsn):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(
        ("PG", "MAIL_", "SMTP_", "OTP_", "AUTH_", "DATABASE_", "LLM_", "AZURE_", "S3_", "DOUBAO_", "NADE_"))}
    env["TINGSHUO_TEST_DB"] = dsn
    result = subprocess.run(["go", "test", "-count=1", "-json", "./..."], cwd=BACKEND,
                            stdout=subprocess.PIPE, encoding="utf-8", env=env)
    module = "github.com/greatgeek/TingShuo/backend/cmd/"
    required = {(module + "server", "TestLocalPostgres"), (module + "migrate", "TestAtomicRegistration")}
    required.add(("github.com/greatgeek/TingShuo/backend/internal/auth", "TestEmailPostgres"))
    passed = 0
    for line in result.stdout.splitlines():
        event = json.loads(line)
        if event["Action"] == "pass" and event.get("Test"):
            required.discard((event["Package"], event["Test"]))
            passed += "/" not in event["Test"]
        if result.returncode or not event.get("Test") or event["Test"].startswith(
                ("TestLocalPostgres", "TestAtomicRegistration")):
            print(event.get("Output", ""), end="")
    result.check_returncode()
    if required:
        raise RuntimeError(f"Missing passing PostgreSQL tests: {required}")
    print(f"Go: {passed} top-level tests passed", flush=True)
    files = sorted((ROOT / "web/tests").glob("*.test.js"))
    if not files:
        raise RuntimeError("No Node test files")
    subprocess.run(["node", "--test", *files], cwd=ROOT, check=True)


def build(tmp, name):
    binary = tmp / (name + (".exe" if WINDOWS else ""))
    args = ["-tags=e2e"] if name == "server" else []
    subprocess.run(["go", "build", *args, "-o", binary, "./cmd/" + name],
                   cwd=BACKEND, check=True)
    return binary


@contextmanager
def server(tmp, artifacts, dsn, sql, manual=False):
    work = tmp / "app"
    work.mkdir()
    shutil.copytree(BACKEND / "migrations", work / "migrations")
    shutil.copytree(ROOT / "web", tmp / "web", ignore=shutil.ignore_patterns("media", "tests"))
    media = tmp / "media"
    (media / "podcast").mkdir(parents=True)
    # The raw fixture contains only MP3 frames. Manual mode supplies >30 minutes.
    (media / "podcast/word-5.mp3").write_bytes(TONE * (500 if manual else 1))
    env = dict(CLEAN, DATABASE_URL=dsn, JWT_SECRET=secrets.token_hex(32),
               MEDIA_DIR=str(media), S3_ACCESS_KEY="local", S3_SECRET_KEY="local-only",
               S3_BUCKET_AUDIO="audio", S3_BUCKET_RECORDING="recording", DEV_PROXY="false",
               AZURE_SPEECH_KEY="local", AZURE_SPEECH_REGION="e2e", LLM_API_KEY="local",
               LLM_MODEL="fixture", HTTP_PROXY="http://127.0.0.1:1",
               HTTPS_PROXY="http://127.0.0.1:1", NO_PROXY="127.0.0.1")
    migrate = build(tmp, "migrate")
    with (artifacts / "migrate.log").open("w") as log:
        for cmd in ["up", "check"]:
            subprocess.run([migrate, cmd], cwd=work, env=env, check=True, stdout=log, stderr=log)
    if sql("SELECT version FROM schema_migrations ORDER BY version").split() != list(map(str, range(1, 48))):
        raise RuntimeError("Expected migrations 1..47")
    print("Migrations 1..47 verified", flush=True)
    sql("""
        INSERT INTO recitation_lesson(id, lesson_no, title, audio_key, duration_ms)
            VALUES ('local', 5, '駅', 'lesson', 4000);
        INSERT INTO recitation_line(id, lesson_id, line_no, start_ms, end_ms, text, translation)
            VALUES ('line', 'local', 1, 0, 3950, '駅に行く', '去车站');
    """)
    binary = build(tmp, "server")
    with ExitStack() as stack:
        log = stack.enter_context((artifacts / "server.log").open("w"))
        fixture = Upstream(stack.enter_context((artifacts / "upstream.log").open("w")))
        stack.callback(fixture.server_close)
        thread = threading.Thread(target=fixture.serve_forever, daemon=True)
        thread.start()
        stack.callback(thread.join)
        stack.callback(fixture.shutdown)
        fixture.inbox = Inbox(work)
        stack.callback(fixture.inbox.server_close)
        stack.callback(fixture.inbox.shutdown)
        env.update(APP_ENV="test", AUTH_RATE_KEY=secrets.token_hex(32), OTP_HMAC_KEY=secrets.token_hex(32),
                   MAIL_SEND_ENABLED="true", SMTP_HOST="127.0.0.1",
                   SMTP_PORT=str(fixture.inbox.server_address[1]), SMTP_PASSWORD=secrets.token_hex(32))
        addr = f"127.0.0.1:{free_port()}"
        env.update(LLM_BASE_URL=fixture.url, S3_ENDPOINT=fixture.url, LISTEN_ADDR=addr)
        proc = stack.enter_context(subprocess.Popen([binary], env=env, cwd=work, stdout=log, stderr=log))
        stack.callback(proc.terminate)
        base = "http://" + addr
        opener = build_opener(ProxyHandler({}))
        for _ in range(100):
            if proc.poll() is not None:
                raise RuntimeError("Server exited. See server.log")
            try:
                with opener.open(base + "/healthz", timeout=1) as r:
                    if json.load(r)["status"] == "ok":
                        break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Server did not become healthy")
        print(f"Go server {base} (PID {proc.pid})", flush=True)
        yield base, fixture


def manual_session(pw, base, sql, inbox):
    client = pw.request.new_context(base_url=base, fail_on_status_code=True)
    try:
        email = "manual@example.test"
        client.post("/api/v1/auth/email/send-code", data=dict(email=email, purpose="register"))
        user = client.post("/api/v1/auth/register", data=dict(email=email, code=inbox.take(email), password=PASSWORD)).json()
        client.post("/api/v1/lessons", headers={"Authorization": "Bearer " + user["access_token"]},
                    data=dict(lesson_date="2026-01-01", words=WORDS))
        seed_notebook(sql, user["user_id"])
        print(f"Manual regression: {base} (local fixture in scenarios.py)", flush=True)
        input("Press Enter to stop and discard the private cluster. ")
    finally:
        client.dispose()


def redact(value):
    value = re.sub(r"[\w.+-]+@[\w.-]+", "[address]", value)
    value = re.sub(r"\b\d{6}\b|eyJ[\w.-]{30,}", "[private]", value)
    return re.sub(r"(?im)^.*(?:fill\(|textbox .*: |password\s*[:=]).*$", "[private]", value)


class SafeReport:
    def __init__(self, file):
        self.file = file

    def write(self, value):
        return self.file.write(redact(value))

    def flush(self):
        self.file.flush()


def main():
    args = argparse.ArgumentParser()
    mode = args.add_mutually_exclusive_group()
    mode.add_argument("--all", action="store_true", help="also run Go integration and Node tests")
    mode.add_argument("--manual", action="store_true", help="hold a seeded loopback server until Enter")
    args.add_argument("cases", nargs="*", help="optional test method names")
    options = args.parse_args()
    if options.cases and (options.all or options.manual):
        args.error("case filters cannot be combined with --all or --manual")
    artifacts = HERE / "artifacts" / time.strftime("%Y%m%d-%H%M%S")
    artifacts.mkdir(parents=True)
    print("Logs:", artifacts, flush=True)
    with tempfile.TemporaryDirectory(prefix="tingshuo-") as directory, ExitStack() as stack:
        tmp = Path(directory)
        dsn, sql = stack.enter_context(database(tmp, artifacts))
        if options.all:
            checks(dsn)
        base, fixture = stack.enter_context(server(tmp, artifacts, dsn, sql, options.manual))
        pw = stack.enter_context(sync_playwright())
        if options.manual:
            manual_session(pw, base, sql, fixture.inbox)
            return 0
        Flows.browser = pw.chromium.launch(channel="chrome" if WINDOWS else "chromium",
                                           args=["--no-proxy-server", "--disable-background-networking"])
        stack.callback(Flows.browser.close)
        Flows.base, Flows.fixture, Flows.sql, Flows.artifacts = base, fixture, staticmethod(sql), artifacts
        suite = (unittest.TestSuite(Flows(name) for name in options.cases) if options.cases
                 else unittest.defaultTestLoader.loadTestsFromTestCase(Flows))
        if not options.cases and suite.countTestCases() < 19:
            raise RuntimeError("Missing E2E scenarios")
        with (artifacts / "results.log").open("w", encoding="utf-8") as report:
            result = unittest.TextTestRunner(stream=SafeReport(report), verbosity=2).run(suite)
        print((artifacts / "results.log").read_text(encoding="utf-8"), flush=True)
        if result.skipped or not result.wasSuccessful():
            return 1
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="backslashreplace")
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    sys.exit(main())
