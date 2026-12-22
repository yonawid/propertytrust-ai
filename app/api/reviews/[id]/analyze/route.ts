import { NextRequest, NextResponse } from "next/server";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import {
  analyzeReviewItemWithAi,
  ReviewNotFoundError,
} from "@/lib/review/review-service";

export const dynamic = "force-dynamic";

export async function POST(
  _request: NextRequest,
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
    const outcome = await analyzeReviewItemWithAi(workspaceId, id);
    return NextResponse.json(outcome);
  } catch (err) {
    if (err instanceof ReviewNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    const message =
      err instanceof Error ? err.message : "Failed to run AI analysis";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
