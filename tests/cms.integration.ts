import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import {
  createDraftPost,
  updateAdminPost,
  publishAdminPost,
  archiveAdminPost,
  getAdminPostById,
  getPublishedPostBySlug,
  listPublishedPosts,
  listPublishedTags,
  deleteAdminPost,
  restoreAdminPost,
  restorePostRevision,
} from "../src/lib/postEditorial";

test("Post drafts, publication and revision history", async (t) => {
  const marker = "cms-test-" + Date.now();
  const postIds: string[] = [];
  t.after(async () => {
    try {
      await prisma.cmsAuditEvent.deleteMany({
        where: { actor: marker, entity: "post", entityId: { in: postIds } },
      });
      await prisma.post.deleteMany({ where: { id: { in: postIds } } });
    } finally {
      await prisma.$disconnect();
      await (
        globalThis as unknown as { prismaPool?: { end: () => Promise<void> } }
      ).prismaPool?.end();
    }
  });
  await t.test(
    "draft saves, publication snapshots and stale editor rejection",
    async () => {
      const draft = await createDraftPost(marker);
      postIds.push(draft.id);
      const saved = await updateAdminPost(
        draft.id,
        {
          version: draft.version,
          title: "Published title",
          slug: marker,
          excerpt: "Original excerpt",
          tags: ["ORIGINAL"],
          bodyJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Original article body" }],
              },
            ],
          },
        },
        marker,
      );
      let live = await publishAdminPost(draft.id, saved.version, marker);
      const edits = await updateAdminPost(
        draft.id,
        {
          version: live.version,
          title: "Secret working title",
          tags: ["DRAFTONLY"],
        },
        marker,
      );
      assert.equal(edits.hasUnpublishedChanges, true);
      // The previous application also reads these columns directly: rollback cannot expose drafts.
      const storedPublished = await prisma.post.findUniqueOrThrow({
        where: { id: draft.id },
      });
      assert.equal(storedPublished.title, "Published title");
      assert.deepEqual(storedPublished.tags, ["ORIGINAL"]);
      assert.ok(storedPublished.draftSnapshot);
      assert.equal(
        (await getPublishedPostBySlug(marker))?.title,
        "Published title",
      );
      assert.equal(
        (await listPublishedPosts({ query: "Secret working title" })).some(
          (post) => post.id === draft.id,
        ),
        false,
      );
      const tags = await listPublishedTags();
      assert.equal(tags.some((tag) => tag.name === "DRAFTONLY"), false);
      assert.ok(tags.some((tag) => tag.name === "ORIGINAL"));
      await assert.rejects(
        updateAdminPost(
          draft.id,
          { version: live.version, title: "Overwrite" },
          marker,
        ),
        { status: 409 },
      );
      const races = await Promise.allSettled([
        updateAdminPost(
          draft.id,
          { version: edits.version, excerpt: "Winner A" },
          marker,
        ),
        updateAdminPost(
          draft.id,
          { version: edits.version, excerpt: "Winner B" },
          marker,
        ),
      ]);
      assert.equal(
        races.filter((result) => result.status === "fulfilled").length,
        1,
      );
      const current = await prisma.post.findUniqueOrThrow({
        where: { id: draft.id },
      });
      live = await publishAdminPost(draft.id, current.version, marker);
      assert.equal(
        (await getPublishedPostBySlug(marker))?.title,
        "Secret working title",
      );
      const restored = await restorePostRevision(
        draft.id,
        live.version,
        saved.version,
        marker,
      );
      assert.equal(restored.title, "Published title");
      assert.equal(
        (await getPublishedPostBySlug(marker))?.title,
        "Secret working title",
      );
      const trashed = await deleteAdminPost(draft.id, restored.version, marker);
      assert.equal(await getPublishedPostBySlug(marker), null);
      assert.equal((await listPublishedPosts()).some((post) => post.slug === marker), false);
      const recovered = await restoreAdminPost(
        draft.id,
        trashed.version,
        marker,
      );
      assert.equal(recovered.status, "DRAFT");
      assert.equal(recovered.title, "Published title");
      assert.ok(
        (await prisma.postRevision.count({ where: { postId: draft.id } })) >= 6,
      );
    },
  );
  await t.test("Markdown-only revisions restore as drafts without replacing a live article", async () => {
    const slug = marker + "-legacy";
    const markdown = "## Heading\n\nOriginal **Markdown**.";
    const legacy = await prisma.post.create({
      data: {
        slug, title: "Legacy", excerpt: "Summary", content: markdown, tags: [],
        date: "2026.01.01", readTime: "1 MIN", status: "DRAFT", published: false,
      },
    });
    postIds.push(legacy.id);
    const bodyJson = { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "Replacement" }] },
    ] };
    const changed = await updateAdminPost(legacy.id, { version: legacy.version, bodyJson }, marker);
    const restored = await restorePostRevision(legacy.id, changed.version, legacy.version, marker);
    assert.equal(restored.content, markdown);
    assert.equal(restored.bodyJson, null);
    await assert.rejects(updateAdminPost(legacy.id, { version: restored.version, bodyJson: null }, marker), { status: 400 });
    const replacement = await updateAdminPost(legacy.id, { version: restored.version, bodyJson }, marker);
    const published = await publishAdminPost(legacy.id, replacement.version, marker);
    const draft = await restorePostRevision(legacy.id, published.version, legacy.version, marker);
    assert.equal(draft.content, markdown);
    assert.equal(draft.hasUnpublishedChanges, true);
    assert.equal(draft.bodyJson, null);
    const publishedCopy = await getPublishedPostBySlug(slug);
    assert.equal(publishedCopy?.content, null);
    assert.deepEqual(publishedCopy?.bodyJson, replacement.bodyJson);
    const live = await publishAdminPost(legacy.id, draft.version, marker);
    assert.equal((await getPublishedPostBySlug(slug))?.content, markdown);
    await deleteAdminPost(legacy.id, live.version, marker);
  });

  await t.test("a partial save after archiving retains unpublished edits", async () => {
    const draft = await createDraftPost(marker);
    postIds.push(draft.id);
    const slug = marker + "-archived";
    const saved = await updateAdminPost(draft.id, {
      version: draft.version, slug, title: "Original", excerpt: "Summary",
      bodyJson: { type: "doc", content: [
        { type: "paragraph", content: [{ type: "text", text: "Body" }] },
      ] },
    }, marker);
    const live = await publishAdminPost(draft.id, saved.version, marker);
    const edited = await updateAdminPost(draft.id, {
      version: live.version, title: "Working title", tags: ["NEW"],
    }, marker);
    assert.equal((await getPublishedPostBySlug(slug))?.title, "Original");
    const archived = await archiveAdminPost(draft.id, edited.version, marker);
    assert.equal(archived.hasUnpublishedChanges, false);
    const stored = await prisma.post.findUniqueOrThrow({ where: { id: draft.id } });
    assert.equal(stored.title, "Working title");
    assert.deepEqual(stored.tags, ["NEW"]);
    assert.equal(stored.status, "ARCHIVED");
    assert.equal(stored.draftSnapshot, null);
    assert.equal(await getPublishedPostBySlug(slug), null);
    const partial = await updateAdminPost(draft.id, {
      version: archived.version, excerpt: "Revised summary",
    }, marker);
    assert.equal((await getAdminPostById(draft.id))?.title, "Working title");
    const republished = await publishAdminPost(draft.id, partial.version, marker);
    const visible = await getPublishedPostBySlug(slug);
    assert.equal(visible?.title, "Working title");
    assert.deepEqual(visible?.tags, ["NEW"]);
    assert.equal(visible?.excerpt, "Revised summary");
    await deleteAdminPost(draft.id, republished.version, marker);
  });

  await t.test("a partial save materializes pending edits on posts archived by older releases", async () => {
    const archived = await prisma.post.create({
      data: {
        slug: marker + "-old-archive", title: "Original", excerpt: "Summary",
        content: "Article", tags: ["OLD"], date: "2026.01.01", readTime: "1 MIN",
        status: "ARCHIVED", published: false, publishedAt: new Date(),
        draftSnapshot: { title: "Pending title", tags: ["PENDING"] },
      },
    });
    postIds.push(archived.id);
    await updateAdminPost(archived.id, {
      version: archived.version, excerpt: "New excerpt",
    }, marker);
    const stored = await prisma.post.findUniqueOrThrow({ where: { id: archived.id } });
    assert.equal(stored.title, "Pending title");
    assert.deepEqual(stored.tags, ["PENDING"]);
    assert.equal(stored.excerpt, "New excerpt");
    assert.equal(stored.draftSnapshot, null);
    assert.equal(stored.status, "ARCHIVED");
  });

});
