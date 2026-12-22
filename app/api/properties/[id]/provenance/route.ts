import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";

export const dynamic = "force-dynamic";

export async function GET(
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

    const propRes = await query(
      `SELECT id, display_code, external_ids, address, unit, city, state, zip, zip_plus4,
              property_type, beds, baths, sqft, year_built, lot_sqft,
              list_price, arv_estimate, repair_estimate, rent_estimate_monthly,
              days_listed, status, listed_date::text, primary_source,
              sources_json, source_count, validation_status,
              human_locked_fields, unresolved_issues, unresolved_issue_count,
              quality_score, created_at, updated_at
       FROM canonical_properties
       WHERE id = $1 AND workspace_id = $2`,
      [id, workspaceId]
    );

    if (propRes.rows.length === 0) {
      return NextResponse.json(
        { error: "Property not found." },
        { status: 404 }
      );
    }

    const [rawRes, auditRes] = await Promise.all([
      query(
        `SELECT id, row_number, raw_record_id, raw_external_id, raw_source,
                normalized_source, raw_payload, normalized_payload, issues_json,
                row_status, quality_score, created_at
         FROM raw_records
         WHERE workspace_id = $1 AND canonical_property_id = $2
         ORDER BY row_number ASC`,
        [workspaceId, id]
      ),
      query(
        `SELECT id, source, field_name, original_value, updated_value,
                reason, method, review_decision_id, created_at
         FROM audit_events
         WHERE workspace_id = $1 AND canonical_property_id = $2
         ORDER BY created_at DESC
         LIMIT 100`,
        [workspaceId, id]
      ),
    ]);

    return NextResponse.json({
      property: propRes.rows[0],
      rawRecords: rawRes.rows,
      auditEvents: auditRes.rows,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load property provenance";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
