import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("setup_app", Path(__file__).with_name("setup_app.py"))
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


class SetupTests(unittest.TestCase):
    def test_install_reports_failure(self):
        with patch.object(setup.subprocess, "run") as run:
            run.return_value.returncode = 1
            with self.assertRaises(RuntimeError):
                setup.install()

    def test_install_passes_packaged_source(self):
        with patch.object(setup.subprocess, "run") as run:
            run.return_value.returncode = 0
            setup.install()
            args = run.call_args.args[0]
            self.assertEqual(args[args.index("-Source") + 1], str(setup.ROOT))
            self.assertEqual(args[args.index("-File") + 1], str(setup.ROOT / "install-exe.ps1"))


if __name__ == "__main__":
    unittest.main()
