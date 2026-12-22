import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json({ events: [], total: 0 });
    }

    const method = request.nextUrl.searchParams.get("method") ?? "all";
    const search = (request.nextUrl.searchParams.get("search") ?? "").trim();

    const conditions: string[] = ["a.workspace_id = $1"];
    const params: unknown[] = [workspaceId];

    if (
      method === "deterministic" ||
      method === "ai_assisted" ||
      method === "human_approved" ||
      method === "human_manual"
    ) {
      params.push(method);
      conditions.push(`a.method = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      const p = `$${params.length}`;
      conditions.push(
        `(a.field_name ILIKE ${p} OR a.reason ILIKE ${p} OR COALESCE(a.source, '') ILIKE ${p} OR COALESCE(p.address, '') ILIKE ${p} OR COALESCE(p.display_code, '') ILIKE ${p})`
      );
    }

    const [eventsRes, totalRes] = await Promise.all([
      query(
        `SELECT a.id, a.source, a.field_name, a.original_value, a.updated_value,
                a.reason, a.method, a.review_decision_id, a.created_at,
                p.display_code AS property_code,
                p.address AS property_address,
                p.city AS property_city,
                p.state AS property_state,
                r.raw_record_id
         FROM audit_events a
         LEFT JOIN canonical_properties p ON p.id = a.canonical_property_id
         LEFT JOIN raw_records r ON r.id = a.raw_record_id
         WHERE ${conditions.join(" AND ")}
         ORDER BY a.created_at DESC
         LIMIT 250`,
        params
      ),
      query<{ total: string }>(
        `SELECT COUNT(*) AS total
         FROM audit_events a
         LEFT JOIN canonical_properties p ON p.id = a.canonical_property_id
         WHERE ${conditions.join(" AND ")}`,
        params
      ),
    ]);

    return NextResponse.json({
      events: eventsRes.rows,
      total: Number(totalRes.rows[0]?.total ?? 0),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load audit trail";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
