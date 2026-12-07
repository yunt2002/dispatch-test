"""Local Outlook draft bridge. Accepts data only from the configured dispatch site."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ORIGINS = {"https://dispatch-test1.vercel.app", "http://localhost:3000"}
MAX_BYTES = 40 * 1024 * 1024
ROOT = Path(__file__).resolve().parent
LOCK = threading.Lock()
HELPER_VERSION = 2


def unpack_package(data, directory):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 30 or sum(entry.file_size for entry in entries) > MAX_BYTES:
            raise ValueError("패키지가 너무 큽니다.")
        names = [entry.filename for entry in entries]
        if len(names) != len(set(names)) or "mail.json" not in names:
            raise ValueError("메일 정보가 없거나 중복되었습니다.")
        mail = json.loads(archive.read("mail.json").decode("utf-8-sig"))
        if not isinstance(mail, dict) or mail.get("displayOnly") is not True:
            raise ValueError("초안 전용 메일만 열 수 있습니다.")
        excel = mail.get("excelFileName")
        images = mail.get("imageFileNames")
        if not isinstance(excel, str) or not excel.lower().endswith(".xlsx"):
            raise ValueError("엑셀 파일 정보가 올바르지 않습니다.")
        if not isinstance(images, list) or not images or len(images) > 21:
            raise ValueError("일정표 사진 정보가 올바르지 않습니다.")
        required = [excel, *images]
        if len(set(required)) != len(required):
            raise ValueError("첨부 파일이 중복되었습니다.")
        for name in required:
            if (not isinstance(name, str) or not name or name in (".", "..")
                    or "/" in name or "\\" in name or ":" in name
                    or name not in names):
                raise ValueError("첨부 파일 이름이 올바르지 않습니다.")
        if any(not name.lower().endswith(".png") for name in images):
            raise ValueError("일정표 사진 형식이 올바르지 않습니다.")
        for name in required:
            (directory / name).write_bytes(archive.read(name))
        (directory / "mail.json").write_text(json.dumps(mail, ensure_ascii=False), encoding="utf-8")
    return directory / "mail.json"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def allowed(self):
        return (self.headers.get("Origin") in ORIGINS
                and self.headers.get("Host") == "127.0.0.1:47831")

    def respond(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Vary", "Origin")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        if not self.allowed():
            return self.respond(403, {"error": "허용되지 않은 웹 주소입니다."})
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def do_GET(self):
        if self.path != "/health" or self.headers.get("Host") != "127.0.0.1:47831":
            return self.respond(404, {"error": "Not found"})
        self.respond(200, {"helperVersion": HELPER_VERSION})

    def do_POST(self):
        if not self.allowed() or self.path != "/draft":
            return self.respond(403, {"error": "허용되지 않은 요청입니다."})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size <= 0 or size > MAX_BYTES or self.headers.get_content_type() != "application/zip":
                return self.respond(400, {"error": "패키지 크기 또는 형식이 올바르지 않습니다."})
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("패키지를 끝까지 받지 못했습니다.")
            if not LOCK.acquire(blocking=False):
                return self.respond(409, {"error": "다른 초안을 준비 중입니다."})
            try:
                with tempfile.TemporaryDirectory(prefix="dispatch-mail-") as tmp:
                    path = unpack_package(data, Path(tmp))
                    env = {**os.environ, "DISPATCH_OUTLOOK_NO_PAUSE": "1"}
                    result = subprocess.run(
                        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                         str(ROOT / "Open-OutlookDraft.ps1"), "-PackagePath", str(path)],
                        env=env, capture_output=True, timeout=90,
                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    )
                    if result.returncode:
                        raise RuntimeError("Outlook 초안을 열지 못했습니다. 클래식 Outlook 실행 및 로그인 상태를 확인하세요.")
            finally:
                LOCK.release()
            output = result.stdout or b""
            if b"DISPATCH_ACCOUNT_STATUS=matched" in output:
                account_status = "matched"
            elif b"DISPATCH_ACCOUNT_STATUS=unmatched" in output:
                account_status = "unmatched"
            else:
                account_status = "unknown"
            self.respond(200, {"ok": True, "helperVersion": HELPER_VERSION, "accountStatus": account_status})
        except (ValueError, zipfile.BadZipFile, UnicodeError, json.JSONDecodeError) as exc:
            self.respond(400, {"error": str(exc) or "패키지를 읽지 못했습니다."})
        except Exception:
            self.respond(500, {"error": "Outlook 초안을 열지 못했습니다. 도우미와 Outlook 실행 상태를 확인하세요."})


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        if not (ROOT / "Open-OutlookDraft.ps1").is_file():
            raise SystemExit(1)
        raise SystemExit(0)
    ThreadingHTTPServer(("127.0.0.1", 47831), Handler).serve_forever()
