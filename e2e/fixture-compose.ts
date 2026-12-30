// Refuse to run SQL or seed operations against an ambient Compose project.
export function fixtureCompose() {
  const project = process.env.PORTFOLIO_CI_PROJECT;
  if (!project || !/^portfolio-ci-[0-9a-f]{32}$/.test(project)) {
    throw new Error("Missing disposable Portfolio CI project.");
  }
  return ["compose", "-p", project, "-f", "docker-compose.test.yml"];
}
