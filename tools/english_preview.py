"""Local-only English preview. Run from repo root with python tools/english_preview.py."""
import getpass
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parents[1]
GO = Path('G:/TingShuo/go1.24/go/bin/go.exe')
PG = Path('G:/TingShuo/pgsql/bin/psql.exe')
DB = 'ts_english_sandbox47'


def environment():
    settings = {}
    for line in (ROOT / 'backend/.env.dev').read_text(encoding='utf-8-sig').splitlines():
        key, _, val = line.partition('=')
        settings[key.strip()] = val.strip().strip('"')
    url = urlsplit(settings['DATABASE_URL'])
    if url.hostname not in ('localhost', '127.0.0.1'):
        raise RuntimeError('Local PostgreSQL required')
    ref = Path(tempfile.gettempdir())/'ts-english-unit33'
    available = all((ref/f'B{i}.mp3').is_file() for i in (59,60))
    return dict(os.environ, TS_UNIT33_PREVIEW=str(ref) if available else '', PGHOST='127.0.0.1', PGPORT=str(url.port or 5432),
                PGUSER=unquote(url.username), PGPASSWORD=unquote(url.password or ''), PGDATABASE=DB,
                DATABASE_URL=f'postgres://{url.netloc}/{DB}?sslmode=disable',
                APP_ENV='test', AUTH_RATE_KEY=secrets.token_hex(32), JWT_SECRET=secrets.token_hex(32),
                LISTEN_ADDR='127.0.0.1:8092', MAIL_SEND_ENABLED='false', DEV_PROXY='false')


def sql(env, query):
    return subprocess.run([PG, '-X', '-w', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=query, text=True,
                          capture_output=True, env=env, check=True).stdout.strip()


def account(env, email, password):
    # Password is passed on stdin only, never logged or stored in the repository.
    values = [s.encode().hex() for s in (email, password)]
    sql(env, f"""
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    INSERT INTO "user"(id,email,password_hash,email_verified_at)
      VALUES (gen_random_uuid()::text,convert_from(decode('{values[0]}','hex'),'UTF8'),
        crypt(convert_from(decode('{values[1]}','hex'),'UTF8'),gen_salt('bf',10)),now())
      ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,
      auth_version="user".auth_version+1;
    """)


def prepare(env):
    if not sql(dict(env, PGDATABASE='postgres'), f"SELECT 1 FROM pg_database WHERE datname='{DB}'"):
        sql(dict(env, PGDATABASE='postgres'), 'CREATE DATABASE '+DB)
    for cmd in (['run','./cmd/migrate','up'], ['build','-o',binary(),'./cmd/server']):
        subprocess.run([GO,*cmd],cwd=ROOT/'backend',env=env,check=True)


def binary():
    return str(Path(tempfile.gettempdir())/'tingshuo-en-8092.exe')


if __name__ == '__main__':
    env = environment()
    prepare(env)
    password = getpass.getpass('Set local password for preview@example.test (15-72 bytes): ')
    if not 15 <= len(password.encode()) <= 72:
        raise SystemExit('Use 15-72 bytes')
    account(env, 'preview@example.test',password)
    print('http://127.0.0.1:8092/   preview@example.test',flush=True)
    subprocess.run([binary()],cwd=ROOT/'backend',env=env,check=True)
