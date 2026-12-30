import {
  hasPostBody,
  missingImageAltCount,
  normalizePostDocument,
} from "./postContent";

export class CmsError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "CmsError";
  }
}

export function requireVersion(input: unknown): number {
  const version =
    input && typeof input === "object"
      ? (input as Record<string, unknown>).version
      : undefined;
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    throw new CmsError(
      "A current record version is required. Reload this record before saving.",
      428,
    );
  return version;
}

export function parseRevisionRestore(input: unknown) {
  const revision =
    input && typeof input === "object" && "revision" in input
      ? input.revision
      : undefined;
  if (
    typeof revision !== "number" ||
    !Number.isInteger(revision) ||
    revision < 1 ||
    revision > 2_147_483_647
  )
    throw new CmsError("Choose a valid revision");
  return { version: requireVersion(input), revision };
}

export function publicationIssues(post: {
  title: string;
  slug: string;
  excerpt: string;
  bodyJson?: unknown;
  content?: string | null;
  coverImage?: string | null;
  coverAlt?: string | null;
}) {
  const issues: string[] = [];
  if (!post.title.trim()) issues.push("Add a title");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(post.slug))
    issues.push("Use a valid URL slug");
  if (!post.excerpt.trim()) issues.push("Add an excerpt");
  const document = normalizePostDocument(post.bodyJson);
  if (!hasPostBody(document) && !post.content?.trim())
    issues.push("Write article content");
  if (missingImageAltCount(document) > 0)
    issues.push("Add alt text to every article image");
  if (post.coverImage && !post.coverAlt?.trim())
    issues.push("Describe the cover image");
  return issues;
}
