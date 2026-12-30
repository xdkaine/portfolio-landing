"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminPost } from "@/lib/adminDashboardData";
import { useCmsConfirm } from "./CmsConfirm";

type FilterStatus = "ALL" | "TRASH" | AdminPost["status"];

const STATUS_STYLES: Record<AdminPost["status"], string> = {
  DRAFT: "text-status-progress border-status-progress/30",
  PUBLISHED: "text-status-live border-status-live/30",
  ARCHIVED: "text-steel border-iron",
};

export function AdminPostLibrary({
  posts,
  onRefresh,
}: {
  posts: AdminPost[];
  onRefresh: () => Promise<void>;
}) {
  const { confirm, confirmation } = useCmsConfirm();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<FilterStatus>("ALL");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const filteredPosts = useMemo(() => {
    const search = query.trim().toLowerCase();
    return posts.filter((post) => {
      if ((status === "TRASH") !== Boolean(post.deletedAt)) return false;
      if (status !== "ALL" && status !== "TRASH" && post.status !== status) return false;
      return !search ||
        post.title.toLowerCase().includes(search) ||
        post.slug.toLowerCase().includes(search) ||
        post.tags.some((tag) => tag.toLowerCase().includes(search));
    });
  }, [posts, query, status]);

  const createDraft = async () => {
    if (busy) return;
    setBusy("new");
    setNotice("");
    try {
      const response = await fetch("/v1/api/admin/posts", { method: "POST" });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error ?? "Draft creation failed.");
      router.push(`/v1/admin/posts/${payload.id}`);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Network error. Try again.",
      );
      setBusy(null);
    }
  };

  const transition = async (post: AdminPost, action: "publish" | "archive" | "trash" | "restore") => {
    if (busy) return;
    if (action === "trash" && !(await confirm({
      title: "Move post to Trash?",
      description: `"${post.title}" will leave the public site and can be restored as a draft.`,
      confirmLabel: "Move to Trash",
    }))) return;
    setBusy(post.id);
    setNotice("");
    try {
      const suffix = action === "trash" ? "" : `/${action}`;
      const response = await fetch(`/v1/api/admin/posts/${post.id}${suffix}`, {
        method: action === "trash" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: post.version }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error ?? `Failed to ${action} post.`);
      }
      await onRefresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Network error. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      {confirmation}
      <div className="border border-iron bg-surface/30 p-4 md:p-5 mb-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div>
            <h2 className="font-display text-3xl md:text-4xl">BLOG POSTS</h2>
            <p className="mt-2 text-sm text-ash">Write, preview, and publish from here.</p>
          </div>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void createDraft()}
            className="text-[10px] tracking-[0.2em] text-ember border border-ember px-4 py-3 hover:bg-ember hover:text-void transition-colors disabled:opacity-50"
          >
            {busy === "new" ? "CREATING..." : "+ NEW BLOG POST"}
          </button>
        </div>
        <div className="grid md:grid-cols-[1fr_auto] gap-3 mt-6">
          <input
            aria-label="Search posts"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="SEARCH TITLE, SLUG, OR TAG"
            className="bg-void border border-iron px-3 py-2 text-xs text-bone tracking-wider"
          />
          <div className="flex flex-wrap gap-2">
            {(["ALL", "DRAFT", "PUBLISHED", "ARCHIVED", "TRASH"] as const).map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={status === filter}
                onClick={() => setStatus(filter)}
                className={`text-[10px] tracking-[0.18em] border px-3 py-2 transition-colors ${
                  status === filter
                    ? "text-ember border-ember bg-ember/5"
                    : "text-ash border-iron hover:text-bone"
                }`}
              >
                {filter}
              </button>
            ))}
          </div>
        </div>
      </div>

      {notice ? <p className="text-xs text-status-progress mb-4" aria-live="polite">{notice}</p> : null}

      <div className="space-y-3">
        {filteredPosts.map((post) => (
          <article
            key={post.id}
            className="border border-iron bg-surface/20 p-4 flex flex-col md:flex-row md:items-center gap-4"
          >
            <div className="w-full md:w-24 h-20 border border-iron bg-void shrink-0 overflow-hidden">
              {post.coverImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={post.coverImage} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="h-full grid place-items-center text-[9px] tracking-wider text-iron">NO COVER</div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span className={`text-[9px] tracking-[0.18em] border px-2 py-0.5 ${STATUS_STYLES[post.status]}`}>
                  {post.deletedAt ? "TRASH" : post.status}
                </span>
                {post.hasUnpublishedChanges && !post.deletedAt && (
                  <span className="text-[9px] tracking-widest text-status-progress">Pending edits</span>
                )}
                {post.featured ? <span className="text-[9px] tracking-widest text-ember">FEATURED</span> : null}
                {post.needsContent ? <span className="text-[9px] tracking-widest text-status-progress">NEEDS BODY</span> : null}
              </div>
              <h3 className="text-sm text-bone truncate">{post.title || "Untitled blog post"}</h3>
              <p className="text-[10px] tracking-wider text-steel mt-2 truncate">
                {post.date} / {post.readTime} / {post.slug}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {post.deletedAt ? (
                <button className="post-action" disabled={!!busy} onClick={() => void transition(post, "restore")}>Restore draft</button>
              ) : (
                <>
                  <Link href={`/v1/admin/posts/${post.id}`} className="post-action">EDIT</Link>
                  <Link href={`/v1/admin/posts/${post.id}/preview`} target="_blank" className="post-action">PREVIEW</Link>
                  {post.status === "PUBLISHED" ? (
                    <button className="post-action" disabled={!!busy} onClick={() => void transition(post, "archive")}>ARCHIVE</button>
                  ) : (
                    <button className="post-action text-ember" disabled={!!busy} onClick={() => void transition(post, "publish")}>PUBLISH</button>
                  )}
                  <button className="post-action hover:text-red-400" disabled={!!busy} onClick={() => void transition(post, "trash")}>Move to Trash</button>
                </>
              )}
            </div>
          </article>
        ))}
        {filteredPosts.length === 0 ? (
          <p className="border border-iron py-14 text-center text-[10px] tracking-[0.25em] text-steel">
            NO BLOG POSTS MATCH THE FILTER
          </p>
        ) : null}
      </div>
    </div>
  );
}
