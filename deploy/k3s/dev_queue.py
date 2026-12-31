"""Give waiting builds a turn between bounded dev stages on the same runner."""
import json
import os
from pathlib import Path
import re
import subprocess
import time

WRAPPER = "/usr/local/bin/k3s-dev-ci-job"
STAGES = ("install", "checks", "release")
ROOT = "deploy/k3s/"


def validate_dev():
    if (os.environ.get("GITHUB_REF") != "refs/heads/dev"
            or os.environ.get("GITHUB_REF_NAME") != "dev"
            or os.environ.get("GITHUB_REPOSITORY") != "xdkaine/portfolio-landing"
            or os.environ.get("LOCAL_CI_KEY") != "portfolio"
            or not re.fullmatch(r"[0-9a-f]{40}", os.environ.get("GITHUB_SHA", ""))):
        raise ValueError("Unexpected dev build target")
    # The local deployer reads the per-project release alias. Never redirect
    # it while the previous attempt still has a pending request.
    if os.path.lexists(Path.home() / "outbox" / "ready.json"):
        raise RuntimeError("Earlier deployment is pending")


def stage_name(args):
    validate_dev()
    if len(args) != 2 or args[0] != "--stage" or args[1] not in STAGES:
        raise ValueError("Unknown dev stage")
    return args[1]


def main():
    validate_dev()
    revision = os.environ["GITHUB_SHA"]
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if head != revision:
        raise RuntimeError("Checkout differs from the requested revision")
    for index, stage in enumerate(STAGES):
        # flock is not FIFO. Give sleeping contenders time to wake up before
        # we try to reacquire the slot. Never sleep while holding the lock.
        if index:
            time.sleep(0.25)
        print(f"Queueing dev stage {stage}", flush=True)
        subprocess.run([WRAPPER, "python3", ROOT + "local-ci.py", "--stage", stage], check=True)

    # Only publication and receipt polling may run outside the build lock.
    # Keep this Actions job (including its runner and workspace) until verified.
    validate_dev()
    target = Path("/srv/ci-artifacts/portfolio/releases/dev") / revision
    for link in (Path("release"), Path("/srv/ci-artifacts/portfolio/release")):
        if not link.is_symlink() or link.resolve(strict=True) != target:
            raise RuntimeError("Unexpected release directory")
    descriptor = json.loads((target / "release.json").read_text())
    if descriptor.get("branch") != "dev" or descriptor.get("revision") != revision:
        raise RuntimeError("Unexpected release descriptor")
    os.umask(0o022)
    subprocess.run(["python3", ROOT + "submit-local.py"], check=True)


if __name__ == "__main__":
    main()
