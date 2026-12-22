import { NextResponse } from "next/server";
import { query } from "@/lib/database/pool";

export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();
  try {
    const dbCheck = await query<{ now: string; table_count: string }>(
      `SELECT
         now()::text AS now,
         (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public') AS table_count`
    );

    const row = dbCheck.rows[0];
    return NextResponse.json({
      status: "ok",
      database: {
        connected: true,
        serverTime: row?.now ?? null,
        publicTableCount: Number(row?.table_count ?? 0),
        latencyMs: Date.now() - startedAt,
      },
      ai: {
        configured: Boolean(process.env.GEMINI_API_KEY),
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database check failed";
    return NextResponse.json(
      {
        status: "error",
        database: { connected: false, error: message },
      },
      { status: 503 }
    );
  }
}
