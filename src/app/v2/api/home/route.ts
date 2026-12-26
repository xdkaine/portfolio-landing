import { v2Json } from "@/lib/v2/http";
import { listProjects } from "@/lib/projectCatalog";
import { getHomePosts } from "@/lib/postEditorial";
import { buildHomeStats } from "@/lib/homeStats";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const [projects, { posts, postCount }] = await Promise.all([
      listProjects(),
      getHomePosts(),
    ]);
    return v2Json({ stats: buildHomeStats(projects, postCount), projects, posts });
  } catch { return v2Json({ error: "Portfolio content could not be loaded." }, 503); }
}
