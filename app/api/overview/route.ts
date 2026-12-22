import { NextResponse } from "next/server";
import { query } from "@/lib/database/pool";
import { getReadOnlyWorkspaceId } from "@/lib/database/workspace";
import { QUALITY_FORMULA_SPEC } from "@/lib/quality/scorer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const workspaceId = await getReadOnlyWorkspaceId();
    if (!workspaceId) {
      return NextResponse.json({
        hasData: false,
        formula: QUALITY_FORMULA_SPEC,
      });
    }

    const [
      batchesRes,
      rawAggRes,
      canonAggRes,
      reviewAggRes,
      dupAggRes,
      sourceRes,
      auditAggRes,
    ] = await Promise.all([
      query(
        `SELECT id, filename, dataset_kind, status, total_rows, valid_rows,
                cleaned_rows, flagged_rows, malformed_rows,
                exact_duplicates_found, ambiguous_candidates_found,
                auto_fixed_count, before_quality_score, after_quality_score,
                summary_json, created_at
         FROM import_batches
         WHERE workspace_id = $1
         ORDER BY created_at DESC
         LIMIT 10`,
        [workspaceId]
      ),
      query<{
        total_raw: string;
        valid_raw: string;
        cleaned_raw: string;
        flagged_raw: string;
        malformed_raw: string;
        avg_raw_score: string | null;
      }>(
        `SELECT
           COUNT(*) AS total_raw,
           COUNT(*) FILTER (WHERE row_status = 'valid') AS valid_raw,
           COUNT(*) FILTER (WHERE row_status = 'cleaned') AS cleaned_raw,
           COUNT(*) FILTER (WHERE row_status = 'flagged') AS flagged_raw,
           COUNT(*) FILTER (WHERE row_status = 'malformed') AS malformed_raw,
           ROUND(AVG(quality_score), 2) AS avg_raw_score
         FROM raw_records
         WHERE workspace_id = $1`,
        [workspaceId]
      ),
      query<{
        total_canonical: string;
        verified: string;
        needs_review: string;
        incomplete: string;
        quarantined: string;
        avg_canonical_score: string | null;
        total_unresolved_issues: string;
      }>(
        `SELECT
           COUNT(*) AS total_canonical,
           COUNT(*) FILTER (WHERE validation_status = 'verified') AS verified,
           COUNT(*) FILTER (WHERE validation_status = 'needs_review') AS needs_review,
           COUNT(*) FILTER (WHERE validation_status = 'incomplete') AS incomplete,
           COUNT(*) FILTER (WHERE validation_status = 'quarantined') AS quarantined,
           ROUND(AVG(quality_score), 2) AS avg_canonical_score,
           COALESCE(SUM(unresolved_issue_count), 0) AS total_unresolved_issues
         FROM canonical_properties
         WHERE workspace_id = $1 AND merged_into_id IS NULL`,
        [workspaceId]
      ),
      query<{
        pending_total: string;
        pending_high: string;
        pending_medium: string;
        resolved_total: string;
        ai_completed: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'pending') AS pending_total,
           COUNT(*) FILTER (WHERE status = 'pending' AND priority = 'high') AS pending_high,
           COUNT(*) FILTER (WHERE status = 'pending' AND priority = 'medium') AS pending_medium,
           COUNT(*) FILTER (WHERE status <> 'pending') AS resolved_total,
           COUNT(*) FILTER (WHERE ai_status = 'completed') AS ai_completed
         FROM review_items
         WHERE workspace_id = $1`,
        [workspaceId]
      ),
      query<{
        exact_merged: string;
        ambiguous_candidates: string;
        human_merged: string;
        distinct_units_protected: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE match_tier = 'exact_normalized') AS exact_merged,
           COUNT(*) FILTER (WHERE requires_human_review = true) AS ambiguous_candidates,
           COUNT(*) FILTER (WHERE resolution_status = 'merged') AS human_merged,
           COUNT(*) FILTER (WHERE match_tier = 'distinct_units_blocked') AS distinct_units_protected
         FROM duplicate_candidates
         WHERE workspace_id = $1`,
        [workspaceId]
      ),
      query<{
        source: string;
        total_records: string;
        clean_rows: string;
        flagged_rows: string;
        avg_score: string | null;
      }>(
        `SELECT
           COALESCE(normalized_source, 'Unknown Source') AS source,
           COUNT(*) AS total_records,
           COUNT(*) FILTER (WHERE row_status IN ('valid', 'cleaned')) AS clean_rows,
           COUNT(*) FILTER (WHERE row_status IN ('flagged', 'malformed')) AS flagged_rows,
           ROUND(AVG(quality_score), 2) AS avg_score
         FROM raw_records
         WHERE workspace_id = $1
         GROUP BY COALESCE(normalized_source, 'Unknown Source')
         ORDER BY AVG(quality_score) DESC NULLS LAST`,
        [workspaceId]
      ),
      query<{
        total_events: string;
        deterministic_events: string;
        ai_events: string;
        human_events: string;
      }>(
        `SELECT
           COUNT(*) AS total_events,
           COUNT(*) FILTER (WHERE method = 'deterministic') AS deterministic_events,
           COUNT(*) FILTER (WHERE method = 'ai_assisted') AS ai_events,
           COUNT(*) FILTER (WHERE method IN ('human_approved', 'human_manual')) AS human_events
         FROM audit_events
         WHERE workspace_id = $1`,
        [workspaceId]
      ),
    ]);

    const raw = rawAggRes.rows[0];
    const canon = canonAggRes.rows[0];
    const rev = reviewAggRes.rows[0];
    const dup = dupAggRes.rows[0];
    const aud = auditAggRes.rows[0];

    const totalRaw = Number(raw?.total_raw ?? 0);
    const totalCanonical = Number(canon?.total_canonical ?? 0);
    const latestBatch = batchesRes.rows[0] ?? null;

    // Aggregate before-score from batch weighted average (accounts for duplicate bloat accurately)
    let beforeScore = Number(raw?.avg_raw_score ?? 0);
    if (batchesRes.rows.length > 0) {
      let weightedSum = 0;
      let rowSum = 0;
      for (const b of batchesRes.rows) {
        if (b.before_quality_score !== null && b.total_rows > 0) {
          weightedSum += Number(b.before_quality_score) * Number(b.total_rows);
          rowSum += Number(b.total_rows);
        }
      }
      if (rowSum > 0) {
        beforeScore = Math.round((weightedSum / rowSum) * 100) / 100;
      }
    }

    const afterScore = Number(canon?.avg_canonical_score ?? 0);
    const nonMalformedRaw = totalRaw - Number(raw?.malformed_raw ?? 0);
    const deduplicationReductionPct =
      nonMalformedRaw > 0
        ? Math.round(((nonMalformedRaw - totalCanonical) / nonMalformedRaw) * 1000) /
          10
        : 0;

    return NextResponse.json({
      hasData: totalRaw > 0,
      workspaceId,
      formula: QUALITY_FORMULA_SPEC,
      metrics: {
        totalRawRecords: totalRaw,
        validRawRecords: Number(raw?.valid_raw ?? 0),
        cleanedRawRecords: Number(raw?.cleaned_raw ?? 0),
        flaggedRawRecords: Number(raw?.flagged_raw ?? 0),
        malformedRawRecords: Number(raw?.malformed_raw ?? 0),
        canonicalProperties: totalCanonical,
        verifiedProperties: Number(canon?.verified ?? 0),
        needsReviewProperties: Number(canon?.needs_review ?? 0),
        incompleteProperties: Number(canon?.incomplete ?? 0),
        quarantinedProperties: Number(canon?.quarantined ?? 0),
        unresolvedIssuesRemaining: Number(canon?.total_unresolved_issues ?? 0),
        confirmedExactDuplicates: Number(dup?.exact_merged ?? 0),
        ambiguousDuplicateCandidates: Number(dup?.ambiguous_candidates ?? 0),
        humanConfirmedMerges: Number(dup?.human_merged ?? 0),
        distinctUnitsProtected: Number(dup?.distinct_units_protected ?? 0),
        pendingReviews: Number(rev?.pending_total ?? 0),
        pendingHighPriorityReviews: Number(rev?.pending_high ?? 0),
        pendingMediumPriorityReviews: Number(rev?.pending_medium ?? 0),
        resolvedReviews: Number(rev?.resolved_total ?? 0),
        aiEvaluatedReviews: Number(rev?.ai_completed ?? 0),
        autoCorrectedIssues: Number(aud?.deterministic_events ?? 0),
        totalAuditEvents: Number(aud?.total_events ?? 0),
        humanAuditEvents: Number(aud?.human_events ?? 0),
        beforeQualityScore: beforeScore,
        afterQualityScore: afterScore,
        deduplicationReductionPct,
      },
      latestBatchSummary: latestBatch?.summary_json ?? null,
      sourceScorecard: sourceRes.rows.map((s) => ({
        source: s.source,
        totalRecords: Number(s.total_records),
        cleanRows: Number(s.clean_rows),
        flaggedRows: Number(s.flagged_rows),
        avgQualityScore: Number(s.avg_score ?? 0),
      })),
      recentImports: batchesRes.rows.map((b) => ({
        id: b.id,
        filename: b.filename,
        datasetKind: b.dataset_kind,
        status: b.status,
        totalRows: b.total_rows,
        malformedRows: b.malformed_rows,
        exactDuplicatesFound: b.exact_duplicates_found,
        ambiguousCandidatesFound: b.ambiguous_candidates_found,
        autoFixedCount: b.auto_fixed_count,
        beforeQualityScore: Number(b.before_quality_score ?? 0),
        afterQualityScore: Number(b.after_quality_score ?? 0),
        createdAt: b.created_at,
      })),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load overview metrics";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
