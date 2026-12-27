Landing/Portfolio Site for my Projects :D

## Deployment

Production runs on K3s at [phao.dev](https://phao.dev). See [docs/deployment.md](docs/deployment.md) for the current delivery process, persistent storage, and recovery instructions. The original TrueNAS Docker Compose stack is stopped and retained as a migration recovery copy.

## Checking changes on a small Linux host

With dependencies installed, use `npm run verify:constrained` instead of starting tests, lint and a production build in parallel. It runs those three commands in order and stops on failure. It needs a systemd user manager, cgroup v2 CPU and memory delegation, and `taskset`. Only one invocation per user can run at once. Unrelated commands outside this wrapper are unaffected.

The process tree gets one logical CPU, no swap and up to 2 GiB of memory. The wrapper subtracts 768 MiB from available memory and declines to start with less than 896 MiB left for the job. These are conservative starting limits. Larger builds can hit the limit. Treat any failure as incomplete verification and finish on a larger runner. Normal CI, database and browser checks still apply.

Run `sh scripts/test-verify-constrained.sh` to check the guard with a stand-in for npm.
