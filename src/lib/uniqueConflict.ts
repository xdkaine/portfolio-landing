import { NextResponse } from "next/server";

export function uniqueConflictResponse(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "P2002") {
    return null;
  }

  const { meta } = error as {
    meta?: {
      target?: unknown;
      driverAdapterError?: { cause?: { constraint?: { index?: string; fields?: string[] } } };
    };
  };
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  const fields = constraint?.fields ?? meta?.target;
  const field = Array.isArray(fields) && fields.length === 1 ? fields[0] : undefined;
  let message = "A record with that value already exists.";
  if (constraint?.index === "projects_number_key" || field === "number") {
    message = "That project number is already in use. Choose a different number.";
  } else if (constraint?.index === "posts_slug_key" || field === "slug") {
    message = "That URL slug is already in use. Choose a different slug.";
  }
  return NextResponse.json({ error: message }, { status: 409 });
}
