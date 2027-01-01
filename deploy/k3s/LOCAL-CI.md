# Local CI/CD

Verified 23 October 2026. GitHub provides source, scheduling and job logs/status. Builds, regression tests and deployment run on the dedicated VM runner through the shared single-build queue. Immutable packages remain on NFS; temporary image/context and verified-import staging use guarded `/var/lib/k3s-ci-staging`. Other caches/workspaces have separately managed mounts.

`main` deploys `https://phao.dev` in `portfolio`. The `dev` branch's separate pipeline deploys `https://portfolio-dev.devops.home.phao.dev` in `dev-portfolio`. Development is private and uses separate data and credentials. Other manual branches validate only.

The shared root-owned consumer validates current branch head, checksums, image identity and revision, then calls the installed production or private-dev helper. GitHub Releases/GHCR are not this delivery path; the old `portfolio-pull.timer` is disabled.

Each CI attempt gives its test stack a fresh Compose project name. Playwright database fixtures require that name in PORTFOLIO_CI_PROJECT. Cleanup stops only that project and its disposable volumes. It checks the project and service labels before removing either generated image tag without force. Release tags, other jobs, dependencies and caches stay outside test cleanup. The submission log includes the original request ID for matching the deployment receipt.

Database backups, bounded migration Jobs, retained image rollback and health/revision checks remain required. App rollback does not undo migrations. Root-owned helpers and required mounts are administrator-managed; repository pushes cannot replace them. Failed deployments require review. See [the deployment guide](README.md).

## Browser provisioning

Both CI paths defer the Playwright package's browser download during `npm ci`.
The browser stage installs Chromium Headless Shell and FFmpeg into the existing
project cache with `npx playwright install --only-shell chromium`. Both Playwright
projects use the default headless Chromium launcher. If a project needs headed
Chrome or a browser channel, update the install command in the same change.
Local developer installs and snapshot tooling keep their existing defaults.

## Dev build scheduling

Keep one runner per project. The dev job stays on that runner through receipt
verification. It calls the installed dev wrapper separately for dependency installation,
checks and the release. Each acquisition repeats the branch, disk and mount
guards. The release keeps the disposable stack, browser tests, image build,
smoke checks where applicable, export and teardown in one slot. A failed stage
prevents submission. No worker, service or host policy changes are needed.

Publication checks the project alias, checkout revision and pending outbox.
The existing submitter waits for the matching request and revision outside
the build lock. The deployer retains its own lock, backups and rollback.
Other projects can build during that wait. Jobs sharing this runner still wait,
and a queued build can only enter at a stage boundary. Linux flock does not
guarantee priority. Do not add a second runner using the same release alias.

For the first dev rollout record stage acquisition times, the original request
ID, verified receipt, serving revision, readiness and production health. Check
storage pressure during any overlap. To roll back, let pending work finish
and revert this change on dev. Never resubmit an unresolved request.
