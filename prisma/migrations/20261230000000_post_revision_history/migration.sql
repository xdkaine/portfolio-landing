BEGIN;

ALTER TABLE "posts" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deleted_at" TIMESTAMP(3), ADD COLUMN "draft_snapshot" JSONB;

CREATE TABLE "post_revisions" (
  "id" TEXT NOT NULL PRIMARY KEY, "post_id" TEXT NOT NULL, "version" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL, "actor" TEXT NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "post_revisions_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "post_revisions_post_id_version_key" ON "post_revisions"("post_id", "version");

CREATE TABLE "cms_audit_events" (
  "id" TEXT NOT NULL PRIMARY KEY, "actor" TEXT NOT NULL, "action" TEXT NOT NULL,
  "entity" TEXT NOT NULL, "entity_id" TEXT NOT NULL, "summary" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "cms_audit_events_created_at_idx" ON "cms_audit_events"("created_at");

COMMIT;
