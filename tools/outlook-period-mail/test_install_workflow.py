import json
from pathlib import Path
import subprocess
import tempfile
import unittest


class InstallerWorkflowTests(unittest.TestCase):
    def run_workflow(self, mode):
        with tempfile.TemporaryDirectory() as tmp:
            progress = Path(tmp) / "progress.json"
            script = Path(__file__).with_name("test-workflow-mock.ps1")
            result = subprocess.run(
                ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script),
                 "-ProgressPath", str(progress), "-Mode", mode], capture_output=True, timeout=20,
            )
            status = json.loads(progress.read_text(encoding="utf-8-sig"))
            calls_path = Path(str(progress) + ".calls")
            calls = calls_path.read_text().splitlines() if calls_path.exists() else []
            return result, status, calls

    def test_existing_python_skips_download(self):
        result, status, calls = self.run_workflow("existing")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(status["stage"], "complete")
        self.assertNotIn("python-install", calls)
        self.assertIn("helper-install", calls)

    def test_missing_python_is_installed_before_helper(self):
        result, status, calls = self.run_workflow("missing")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(status["stage"], "complete")
        self.assertLess(calls.index("python-install"), calls.index("helper-install"))

    def test_failed_python_install_stops_helper(self):
        result, status, calls = self.run_workflow("failure")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(status["stage"], "error")
        self.assertEqual(status["code"], "python-failed")
        self.assertEqual(status["failedStage"], "python-download")
        self.assertNotIn("helper-install", calls)


if __name__ == "__main__":
    unittest.main()
