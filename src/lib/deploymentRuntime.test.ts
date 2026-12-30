import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const dockerfile = readFileSync(path.join(process.cwd(), "Dockerfile"), "utf8");
const composeConfig = readFileSync(path.join(process.cwd(), "docker-compose.yml"), "utf8");
const gitAttributes = readFileSync(path.join(process.cwd(), ".gitattributes"), "utf8");
const healthRoute = readFileSync(
  path.join(process.cwd(), "src", "app", "v1", "api", "health", "route.ts"),
  "utf8",
);
const standaloneSanitizer = readFileSync(
  path.join(process.cwd(), "scripts", "sanitize-standalone.mjs"),
  "utf8",
);
const projectEditor = readFileSync(
  path.join(process.cwd(), "src", "components", "ProjectEditor.tsx"),
  "utf8",
);
const serverLauncher = readFileSync(
  path.join(process.cwd(), "scripts", "start-server.mjs"),
  "utf8",
);

test("app image runs directly without a docker entrypoint", () => {
  assert.doesNotMatch(dockerfile, /docker-entrypoint|su-exec|public-seed/);
  assert.match(dockerfile, /ENTRYPOINT \[\]/);
  assert.match(dockerfile, /PROJECT_IMAGE_UPLOAD_DIR=\/app\/uploads\/projects/);
  assert.match(dockerfile, /POST_IMAGE_UPLOAD_DIR=\/app\/uploads\/posts/);
  assert.match(dockerfile, /ARG APP_REVISION=local/);
  assert.match(dockerfile, /ENV APP_REVISION=\$APP_REVISION/);
  assert.match(serverLauncher, /assertProductionRuntimeConfiguration\(\)/);
  assert.match(gitAttributes, /Dockerfile text eol=lf/);
  const runner = /^FROM alpine:(\d+\.\d+) AS runner$/m.exec(dockerfile);
  assert.ok(runner, "web runtime must start from Alpine without npm");
  const runnerStage = dockerfile.slice(runner.index + runner[0].length);
  assert.ok(dockerfile.includes("FROM node:26-alpine" + runner[1] + " AS deps"));
  assert.match(dockerfile, /^FROM deps AS builder$/m);
  assert.match(runnerStage, /^COPY --from=builder \/usr\/local\/bin\/node \/usr\/local\/bin\/node$/m);
  assert.match(runnerStage, /^USER nextjs$/m);
  assert.match(runnerStage, /^CMD \["node", "scripts\/start-server\.mjs"\]$/m);
  assert.doesNotMatch(runnerStage, /^(?:FROM |RUN (?:npm|npx) )/m);
  assert.doesNotMatch(runnerStage, /COPY --from=prisma .*node_modules/);
});

test("build targets reuse dependencies and generate their own Prisma client", () => {
  const stages = dockerfile.split(/^FROM /m);
  const prisma = stages.find((stage) => stage.startsWith("deps AS prisma"));
  const builder = stages.find((stage) => stage.startsWith("deps AS builder"));
  assert.ok(prisma && builder);
  assert.doesNotMatch(prisma + builder, /COPY .*node_modules/);
  assert.match(prisma, /COPY prisma .\/prisma[\s\S]*RUN npx prisma generate/);
  assert.match(builder, /COPY \. \.[\s\S]*RUN npm run build/);
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(scripts.build, /^prisma generate && next build/);
});

test("migration stage copies the offline Prisma install without web dependencies", () => {
  const dependencies = dockerfile.split("FROM prisma AS migration-deps\n")[1]?.split("\nFROM ")[0];
  assert.ok(dependencies);
  assert.match(dependencies, /npm ci --offline --ignore-scripts/);
  assert.match(dependencies, /cp \/app\/node_modules\/@prisma\/engines\/schema-engine-linux-\*/);
  const stage = dockerfile.split(" AS migrate\n")[1]?.split("\nFROM ")[0];
  assert.ok(stage);
  assert.match(stage, /^COPY --from=migration-deps .* \/migration\/node_modules \.\/node_modules$/m);
  assert.doesNotMatch(stage, /COPY --from=prisma .*\/node_modules/);
});

test("migration tooling is isolated from the web runtime", () => {
  const migrate = /^FROM node:26-alpine(\d+\.\d+) AS migrate$/m.exec(dockerfile);
  assert.ok(migrate, "migration stage must use Node 26 on Alpine");
  assert.ok(dockerfile.includes("FROM node:26-alpine" + migrate[1] + " AS deps"));
  assert.match(dockerfile, /^FROM deps AS prisma$/m);
  assert.match(
    dockerfile.slice(migrate.index).split("\nFROM ")[0],
    /CMD \["\.\/node_modules\/\.bin\/prisma", "migrate", "deploy"\]/,
  );
  assert.match(composeConfig, /app:\s*\n\s*image:/);
  assert.match(composeConfig, /depends_on:\s*\n\s*db:\s*\n\s*condition: service_healthy/);
});

test("standalone releases remove secrets and source material", () => {
  for (const forbiddenEntry of [
    ".env",
    "compose.runner.yml",
    "docker-compose.yml",
    "docs",
    "nginx",
    "src",
  ]) {
    assert.match(standaloneSanitizer, new RegExp(`"${forbiddenEntry.replace(".", "\\.")}"`));
  }
});

test("compose mounts uploads without shadowing built public assets", () => {
  assert.match(composeConfig, /project_uploads:\/app\/uploads\/projects/);
  assert.match(composeConfig, /post_uploads:\/app\/uploads\/posts/);
  assert.match(composeConfig, /public_data:\/app\/legacy-public:ro/);
  assert.doesNotMatch(composeConfig, /public_data:\/app\/public/);
});

test("nginx is immutable, self-contained, and pinned", () => {
  assert.match(
    composeConfig,
    /image: nginx:1\.31\.1-alpine@sha256:[a-f0-9]{64}/,
  );
  assert.match(composeConfig, /\.\/nginx:\/etc\/nginx\/portfolio:ro/);
  assert.match(
    composeConfig,
    /command: \["nginx", "-g", "daemon off;", "-c", "\/etc\/nginx\/portfolio\/nginx\.conf"\]/,
  );
  assert.match(composeConfig, /read_only: true/);
  for (const capability of ["CHOWN", "NET_BIND_SERVICE", "SETGID", "SETUID"]) {
    assert.match(composeConfig, new RegExp(`- ${capability}`));
  }
});

test("health route exposes the running app revision", () => {
  assert.match(healthRoute, /revision: process\.env\.APP_REVISION \?\? "unknown"/);
});

test("project upload controls advertise only server-supported raster formats", () => {
  assert.doesNotMatch(projectEditor, /accept="[^"]*image\/svg\+xml/);
  assert.match(
    projectEditor,
    /accept="image\/png,image\/jpeg,image\/webp,image\/gif"/,
  );
});
