import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import {
  resolveReviewItem,
  ResolveReviewInputSchema,
  ReviewAlreadyResolvedError,
  ReviewNotFoundError,
  ReviewValidationError,
} from "@/lib/review/review-service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json(
        { error: "No active workspace found." },
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();
    const input = ResolveReviewInputSchema.parse(body);

    const result = await resolveReviewItem({
      workspaceId,
      reviewItemId: id,
      input,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof ReviewNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof ReviewAlreadyResolvedError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ReviewValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid review decision payload", details: err.issues },
        { status: 400 }
      );
    }
    // PostgreSQL unique_violation on review_decisions(review_item_id)
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "23505"
    ) {
      return NextResponse.json(
        { error: "This review decision was already applied." },
        { status: 409 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to resolve review item";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
