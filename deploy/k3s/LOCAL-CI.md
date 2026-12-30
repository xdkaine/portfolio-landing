# Local CI/CD

Verified 23 October 2026. GitHub provides source, scheduling and job logs/status. Builds, regression tests and deployment run on the dedicated VM runner through the shared single-build queue. Immutable packages remain on NFS; temporary image/context and verified-import staging use guarded `/var/lib/k3s-ci-staging`. Other caches/workspaces have separately managed mounts.

`main` deploys `https://phao.dev` in `portfolio`. The `dev` branch's separate pipeline deploys `https://portfolio-dev.devops.home.phao.dev` in `dev-portfolio`. Development is private and uses separate data and credentials. Other manual branches validate only. On those branches, manual runs build and inspect both final images and retain browser reports. Clear `skip_validation_export` to also retain the two image archives and checksums on NFS. The setting has no effect on `main` or `dev`.

The shared root-owned consumer validates current branch head, checksums, image identity and revision, then calls the installed production or private-dev helper. GitHub Releases/GHCR are not this delivery path; the old `portfolio-pull.timer` is disabled.

Each CI attempt gives its test stack a fresh Compose project name. Playwright database fixtures require that name in PORTFOLIO_CI_PROJECT. Cleanup stops only that project and its disposable volumes. It checks the project and service labels before removing either generated image tag without force. Release tags, other jobs, dependencies and caches stay outside test cleanup. The submission log includes the original request ID for matching the deployment receipt.

Database backups, bounded migration Jobs, retained image rollback and health/revision checks remain required. App rollback does not undo migrations. Root-owned helpers and required mounts are administrator-managed; repository pushes cannot replace them. Failed deployments require review. See [the deployment guide](README.md).
