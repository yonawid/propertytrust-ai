import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json({
        properties: [],
        counts: { total: 0, verified: 0, needs_review: 0, incomplete: 0, quarantined: 0 },
      });
    }

    const search = (request.nextUrl.searchParams.get("search") ?? "").trim();
    const status = request.nextUrl.searchParams.get("status") ?? "all";
    const source = request.nextUrl.searchParams.get("source") ?? "all";

    const conditions: string[] = [
      "workspace_id = $1",
      "merged_into_id IS NULL",
    ];
    const params: unknown[] = [workspaceId];

    if (
      status === "verified" ||
      status === "needs_review" ||
      status === "incomplete" ||
      status === "quarantined"
    ) {
      params.push(status);
      conditions.push(`validation_status = $${params.length}`);
    }

    if (source !== "all" && source.trim()) {
      params.push(JSON.stringify([source]));
      conditions.push(`sources_json @> $${params.length}::jsonb`);
    }

    if (search) {
      params.push(`%${search}%`);
      const p = `$${params.length}`;
      conditions.push(
        `(address ILIKE ${p} OR city ILIKE ${p} OR state ILIKE ${p} OR COALESCE(zip, '') ILIKE ${p} OR display_code ILIKE ${p})`
      );
    }

    const res = await query(
      `SELECT id, display_code, external_ids, address, unit, city, state, zip, zip_plus4,
              property_type, beds, baths, sqft, year_built, lot_sqft,
              list_price, arv_estimate, repair_estimate, rent_estimate_monthly,
              days_listed, status, listed_date::text, primary_source,
              sources_json, source_count, validation_status,
              human_locked_fields, unresolved_issues, unresolved_issue_count,
              quality_score, updated_at
       FROM canonical_properties
       WHERE ${conditions.join(" AND ")}
       ORDER BY
         CASE validation_status
           WHEN 'needs_review' THEN 0
           WHEN 'quarantined' THEN 1
           WHEN 'incomplete' THEN 2
           ELSE 3
         END,
         display_code ASC
       LIMIT 300`,
      params
    );

    const countsRes = await query<{
      total: string;
      verified: string;
      needs_review: string;
      incomplete: string;
      quarantined: string;
    }>(
      `SELECT
         COUNT(*) AS total,
         COUNT(*) FILTER (WHERE validation_status = 'verified') AS verified,
         COUNT(*) FILTER (WHERE validation_status = 'needs_review') AS needs_review,
         COUNT(*) FILTER (WHERE validation_status = 'incomplete') AS incomplete,
         COUNT(*) FILTER (WHERE validation_status = 'quarantined') AS quarantined
       FROM canonical_properties
       WHERE workspace_id = $1 AND merged_into_id IS NULL`,
      [workspaceId]
    );
    const c = countsRes.rows[0];

    return NextResponse.json({
      properties: res.rows.map((r) => ({
        id: r.id,
        displayCode: r.display_code,
        externalIds: r.external_ids ?? [],
        address: r.address,
        unit: r.unit,
        city: r.city,
        state: r.state,
        zip: r.zip,
        zipPlus4: r.zip_plus4,
        propertyType: r.property_type,
        beds: r.beds !== null ? Number(r.beds) : null,
        baths: r.baths !== null ? Number(r.baths) : null,
        sqft: r.sqft,
        yearBuilt: r.year_built,
        lotSqft: r.lot_sqft,
        listPrice: r.list_price !== null ? Number(r.list_price) : null,
        arvEstimate: r.arv_estimate !== null ? Number(r.arv_estimate) : null,
        repairEstimate:
          r.repair_estimate !== null ? Number(r.repair_estimate) : null,
        rentEstimateMonthly:
          r.rent_estimate_monthly !== null
            ? Number(r.rent_estimate_monthly)
            : null,
        daysListed: r.days_listed,
        status: r.status,
        listedDate: r.listed_date,
        primarySource: r.primary_source,
        sources: r.sources_json ?? [],
        sourceCount: r.source_count,
        validationStatus: r.validation_status,
        humanLockedFields: r.human_locked_fields ?? {},
        unresolvedIssues: r.unresolved_issues ?? [],
        unresolvedIssueCount: r.unresolved_issue_count,
        qualityScore: Number(r.quality_score),
        updatedAt: r.updated_at,
      })),
      counts: {
        total: Number(c?.total ?? 0),
        verified: Number(c?.verified ?? 0),
        needs_review: Number(c?.needs_review ?? 0),
        incomplete: Number(c?.incomplete ?? 0),
        quarantined: Number(c?.quarantined ?? 0),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load properties";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
