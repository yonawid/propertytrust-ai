import { query } from "./pool";
import type { WorkspaceSummaryCounts } from "@/types/property";

export async function getWorkspaceSummaryCounts(
  workspaceId: string | null
): Promise<WorkspaceSummaryCounts> {
  if (!workspaceId) {
    return {
      workspaceId: null,
      totalImports: 0,
      totalRawRecords: 0,
      canonicalProperties: 0,
      verifiedProperties: 0,
      pendingReviews: 0,
      highPriorityReviews: 0,
      auditEventCount: 0,
    };
  }

  const result = await query<{
    total_imports: string;
    total_raw_records: string;
    canonical_properties: string;
    verified_properties: string;
    pending_reviews: string;
    high_priority_reviews: string;
    audit_event_count: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM import_batches WHERE workspace_id = $1) AS total_imports,
       (SELECT COUNT(*) FROM raw_records WHERE workspace_id = $1) AS total_raw_records,
       (SELECT COUNT(*) FROM canonical_properties WHERE workspace_id = $1 AND merged_into_id IS NULL) AS canonical_properties,
       (SELECT COUNT(*) FROM canonical_properties WHERE workspace_id = $1 AND merged_into_id IS NULL AND validation_status = 'verified') AS verified_properties,
       (SELECT COUNT(*) FROM review_items WHERE workspace_id = $1 AND status = 'pending') AS pending_reviews,
       (SELECT COUNT(*) FROM review_items WHERE workspace_id = $1 AND status = 'pending' AND priority = 'high') AS high_priority_reviews,
       (SELECT COUNT(*) FROM audit_events WHERE workspace_id = $1) AS audit_event_count`,
    [workspaceId]
  );

  const row = result.rows[0];
  return {
    workspaceId,
    totalImports: Number(row?.total_imports ?? 0),
    totalRawRecords: Number(row?.total_raw_records ?? 0),
    canonicalProperties: Number(row?.canonical_properties ?? 0),
    verifiedProperties: Number(row?.verified_properties ?? 0),
    pendingReviews: Number(row?.pending_reviews ?? 0),
    highPriorityReviews: Number(row?.high_priority_reviews ?? 0),
    auditEventCount: Number(row?.audit_event_count ?? 0),
  };
}
