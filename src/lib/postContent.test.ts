import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PostDocumentBody as V1Body } from "@/components/blog/PostBody";
import { PostDocumentBody as V2Body } from "@/components/v2/blog/PostBody";
import assert from "node:assert/strict";
import {
  calculatePostReadTime,
  createPostSlug,
  getPostHeadings,
  hasPostBody,
  missingImageAltCount,
  normalizePostDocument,
} from "@/lib/postContent";

test("creates stable URL slugs from article titles", () => {
  assert.equal(createPostSlug("  Building a WebGL Renderer!  "), "building-a-webgl-renderer");
});

test("calculates reading time from structured content", () => {
  const document = normalizePostDocument({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: `${"word ".repeat(201)}` }] }],
  });
  assert.equal(calculatePostReadTime(document), "2 MIN");
  assert.equal(hasPostBody(document), true);
});

test("strips unsupported rich content and unsafe URLs", () => {
  const document = normalizePostDocument({
    type: "doc",
    content: [
      { type: "script", content: [{ type: "text", text: "bad" }] },
      { type: "image", attrs: { src: "javascript:alert(1)", alt: "bad" } },
      { type: "paragraph", content: [{ type: "text", text: "Safe" }] },
    ],
  });
  assert.deepEqual(document?.content, [
    { type: "paragraph", content: [{ type: "text", text: "Safe", marks: undefined }] },
  ]);
});

test("generates unique heading anchors and detects missing image alt text", () => {
  const document = normalizePostDocument({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "System Design" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "System Design" }] },
      { type: "image", attrs: { src: "/uploads/posts/frame.webp", alt: "" } },
    ],
  });
  assert.deepEqual(getPostHeadings(document), [
    { id: "system-design", level: 2, text: "System Design" },
    { id: "system-design-2", level: 2, text: "System Design" },
  ]);
  assert.equal(missingImageAltCount(document), 1);
  assert.equal(
    document?.content?.[2]?.attrs?.src,
    "/v1/uploads/posts/frame.webp",
  );
});

test("heading anchors never collide with a literal numbered title", () => {
  for (const [titles, ids] of [
    [["Plan", "Plan", "Plan 2"], ["plan", "plan-2", "plan-2-2"]],
    [["Plan", "Plan 2", "Plan"], ["plan", "plan-2", "plan-3"]],
  ]) {
    const document = normalizePostDocument({
      type: "doc",
      content: titles.map(text => ({ type: "heading", content: [{ type: "text", text }] })),
    });
    assert.deepEqual(getPostHeadings(document).map(heading => heading.id), ids);
  }
});

test("empty headings leave the contents link on the next named heading in both renderers", () => {
  const document = normalizePostDocument({
    type: "doc",
    content: [
      { type: "heading" },
      { type: "blockquote", content: [
        { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Details" }] },
      ] },
    ],
  });
  assert.ok(document);
  assert.deepEqual(getPostHeadings(document), [{ id: "details", text: "Details", level: 3 }]);
  for (const Body of [V1Body, V2Body]) {
    const html = renderToStaticMarkup(createElement(Body, { document }));
    assert.match(html, /<h2><\/h2>/);
    assert.match(html, /<h3 id="details"><span>Details<\/span><\/h3>/);
  }
});
