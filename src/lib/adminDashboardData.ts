import {
  DEFAULT_SITE_SETTINGS,
  type SiteSettings,
} from "@/lib/siteSettings-schema";
import type { PostDocument } from "@/lib/postContent";

export interface Project {
  id: string;
  number: string;
  title: string;
  description: string;
  tags: string[];
  year: string;
  url?: string;
  github?: string;
  status: string;
  featured: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
  caseStudy?: {
    bodyJson?: PostDocument;
    subtitle?: string;
    pitch?: string;
    role?: string;
    timeline?: string;
    challenge?: string;
    concept?: string;
    writeupMarkdown?: string;
    writeup?: string[];
    highlights?: string[];
    demoSummary?: string;
    demoUrl?: string;
    repoUrl?: string;
    gallery?: {
      title: string;
      caption: string;
      image: string;
      alt: string;
    }[];
  } | null;
}

export interface Post {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content?: string | null;
  bodyJson?: PostDocument | null;
  date: string;
  readTime: string;
  tags: string[];
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  published: boolean;
  publishedAt?: string | null;
  coverImage?: string | null;
  coverAlt?: string | null;
  featured: boolean;
  needsContent?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminPost extends Post {
  version: number;
  deletedAt?: string | null;
  hasUnpublishedChanges?: boolean;
}

export interface ContactMsg {
  id: string;
  name: string;
  email: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface LinkClickMetric {
  key: string;
  destination: string;
  sourcePath: string;
  label: string;
  external: boolean;
  count: number;
  firstClickedAt: string;
  lastClickedAt: string;
}

export interface AdminDashboardData {
  projects: Project[];
  posts: AdminPost[];
  messages: ContactMsg[];
  settings: SiteSettings;
  linkClicks: LinkClickMetric[];
}

export type EditableProject = Partial<Project> & { id?: string; expectedUpdatedAt?: string };

export async function fetchAdminDashboardData(): Promise<AdminDashboardData> {
  const [
    projectsResponse,
    postsResponse,
    messagesResponse,
    settingsResponse,
    linkClicksResponse,
  ] = await Promise.all([
    fetch("/v1/api/projects"),
    fetch("/v1/api/admin/posts"),
    fetch("/v1/api/contact"),
    fetch("/v1/api/settings?all=true"),
    fetch("/v1/api/analytics/link-click"),
  ]);

  const [
    projectsPayload,
    postsPayload,
    messagesPayload,
    settingsPayload,
    linkClicksPayload,
  ] = await Promise.all([
    projectsResponse.ok ? projectsResponse.json() : Promise.resolve(null),
    postsResponse.ok ? postsResponse.json() : Promise.resolve(null),
    messagesResponse.ok ? messagesResponse.json() : Promise.resolve(null),
    settingsResponse.ok ? settingsResponse.json() : Promise.resolve(null),
    linkClicksResponse.ok ? linkClicksResponse.json() : Promise.resolve(null),
  ]);

  return {
    projects: Array.isArray(projectsPayload) ? projectsPayload as Project[] : [],
    posts: Array.isArray(postsPayload) ? postsPayload as AdminPost[] : [],
    messages: Array.isArray(messagesPayload) ? messagesPayload as ContactMsg[] : [],
    settings:
      settingsPayload && typeof settingsPayload === "object"
        ? { ...DEFAULT_SITE_SETTINGS, ...(settingsPayload as Partial<SiteSettings>) }
        : DEFAULT_SITE_SETTINGS,
    linkClicks:
      linkClicksPayload && typeof linkClicksPayload === "object"
        ? Array.isArray((linkClicksPayload as { items?: unknown }).items)
          ? (linkClicksPayload as { items: LinkClickMetric[] }).items
          : []
        : [],
  };
}

export async function saveProjectRecord(project: EditableProject): Promise<{
  ok: boolean;
  error?: string;
}> {
  const method = project.id ? "PUT" : "POST";
  const url = project.id ? `/v1/api/projects/${project.id}` : "/v1/api/projects";
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(project),
  });
  if (response.ok) {
    await response.json();
    return { ok: true };
  }

  const payload = await response.json().catch(() => ({})) as {
    error?: string;
  };
  return {
    ok: false,
    error: payload.error || "Failed to save project.",
  };
}

export async function deleteProjectRecord(id: string): Promise<boolean> {
  const response = await fetch(`/v1/api/projects/${id}`, { method: "DELETE" });
  return response.ok;
}

export async function saveSiteSettings(settings: SiteSettings): Promise<{
  ok: boolean;
  settings?: SiteSettings;
  error?: string;
}> {
  const response = await fetch("/v1/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as {
      error?: string;
    };
    return {
      ok: false,
      error: payload.error || "Failed to update settings.",
    };
  }

  return {
    ok: true,
    settings: await response.json() as SiteSettings,
  };
}
