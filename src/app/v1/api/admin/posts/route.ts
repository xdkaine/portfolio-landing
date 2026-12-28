import { NextResponse } from "next/server";
import { uniqueConflictResponse } from "@/lib/uniqueConflict";
import { createDraftPost, listAdminPosts } from "@/lib/postEditorial";
import {
  requireAdminApi,
  requireAdminMutation,
} from "@/lib/requestSecurity";

export async function GET() {
  const denied = await requireAdminApi();
  if (denied) return denied;

  try {
    return NextResponse.json(await listAdminPosts());
  } catch {
    return NextResponse.json({ error: "Failed to fetch posts" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await requireAdminMutation(request);
  if (denied) return denied;

  try {
    return NextResponse.json(await createDraftPost(), { status: 201 });
  } catch (error) {
    const conflict = uniqueConflictResponse(error);
    if (conflict) return conflict;
    return NextResponse.json({ error: "Failed to create draft" }, { status: 500 });
  }
}
