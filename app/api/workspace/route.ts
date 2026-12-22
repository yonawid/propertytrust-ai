import { NextResponse } from "next/server";
import {
  attachWorkspaceCookie,
  getReadOnlyWorkspaceId,
  resolveOrCreateWorkspace,
} from "@/lib/database/workspace";
import { getWorkspaceSummaryCounts } from "@/lib/database/queries";
import { withTransaction } from "@/lib/database/pool";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { workspaceId, isNew } = await resolveOrCreateWorkspace();
    const summary = await getWorkspaceSummaryCounts(workspaceId);
    const response = NextResponse.json({ workspaceId, isNew, summary });
    return attachWorkspaceCookie(response, workspaceId);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to initialize workspace";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json(
        { error: "No active workspace found" },
        { status: 400 }
      );
    }

    await withTransaction(async (client) => {
      await client.query(
        `DELETE FROM audit_events WHERE workspace_id = $1`,
        [workspaceId]
      );
      await client.query(
        `DELETE FROM review_decisions WHERE workspace_id = $1`,
        [workspaceId]
      );
      await client.query(
        `DELETE FROM review_items WHERE workspace_id = $1`,
        [workspaceId]
      );
      await client.query(
        `DELETE FROM duplicate_candidates WHERE workspace_id = $1`,
        [workspaceId]
      );
      await client.query(
        `DELETE FROM raw_records WHERE workspace_id = $1`,
        [workspaceId]
      );
      await client.query(
        `DELETE FROM canonical_properties WHERE workspace_id = $1`,
        [workspaceId]
      );
      await client.query(
        `DELETE FROM import_batches WHERE workspace_id = $1`,
        [workspaceId]
      );
    });

    const summary = await getWorkspaceSummaryCounts(workspaceId);
    return NextResponse.json({ reset: true, workspaceId, summary });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to reset workspace";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
