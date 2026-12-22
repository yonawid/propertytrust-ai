import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import {
  buildCanonicalCsvExport,
  type ExportMode,
} from "@/lib/export/csv-exporter";
import type { CanonicalProperty } from "@/types/property";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json(
        { error: "No active workspace found. Import data before exporting." },
        { status: 400 }
      );
    }

    const rawMode = request.nextUrl.searchParams.get("mode") ?? "exclude_quarantined";
    const mode: ExportMode =
      rawMode === "verified_only" ||
      rawMode === "all_with_status" ||
      rawMode === "exclude_quarantined"
        ? rawMode
        : "exclude_quarantined";

    const res = await query<{
      id: string;
      workspace_id: string;
      canonical_key: string;
      display_code: string;
      external_ids: string[];
      address: string;
      street_number: string | null;
      street_name: string | null;
      unit: string | null;
      city: string;
      state: string;
      zip: string | null;
      zip_plus4: string | null;
      property_type: string | null;
      beds: string | null;
      baths: string | null;
      sqft: number | null;
      year_built: number | null;
      lot_sqft: number | null;
      list_price: string | null;
      arv_estimate: string | null;
      repair_estimate: string | null;
      rent_estimate_monthly: string | null;
      days_listed: number | null;
      status: string | null;
      listed_date: string | null;
      primary_source: string | null;
      sources_json: string[];
      source_count: number;
      validation_status: CanonicalProperty["validationStatus"];
      human_locked_fields: Record<string, boolean>;
      unresolved_issues: CanonicalProperty["unresolvedIssues"];
      unresolved_issue_count: number;
      quality_score: string;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, workspace_id, canonical_key, display_code, external_ids,
              address, street_number, street_name, unit, city, state, zip, zip_plus4,
              property_type, beds, baths, sqft, year_built, lot_sqft,
              list_price, arv_estimate, repair_estimate, rent_estimate_monthly,
              days_listed, status, listed_date::text, primary_source,
              sources_json, source_count, validation_status,
              human_locked_fields, unresolved_issues, unresolved_issue_count,
              quality_score, created_at::text, updated_at::text
       FROM canonical_properties
       WHERE workspace_id = $1 AND merged_into_id IS NULL
       ORDER BY display_code ASC`,
      [workspaceId]
    );

    const properties: CanonicalProperty[] = res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      canonicalKey: r.canonical_key,
      displayCode: r.display_code,
      externalIds: r.external_ids ?? [],
      address: r.address,
      streetNumber: r.street_number,
      streetName: r.street_name,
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
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));

    const exported = buildCanonicalCsvExport(properties, mode);
    const filename = `propertytrust-clean-${mode}.csv`;

    return new NextResponse(exported.csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Included-Count": String(exported.includedCount),
        "X-Excluded-Count": String(exported.excludedCount),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to export CSV";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
