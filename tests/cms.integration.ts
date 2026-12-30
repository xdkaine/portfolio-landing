import { randomUUID } from "node:crypto";
import {
  captureVisitorEvent,
  getVisitor,
  listVisitors,
  pruneVisitorAnalytics,
  visitorReport,
} from "../src/lib/visitorStore";
import { DETAIL_DAILY_LIMIT } from "../src/lib/visitorIdentity";
import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import {
  createDraftPost,
  updateAdminPost,
  publishAdminPost,
  archiveAdminPost,
  getAdminPostById,
  getPostConnections,
  getPublishedPostBySlug,
  listPublishedPosts,
  getBlogIndex,
  getHomePosts,
  deleteAdminPost,
  restoreAdminPost,
  restorePostRevision,
  listFeedPosts,
  listSitemapPosts,
} from "../src/lib/postEditorial";
import {
  createProject,
  updateProject,
  deleteProject,
  reorderProjects,
  getProjectByIdOrNumber,
  listProjects,
} from "../src/lib/projectCatalog";
import { listMessages, updateMessages } from "../src/lib/messageInbox";
import {
  updateSiteSettings,
  getAdminSiteSettings,
  getSiteSettings,
} from "../src/lib/siteSettings";
import { recordAnalytics, analyticsReport } from "../src/lib/analyticsStore";

