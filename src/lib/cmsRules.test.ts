import test from "node:test";
import assert from "node:assert/strict";
import { parseRevisionRestore, requireVersion, publicationIssues } from "./cmsRules";

test("edit operations require an explicit integer version", () => {
  assert.equal(requireVersion({ version: 4 }), 4);
  for (const version of [undefined, 0, -1, "1", 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => requireVersion({ version }), { name: "CmsError", status: 428 });
});

test("revision restore requires a stored revision and the current post version", () => {
  const input = { version: 4, revision: 2 };
  assert.deepEqual(parseRevisionRestore(input), input);
  assert.throws(() => parseRevisionRestore(null), { name: "CmsError", status: 400 });
  for (const revision of [undefined, 0, -1, 1.5, "2", NaN, 2_147_483_648])
    assert.throws(() => parseRevisionRestore({ version: 4, revision }), {
      name: "CmsError",
      status: 400,
    });
  assert.throws(() => parseRevisionRestore({ revision: 2 }), {
    name: "CmsError",
    status: 428,
  });
});

test("publication checklist distinguishes incomplete drafts from publishable content", () => {
  const fields = {
    title: "Article",
    slug: "article",
    excerpt: "An overview",
    coverImage: "",
    coverAlt: "",
    bodyJson: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "A complete article." }],
        },
      ],
    },
  };
  assert.deepEqual(publicationIssues(fields), []);
  assert.equal(
    publicationIssues({ ...fields, coverImage: "/v1/uploads/posts/image.png" })
      .length,
    1,
  );
  assert.ok(
    publicationIssues({ ...fields, title: "", bodyJson: null }).length >= 2,
  );
});
