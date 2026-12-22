import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json({
        items: [],
        counts: { pendingHigh: 0, pendingMedium: 0, resolved: 0 },
      });
    }

    const status = request.nextUrl.searchParams.get("status") ?? "pending";
    const priority = request.nextUrl.searchParams.get("priority") ?? "all";
    const itemType = request.nextUrl.searchParams.get("type") ?? "all";

    const conditions: string[] = ["r.workspace_id = $1"];
    const params: unknown[] = [workspaceId];

    if (status === "pending") {
      conditions.push("r.status = 'pending'");
    } else if (status === "resolved") {
      conditions.push("r.status <> 'pending'");
    }

    if (priority === "high" || priority === "medium") {
      params.push(priority);
      conditions.push(`r.priority = $${params.length}`);
    }

    if (itemType !== "all") {
      params.push(itemType);
      conditions.push(`r.item_type = $${params.length}`);
    }

    const itemsRes = await query<{
      id: string;
      item_type: string;
      priority: string;
      status: string;
      title: string;
      summary: string;
      field_diffs: unknown;
      proposed_resolution: unknown;
      ai_analysis: unknown;
      ai_status: string;
      created_at: string;
      resolved_at: string | null;
      canonical_property_id: string;
      secondary_canonical_id: string | null;
      primary_property: unknown;
      secondary_property: unknown;
      decision: unknown;
    }>(
      `SELECT r.id, r.item_type, r.priority, r.status, r.title, r.summary,
              r.field_diffs, r.proposed_resolution, r.ai_analysis, r.ai_status,
              r.created_at, r.resolved_at,
              r.canonical_property_id, r.secondary_canonical_id,
              jsonb_build_object(
                'id', p.id,
                'displayCode', p.display_code,
                'address', p.address,
                'unit', p.unit,
                'city', p.city,
                'state', p.state,
                'zip', p.zip,
                'propertyType', p.property_type,
                'beds', p.beds,
                'baths', p.baths,
                'sqft', p.sqft,
                'yearBuilt', p.year_built,
                'lotSqft', p.lot_sqft,
                'listPrice', p.list_price,
                'arvEstimate', p.arv_estimate,
                'repairEstimate', p.repair_estimate,
                'rentEstimateMonthly', p.rent_estimate_monthly,
                'sources', p.sources_json,
                'validationStatus', p.validation_status,
                'qualityScore', p.quality_score
              ) AS primary_property,
              CASE WHEN s.id IS NOT NULL THEN jsonb_build_object(
                'id', s.id,
                'displayCode', s.display_code,
                'address', s.address,
                'unit', s.unit,
                'city', s.city,
                'state', s.state,
                'zip', s.zip,
                'propertyType', s.property_type,
                'beds', s.beds,
                'baths', s.baths,
                'sqft', s.sqft,
                'yearBuilt', s.year_built,
                'lotSqft', s.lot_sqft,
                'listPrice', s.list_price,
                'arvEstimate', s.arv_estimate,
                'repairEstimate', s.repair_estimate,
                'rentEstimateMonthly', s.rent_estimate_monthly,
                'sources', s.sources_json,
                'validationStatus', s.validation_status,
                'qualityScore', s.quality_score
              ) ELSE NULL END AS secondary_property,
              CASE WHEN d.id IS NOT NULL THEN jsonb_build_object(
                'id', d.id,
                'action', d.action,
                'selectedValues', d.selected_values,
                'note', d.note,
                'createdAt', d.created_at
              ) ELSE NULL END AS decision
       FROM review_items r
       JOIN canonical_properties p ON p.id = r.canonical_property_id
       LEFT JOIN canonical_properties s ON s.id = r.secondary_canonical_id
       LEFT JOIN review_decisions d ON d.review_item_id = r.id
       WHERE ${conditions.join(" AND ")}
       ORDER BY
         CASE WHEN r.priority = 'high' THEN 0 ELSE 1 END,
         CASE r.item_type
           WHEN 'price_conflict' THEN 0
           WHEN 'ambiguous_duplicate' THEN 1
           WHEN 'critical_outlier' THEN 2
           ELSE 3
         END,
         r.created_at DESC
       LIMIT 100`,
      params
    );

    // Fetch linked raw source records for displayed properties so reviewers see original rows
    const propIds = Array.from(
      new Set(
        itemsRes.rows.flatMap((row) =>
          [row.canonical_property_id, row.secondary_canonical_id].filter(
            (x): x is string => Boolean(x)
          )
        )
      )
    );

    const rawByProp = new Map<string, unknown[]>();
    if (propIds.length > 0) {
      const rawRes = await query<{
        canonical_property_id: string;
        id: string;
        raw_record_id: string | null;
        raw_external_id: string | null;
        raw_source: string | null;
        normalized_source: string | null;
        raw_payload: unknown;
        issues_json: unknown;
        row_status: string;
      }>(
        `SELECT canonical_property_id, id, raw_record_id, raw_external_id,
                raw_source, normalized_source, raw_payload, issues_json, row_status
         FROM raw_records
         WHERE workspace_id = $1 AND canonical_property_id = ANY($2::uuid[])
         ORDER BY row_number ASC`,
        [workspaceId, propIds]
      );
      for (const r of rawRes.rows) {
        const list = rawByProp.get(r.canonical_property_id) ?? [];
        list.push(r);
        rawByProp.set(r.canonical_property_id, list);
      }
    }

    const countsRes = await query<{
      pending_high: string;
      pending_medium: string;
      resolved: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending' AND priority = 'high') AS pending_high,
         COUNT(*) FILTER (WHERE status = 'pending' AND priority = 'medium') AS pending_medium,
         COUNT(*) FILTER (WHERE status <> 'pending') AS resolved
       FROM review_items
       WHERE workspace_id = $1`,
      [workspaceId]
    );
    const c = countsRes.rows[0];

    return NextResponse.json({
      items: itemsRes.rows.map((row) => ({
        ...row,
        primaryRawRecords: rawByProp.get(row.canonical_property_id) ?? [],
        secondaryRawRecords: row.secondary_canonical_id
          ? (rawByProp.get(row.secondary_canonical_id) ?? [])
          : [],
      })),
      counts: {
        pendingHigh: Number(c?.pending_high ?? 0),
        pendingMedium: Number(c?.pending_medium ?? 0),
        resolved: Number(c?.resolved ?? 0),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load review queue";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