test("CMS database workflows preserve publication, concurrency and recovery contracts", async (t) => {
  const marker = `cms-test-${Date.now()}`;
  const postIds: string[] = [];
  const projectIds: string[] = [];
  const messageIds: string[] = [];
  t.after(async () => {
    await prisma.cmsAuditEvent.deleteMany({
      where: { actor: marker, entity: "post", entityId: { in: postIds } },
    });
    await prisma.post.deleteMany({ where: { id: { in: postIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.contactMessage.deleteMany({
      where: { id: { in: messageIds } },
    });
    await prisma.siteSetting.deleteMany({
      where: { key: { contains: marker } },
    });
    await prisma.$disconnect();
    await (
      globalThis as unknown as { prismaPool?: { end: () => Promise<void> } }
    ).prismaPool?.end();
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
      const links = await getPostConnections("missing", ["ORIGINAL"]);
      assert.deepEqual(links, {
        previous: null,
        next: null,
        related: [{ slug: marker, title: "Published title", date: live.date }],
      });
      assert.deepEqual(
        (await getPostConnections(draft.id, ["ORIGINAL"])).related,
        [],
      );
      const filtered = await getBlogIndex({ query: "Secret working title" });
      assert.equal(filtered.posts.some((post) => post.id === draft.id), false);
      assert.equal(filtered.tags.some((tag) => tag.name === "DRAFTONLY"), false);
      assert.ok(filtered.tags.some((tag) => tag.name === "ORIGINAL"));
      const match = await getBlogIndex({ query: "rigi", tag: "original" });
      assert.ok(match.posts.some((post) => post.id === draft.id));
      assert.equal(filtered.totalPosts, (await listPublishedPosts()).length);
      assert.deepEqual(filtered.tags, match.tags);
      const feed = (await listFeedPosts()).find((post) => post.slug === marker);
      assert.equal(feed?.title, "Published title");
      assert.deepEqual(Object.keys(feed).sort(), [
        "excerpt", "featured", "publishedAt", "slug", "title", "updatedAt",
      ]);
      assert.deepEqual(
        (await listSitemapPosts()).find((post) => post.slug === marker),
        { slug: marker, featured: feed.featured, updatedAt: feed.updatedAt },
      );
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
      assert.equal((await listFeedPosts()).some((post) => post.slug === marker), false);
      assert.equal((await listSitemapPosts()).some((post) => post.slug === marker), false);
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

  await t.test("home previews use the first four published posts and full total", async () => {
    const publishedAt = new Date();
    const fixtures = Array.from({ length: 7 }, (_, i) => ({
      id: randomUUID(),
      slug: marker + "-" + i,
      title: "Home " + i,
      excerpt: "Preview",
      tags: ["HOME"],
      date: "2026.12.01",
      readTime: "1 MIN",
      status: "PUBLISHED" as const,
      published: i !== 6,
      featured: i >= 4,
      publishedAt,
      createdAt: publishedAt,
      draftSnapshot: { title: "Private edit" },
    }));
    postIds.push(...fixtures.map((row) => row.id));
    await prisma.post.createMany({ data: fixtures });
    const all = await listPublishedPosts();
    const { posts, postCount } = await getHomePosts();
    assert.equal(postCount, all.length);
    assert.equal(all.filter((post) => postIds.includes(post.id)).length, 6);
    assert.deepEqual(posts, all.slice(0, 4));
    assert.equal(posts.some((post) => post.title === "Private edit"), false);
  });
  await t.test(
    "bulk inbox edits roll back entirely on a stale version",
    async () => {
      const one = await prisma.contactMessage.create({
        data: { name: "QA One", email: "one@example.invalid", message: marker },
      });
      const two = await prisma.contactMessage.create({
        data: { name: "QA Two", email: "two@example.invalid", message: marker },
      });
      messageIds.push(one.id, two.id);
      await assert.rejects(
        updateMessages(
          {
            records: [
              { id: one.id, version: 1 },
              { id: two.id, version: 999 },
            ],
            changes: { read: true },
          },
          marker,
        ),
        { status: 409 },
      );
      assert.equal(
        (
          await prisma.contactMessage.findUniqueOrThrow({
            where: { id: one.id },
          })
        ).read,
        false,
      );
      await updateMessages(
        {
          records: [{ id: one.id, version: 1 }],
          changes: {
            read: true,
            status: "RESOLVED",
            note: "Follow-up completed",
          },
        },
        marker,
      );
      const inbox = await listMessages(
        new URLSearchParams({ q: marker, status: "RESOLVED" }),
      );
      assert.equal(inbox.items[0].note, "Follow-up completed");
      assert.equal(inbox.total, 1);
    },
  );
  await t.test(
    "project content, ordering and Trash use atomic versioned changes",
    async () => {
      const one = await createProject(
        {
          number: `${marker}-1`,
          title: "QA One",
          description: "Description",
          tags: [],
          year: "2026",
          status: "LIVE",
          caseStudy: { subtitle: "Original case study" },
        },
        marker,
      );
      const two = await createProject(
        {
          number: one.id, // Public numbers can coincide with another project's ID.
          title: "QA Two",
          description: "Description",
          tags: [],
          year: "2026",
          status: "LIVE",
        },
        marker,
      );
      projectIds.push(one.id, two.id);
      assert.equal((await getProjectByIdOrNumber(one.id))?.id, one.id);
      assert.deepEqual(await getProjectByIdOrNumber(one.number), one);
      assert.equal((await getProjectByIdOrNumber(two.id))?.id, two.id);
      assert.equal(await getProjectByIdOrNumber(`${marker}-missing`), null);
      await assert.rejects(
        updateProject(
          one.id,
          {
            version: 999,
            title: "Overwrite",
            caseStudy: { subtitle: "Wrong" },
          },
          marker,
        ),
        { status: 409 },
      );
      assert.equal(
        (await listProjects()).find((item) => item.id === one.id)?.caseStudy
          ?.subtitle,
        "Original case study",
      );
      const all = await prisma.project.findMany({ where: { deletedAt: null } });
      const original = all.find((row) => row.id === one.id)?.sortOrder;
      await assert.rejects(
        reorderProjects(
          all.map((row) => ({
            id: row.id,
            version: row.id === two.id ? 999 : row.version,
          })),
          marker,
        ),
        { status: 409 },
      );
      assert.equal(
        (await prisma.project.findUniqueOrThrow({ where: { id: one.id } }))
          .sortOrder,
        original,
      );
      await deleteProject(one.id, one.version, marker);
      assert.equal(await getProjectByIdOrNumber(one.id), null);
      assert.equal(await getProjectByIdOrNumber(one.number), null);
      assert.equal(
        (await listProjects()).some((row) => row.id === one.id),
        false,
      );
      await deleteProject(one.id, one.version + 1, marker, true);
      assert.equal(
        (await listProjects()).find((row) => row.id === one.id)?.caseStudy
          ?.subtitle,
        "Original case study",
      );
    },
  );
  await t.test(
    "settings reject stale updates and retain the saved configuration",
    async () => {
      const previous = await getAdminSiteSettings();
      assert.equal((await getSiteSettings()).siteName, previous.siteName);
      const saved = await updateSiteSettings(
        { siteName: "QA Workspace", version: previous._version },
        marker,
      );
      assert.equal(saved?.siteName, "QA Workspace");
      assert.equal((await getSiteSettings()).siteName, "QA Workspace");
      await assert.rejects(
        updateSiteSettings(
          { siteName: "Overwrite", version: previous._version },
          marker,
        ),
        { status: 409 },
      );
      assert.equal((await getAdminSiteSettings()).siteName, "QA Workspace");
      await updateSiteSettings(
        { ...previous, version: saved?._version },
        marker,
      );
      assert.equal((await getSiteSettings()).siteName, previous.siteName);
    },
  );
  await t.test(
    "parallel analytics increments are exact and old daily buckets expire",
    async () => {
      const path = `/v1/blog/${marker}`;
      await prisma.analyticsDaily.create({
        data: {
          day: new Date("2020-01-01"),
          key: marker,
          type: "pageview",
          path,
          count: 4,
        },
      });
      await Promise.all(
        Array.from({ length: 24 }, () =>
          recordAnalytics({
            type: "pageview",
            path,
            destination: "",
            label: "",
            referrer: "Direct",
            device: "desktop",
          }),
        ),
      );
      const report = await analyticsReport(7);
      assert.equal(report.pages.find((row) => row.label === path)?.count, 24);
      assert.equal(
        await prisma.analyticsDaily.count({ where: { key: marker } }),
        0,
      );
      await prisma.analyticsDaily.deleteMany({ where: { path } });
    },
  );
  await t.test(
    "visitor capture deduplicates events, keeps similar profiles separate and enforces retention/capacity",
    async () => {
      const priorProxy = process.env.ANALYTICS_TRUST_PROXY;
      process.env.ANALYTICS_TRUST_PROXY = "true";
      const path = `/v1/blog/visitor-${marker}`;
      const headers = new Headers({
        "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0",
        "x-real-ip": "198.51.100.7",
        "x-forwarded-for": "192.0.2.99",
        "cf-ipcountry": "US",
      });
      const first = {
        visitorToken: randomUUID(),
        sessionToken: randomUUID(),
        eventId: randomUUID(),
        signals: {
          language: "en-US",
          timezone: "America/Los_Angeles",
          screen: "1920x1080",
          pixelRatio: 1,
          touchPoints: 0,
          hardwareConcurrency: 8,
        },
        loadMs: 1234,
        campaignName: "QA-campaign",
        ip: "203.0.113.99",
      };
      const event = {
        type: "pageview" as const,
        path,
        destination: "",
        label: "",
        referrer: "Direct",
        device: "desktop",
      };
      let cappedDay: Date | undefined;
      let budgetBeforeCap = 0;
      try {
        const captures = await Promise.all([
          captureVisitorEvent(event, first, headers),
          captureVisitorEvent(event, first, headers),
        ]);
        assert.equal(captures.filter((item) => item.stored).length, 1);
        assert.equal(captures.filter((item) => item.duplicate).length, 1);
        assert.equal(
          (await analyticsReport(7)).pages.find((row) => row.label === path)
            ?.count,
          1,
        );
        const second = {
          ...first,
          visitorToken: randomUUID(),
          sessionToken: randomUUID(),
          eventId: randomUUID(),
        };
        await captureVisitorEvent(event, second, headers);
        const rows = await listVisitors(
          new URLSearchParams({ q: "198.51.100.7" }),
        );
        assert.equal(rows.total, 2);
        const detail = await getVisitor(rows.items[0].id);
        assert.equal(detail?.lastIp, "198.51.100.7");
        assert.equal(detail?.similar, 1);
        assert.equal(detail?.sessions[0].events[0].loadMs, 1234);
        assert.equal(detail?.sessions[0].events[0].ip, "198.51.100.7");
        await captureVisitorEvent(
          { ...event, type: "engagement" },
          {
            ...first,
            eventId: randomUUID(),
            activeMs: 20_000,
            scrollDepth: 90,
            loadMs: 0,
          },
          headers,
        );
        const audience = await visitorReport(7);
        assert.ok(audience.engagedSessions >= 1);
        assert.ok(
          audience.campaigns.some((row) => row.label.includes("QA-campaign")),
        );
        assert.equal(audience.retentionDays, 30);
        assert.equal(
          audience.performancePages.find((row) => row.path === path)
            ?.milliseconds,
          1234,
        );
        const count = await prisma.analyticsVisitEvent.count({
          where: { path },
        });
        const privateHeaders = new Headers(headers);
        privateHeaders.set("sec-gpc", "1");
        await captureVisitorEvent(
          event,
          { ...first, eventId: randomUUID() },
          privateHeaders,
        );
        await captureVisitorEvent(event, false, headers);
        assert.equal(
          (await analyticsReport(7)).pages.find((row) => row.label === path)
            ?.count,
          2,
        );
        assert.equal(
          await prisma.analyticsVisitEvent.count({ where: { path } }),
          count,
        );
        const oldId = "f".repeat(64);
        const oldDate = new Date(Date.now() - 31 * 86_400_000);
        await prisma.analyticsVisitor.create({
          data: {
            id: oldId,
            firstSeen: oldDate,
            lastSeen: oldDate,
            lastIp: "192.0.2.1",
            ipSource: "trusted-proxy",
            browser: "Other",
            os: "Other",
            device: "other",
            fingerprint: oldId,
            userAgent: "QA expired",
            signals: {},
          },
        });
        await pruneVisitorAnalytics();
        assert.equal(await getVisitor(oldId), null);
        const day = new Date(new Date().toISOString().slice(0, 10));
        const budget = await prisma.analyticsCaptureDay.findUniqueOrThrow({
          where: { day },
        });
        budgetBeforeCap = budget.events;
        cappedDay = day;
        await prisma.analyticsCaptureDay.update({
          where: { day },
          data: { events: DETAIL_DAILY_LIMIT },
        });
        const limited = await captureVisitorEvent(
          event,
          { ...first, eventId: randomUUID() },
          headers,
        );
        assert.equal(limited.stored, false);
        assert.equal(
          await prisma.analyticsVisitEvent.count({ where: { path } }),
          count,
        );
        assert.equal(
          (await analyticsReport(7)).pages.find((row) => row.label === path)
            ?.count,
          3,
        );
      } finally {
        if (cappedDay)
          await prisma.analyticsCaptureDay.update({
            where: { day: cappedDay },
            data: { events: budgetBeforeCap },
          });
        const sessions = await prisma.analyticsSession.findMany({
          where: { entryPath: path },
          select: { visitorId: true },
        });
        await prisma.analyticsVisitor.deleteMany({
          where: { id: { in: sessions.map((row) => row.visitorId) } },
        });
        await prisma.analyticsDaily.deleteMany({ where: { path } });
        if (priorProxy === undefined) delete process.env.ANALYTICS_TRUST_PROXY;
        else process.env.ANALYTICS_TRUST_PROXY = priorProxy;
      }
    },
  );
});
