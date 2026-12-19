"""Loopback-only implicit TLS inbox. No transcripts or persistent messages."""
import queue
import re
import socketserver
import ssl
import subprocess
import threading
from collections import defaultdict
from email import policy
from email.parser import BytesParser


class Session(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(8)
        self.wfile.write(b"220 localhost\r\n")
        recipient = None
        for line in self.rfile:
            verb = line.split(b" ", 1)[0].strip()
            if verb == b"EHLO":
                reply = b"250-localhost\r\n250 AUTH PLAIN"
            elif verb == b"AUTH":
                reply = b"235 accepted"
            elif verb == b"MAIL":
                reply = b"250 ok"
            elif verb == b"RCPT":
                recipient = line.split(b"<")[1].split(b">")[0].decode()
                reply = b"250 ok" if recipient.endswith("@example.test") else b"550 rejected"
            elif verb == b"DATA" and recipient:
                self.wfile.write(b"354 ready\r\n")
                data = b"".join(iter(self.rfile.readline, b".\r\n")) if False else bytearray()
                for part in self.rfile:
                    if part == b".\r\n":
                        break
                    data.extend(part)
                msg = BytesParser(policy=policy.default).parsebytes(bytes(data))
                body = msg.get_body(("plain",)).get_content()
                assert msg.get_body(("html",)) and msg["Reply-To"] == "tingshuosite@163.com"
                match = re.search(r"验证码为 (\d{6})", body)
                if match:
                    self.server.codes[recipient].put(match[1])
                elif "所有设备需重新登录" in body:
                    self.server.changed[recipient].set()
                else:
                    raise ValueError("unexpected template")
                reply = b"250 queued"
            else:
                return
            self.wfile.write(reply + b"\r\n")


class Inbox(socketserver.ThreadingTCPServer):
    def __init__(self, work):
        (work / "fixture.cnf").write_text(
            "[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n"
            "[dn]\nCN=localhost\n[ext]\nsubjectAltName=IP:127.0.0.1\n", encoding="ascii")
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-days", "1", "-keyout", "fixture.key", "-out", "fixture.crt",
                        "-config", "fixture.cnf"], cwd=work, check=True, stderr=subprocess.DEVNULL)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(work / "fixture.crt", work / "fixture.key")
        self.codes = defaultdict(queue.Queue)
        self.changed = defaultdict(threading.Event)
        super().__init__(("127.0.0.1", 0), Session)
        self.socket = tls.wrap_socket(self.socket, server_side=True)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def take(self, email):
        return self.codes[email].get(timeout=8)
