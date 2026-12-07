import importlib.util
import io
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
import zipfile
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("desktop_helper", Path(__file__).with_name("desktop_helper.py"))
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def package(mail, extra=None):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("mail.json", json.dumps(mail))
        archive.writestr("schedule.xlsx", b"excel")
        archive.writestr("schedule.png", b"image")
        archive.writestr("Open-OutlookDraft.ps1", b"untrusted script")
        if extra:
            archive.writestr(*extra)
    return output.getvalue()


class PackageTests(unittest.TestCase):
    def test_extracts_only_referenced_data(self):
        mail = {"displayOnly": True, "excelFileName": "schedule.xlsx", "imageFileNames": ["schedule.png"]}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            helper.unpack_package(package(mail), root)
            self.assertEqual({p.name for p in root.iterdir()}, {"mail.json", "schedule.xlsx", "schedule.png"})

    def test_rejects_send_and_path_escape(self):
        for mail in [
            {"displayOnly": False, "excelFileName": "schedule.xlsx", "imageFileNames": ["schedule.png"]},
            {"displayOnly": True, "excelFileName": "../schedule.xlsx", "imageFileNames": ["schedule.png"]},
        ]:
            with self.subTest(mail=mail), tempfile.TemporaryDirectory() as folder:
                with self.assertRaises(ValueError):
                    helper.unpack_package(package(mail), Path(folder))

    def test_http_origin_and_draft_execution(self):
        server = helper.ThreadingHTTPServer(("127.0.0.1", 0), helper.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        mail = {"displayOnly": True, "excelFileName": "schedule.xlsx", "imageFileNames": ["schedule.png"]}
        try:
            with patch.object(helper.subprocess, "run") as run:
                run.return_value.returncode = 0
                connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                headers = {"Host": "127.0.0.1:47831", "Origin": "https://attacker.example", "Content-Type": "application/zip"}
                connection.request("POST", "/draft", package(mail), headers)
                response = connection.getresponse()
                self.assertEqual(response.status, 403)
                response.read()
                run.assert_not_called()
                headers["Origin"] = "https://dispatch-test1.vercel.app"
                for output, expected in [
                    (b"DISPATCH_ACCOUNT_STATUS=matched\r\n", "matched"),
                    (b"DISPATCH_ACCOUNT_STATUS=unmatched\r\n", "unmatched"),
                    (b"", "unknown"),
                ]:
                    run.return_value.stdout = output
                    connection.request("POST", "/draft", package(mail), headers)
                    response = connection.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.getheader("Access-Control-Allow-Origin"), headers["Origin"])
                    payload = json.loads(response.read())
                    self.assertEqual(payload["accountStatus"], expected)
                    self.assertEqual(payload["helperVersion"], 2)
                self.assertEqual(run.call_count, 3)
                connection.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
