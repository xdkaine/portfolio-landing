"""Exercise the actual driver without Docker, a shared lock or a live outbox."""
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

import dev_queue as queue


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        self.target = Path("/srv/ci-artifacts/portfolio/releases/dev") / self.sha
        self.env = dict(GITHUB_REF="refs/heads/dev", GITHUB_REF_NAME="dev",
                        GITHUB_REPOSITORY="xdkaine/portfolio-landing", LOCAL_CI_KEY="portfolio",
                        GITHUB_SHA=self.sha)
        self.calls = []

    def invoke(self, fail=None, pending=False, revision=None, target=None, head=None):
        def record(cmd, check):
            self.assertTrue(check)
            self.calls.append(cmd)
            if cmd[-1] == fail:
                raise subprocess.CalledProcessError(1, cmd)

        data = {"revision": revision or self.sha, "branch": "dev"}
        with (patch.dict(os.environ, self.env, clear=True),
              patch("os.path.lexists", return_value=pending),
              patch("os.umask"), patch("time.sleep") as pause,
              patch("subprocess.check_output", return_value=head or self.sha),
              patch("subprocess.run", side_effect=record),
              patch.object(Path, "is_symlink", return_value=True),
              patch.object(Path, "resolve", return_value=target or self.target),
              patch.object(Path, "read_text", return_value=json.dumps(data))):
            queue.main()
            self.assertEqual(pause.call_count, 2)

    def test_only_submission_is_outside_the_slot(self):
        self.invoke()
        stages = [[queue.WRAPPER, "python3", queue.ROOT + "local-ci.py", "--stage", name]
                  for name in ("install", "checks", "release")]
        self.assertEqual(self.calls, stages + [["python3", queue.ROOT + "submit-local.py"]])

    def test_failure_stops_the_job(self):
        for index, stage in enumerate(queue.STAGES):
            self.calls.clear()
            with self.assertRaises(subprocess.CalledProcessError):
                self.invoke(fail=stage)
            self.assertEqual(len(self.calls), index + 1)
        with self.assertRaises(subprocess.CalledProcessError):
            self.invoke(fail=queue.ROOT + "submit-local.py")

    def test_no_wrong_checkout_or_pending_request(self):
        for case in (dict(head="b" * 40), dict(pending=True)):
            with self.assertRaises(RuntimeError):
                self.invoke(**case)
        self.assertFalse(self.calls)

    def test_no_stale_package(self):
        for case in (dict(revision="c" * 40), dict(target=self.target.parent)):
            self.calls.clear()
            with self.assertRaises(RuntimeError):
                self.invoke(**case)
            self.assertEqual(len(self.calls), 3)

    def test_dev_only(self):
        with patch.dict(os.environ, self.env, clear=True):
            with self.assertRaises(ValueError):
                queue.stage_name(["--stage", "submit"])
        for key in ("GITHUB_REF", "GITHUB_REF_NAME", "GITHUB_REPOSITORY", "LOCAL_CI_KEY", "GITHUB_SHA"):
            with self.subTest(key=key), patch.dict(self.env, {key: "main"}):
                with self.assertRaises(ValueError):
                    self.invoke()
        self.assertFalse(self.calls)


if __name__ == "__main__":
    unittest.main()
