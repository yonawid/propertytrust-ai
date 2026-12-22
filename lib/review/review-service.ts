import { z } from "zod";
import { query, withTransaction } from "@/lib/database/pool";
import {
  evaluateAmbiguousMatchWithAi,
  evaluateConflictWithAi,
} from "@/lib/ai/gemini-advisor";
import type { PropertySnapshotForAi } from "@/lib/ai/guardrails";
import type { AiAdvisorOutcome } from "@/lib/ai/schemas";
import { isPlausiblePrice, isPlausibleSqft } from "@/lib/validation/validator";
import type {
  RecordIssue,
  ReviewAction,
  ReviewStatus,
  ValidationStatus,
} from "@/types/property";

export class ReviewNotFoundError extends Error {
  constructor(message = "Review item not found in this workspace.") {
    super(message);
    this.name = "ReviewNotFoundError";
  }
}

export class ReviewAlreadyResolvedError extends Error {
  constructor(
    message = "This review item has already been resolved and cannot be applied twice."
  ) {
    super(message);
    this.name = "ReviewAlreadyResolvedError";
  }
}

export class ReviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewValidationError";
  }
}

export const ResolveReviewInputSchema = z.object({
  action: z.enum([
    "approve",
    "reject",
    "keep_separate",
    "select_source",
    "manual_edit",
  ]),
  selectedValues: z
    .record(z.string(), z.union([z.string(), z.number(), z.null()]))
    .optional()
    .default({}),
  note: z.string().trim().max(500).optional(),
});

export type ResolveReviewInput = z.infer<typeof ResolveReviewInputSchema>;

interface CanonicalDbRow {
  id: string;
  workspace_id: string;
  display_code: string;
  external_ids: string[];
  address: string;
  street_number: string | null;
  street_name: string | null;
  unit: string | null;
  city: string;
  state: string;
  zip: string | null;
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
  status: string | null;
  sources_json: string[];
  source_count: number;
  validation_status: ValidationStatus;
  human_locked_fields: Record<string, boolean>;
  unresolved_issues: RecordIssue[];
  unresolved_issue_count: number;
  quality_score: string;
}

function toAiSnapshot(row: CanonicalDbRow): PropertySnapshotForAi {
  return {
    displayCode: row.display_code,
    address: row.address,
    streetNumber: row.street_number,
    streetName: row.street_name,
    unit: row.unit,
    city: row.city,
    state: row.state,
    zip: row.zip,
    propertyType: row.property_type,
    beds: row.beds !== null ? Number(row.beds) : null,
    baths: row.baths !== null ? Number(row.baths) : null,
    sqft: row.sqft,
    yearBuilt: row.year_built,
    lotSqft: row.lot_sqft,
    listPrice: row.list_price !== null ? Number(row.list_price) : null,
    arvEstimate: row.arv_estimate !== null ? Number(row.arv_estimate) : null,
    repairEstimate:
      row.repair_estimate !== null ? Number(row.repair_estimate) : null,
    rentEstimateMonthly:
      row.rent_estimate_monthly !== null
        ? Number(row.rent_estimate_monthly)
        : null,
    status: row.status,
    sources: Array.isArray(row.sources_json) ? row.sources_json : [],
  };
}

export function recomputeCanonicalHealth(params: {
  address: string;
  city: string;
  state: string;
  zip: string | null;
  propertyType: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  listPrice: number | null;
  arvEstimate: number | null;
  unresolvedIssues: RecordIssue[];
}): {
  validationStatus: ValidationStatus;
  unresolvedIssueCount: number;
  qualityScore: number;
} {
  const remaining = params.unresolvedIssues;
  const hasOutlier = remaining.some((i) => i.category === "outlier");
  const hasConflict = remaining.some((i) => i.category === "conflict");

  let validationStatus: ValidationStatus;
  if (hasOutlier) {
    validationStatus = "quarantined";
  } else if (hasConflict) {
    validationStatus = "needs_review";
  } else if (remaining.length > 0) {
    validationStatus = "incomplete";
  } else {
    validationStatus = "verified";
  }

  const validityFails = [
    remaining.some((i) => i.code === "outlier_list_price"),
    remaining.some((i) => i.code === "outlier_sqft"),
    remaining.some(
      (i) => i.code === "invalid_zip_truncated" || i.code === "invalid_zip_format"
    ),
    false,
    !params.state,
  ].filter(Boolean).length;
  const validityScore = ((5 - validityFails) / 5) * 40;

  const corePresent = [
    params.address,
    params.city,
    params.state,
    params.zip,
    params.propertyType,
    params.beds,
    params.baths,
    isPlausibleSqft(params.sqft) ? params.sqft : null,
    isPlausiblePrice(params.listPrice, params.arvEstimate)
      ? params.listPrice
      : null,
  ].filter((v) => v !== null && v !== "").length;
  const completenessScore = (corePresent / 9) * 30;
  const standardizationScore = 15;
  const resolutionScore = hasConflict || hasOutlier ? 0 : 15;

  const qualityScore =
    Math.round(
      (validityScore + completenessScore + standardizationScore + resolutionScore) *
        100
    ) / 100;

  return {
    validationStatus,
    unresolvedIssueCount: remaining.length,
    qualityScore,
  };
}

/**
 * Runs Gemini structured analysis with deterministic verification guardrails on
 * a single review item and persists the advisory output (never mutating canonical data).
 */
export async function analyzeReviewItemWithAi(
  workspaceId: string,
  reviewItemId: string
): Promise<AiAdvisorOutcome> {
  const itemRes = await query<{
    id: string;
    item_type: string;
    canonical_property_id: string;
    secondary_canonical_id: string | null;
    duplicate_candidate_id: string | null;
    field_diffs: Array<{
      field: string;
      values: Array<{
        value: string | number | null;
        sources: string[];
        isOutlier?: boolean;
      }>;
      recommendedValue: string | number | null;
    }>;
    proposed_resolution: Record<string, unknown>;
  }>(
    `SELECT id, item_type, canonical_property_id, secondary_canonical_id,
            duplicate_candidate_id, field_diffs, proposed_resolution
     FROM review_items
     WHERE id = $1 AND workspace_id = $2`,
    [reviewItemId, workspaceId]
  );

  if (itemRes.rows.length === 0) {
    throw new ReviewNotFoundError();
  }

  const item = itemRes.rows[0];
  const primaryRes = await query<CanonicalDbRow>(
    `SELECT * FROM canonical_properties WHERE id = $1 AND workspace_id = $2`,
    [item.canonical_property_id, workspaceId]
  );
  if (primaryRes.rows.length === 0) {
    throw new ReviewNotFoundError("Primary property not found.");
  }
  const primary = primaryRes.rows[0];

  let outcome: AiAdvisorOutcome;

  if (item.item_type === "ambiguous_duplicate" && item.secondary_canonical_id) {
    const secondaryRes = await query<CanonicalDbRow>(
      `SELECT * FROM canonical_properties WHERE id = $1 AND workspace_id = $2`,
      [item.secondary_canonical_id, workspaceId]
    );
    if (secondaryRes.rows.length === 0) {
      throw new ReviewNotFoundError("Secondary candidate property not found.");
    }
    const secondary = secondaryRes.rows[0];
    const proposed = item.proposed_resolution ?? {};

    outcome = await evaluateAmbiguousMatchWithAi({
      left: toAiSnapshot(primary),
      right: toAiSnapshot(secondary),
      heuristicScore: Number(proposed.heuristicScore ?? 0.75),
      matchTier: String(proposed.matchTier ?? "ambiguous_fuzzy"),
    });
  } else if (
    item.item_type === "price_conflict" ||
    item.item_type === "attribute_conflict"
  ) {
    const diff = item.field_diffs?.[0];
    outcome = await evaluateConflictWithAi({
      property: toAiSnapshot(primary),
      field: diff?.field ?? "list_price",
      competingOptions: diff?.values ?? [],
      proposedValue: diff?.recommendedValue ?? null,
    });
  } else {
    return {
      status: "unavailable",
      analysis: null,
      error: "AI analysis is reserved for ambiguous matches and multi-source conflicts.",
    };
  }

  // Persist advisory analysis + audit event
  await query(
    `UPDATE review_items
     SET ai_status = $1,
         ai_analysis = $2::jsonb
     WHERE id = $3 AND workspace_id = $4`,
    [
      outcome.status,
      JSON.stringify(
        outcome.analysis ?? {
          unavailableReason: outcome.error ?? "AI service unavailable",
          checkedAt: new Date().toISOString(),
        }
      ),
      reviewItemId,
      workspaceId,
    ]
  );

  if (item.duplicate_candidate_id) {
    await query(
      `UPDATE duplicate_candidates
       SET ai_status = $1,
           ai_recommendation = $2::jsonb
       WHERE id = $3 AND workspace_id = $4`,
      [
        outcome.status,
        JSON.stringify(outcome.analysis ?? { unavailableReason: outcome.error }),
        item.duplicate_candidate_id,
        workspaceId,
      ]
    );
  }

  if (outcome.status === "completed" && outcome.analysis) {
    const overrideNote =
      outcome.analysis.guardrailOverrides.length > 0
        ? ` [Guardrail override: ${outcome.analysis.guardrailOverrides.join("; ")}]`
        : "";
    await query(
      `INSERT INTO audit_events (
         workspace_id, canonical_property_id, source, field_name,
         original_value, updated_value, reason, method
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ai_assisted')`,
      [
        workspaceId,
        item.canonical_property_id,
        `Gemini (${outcome.analysis.model})`,
        item.item_type,
        null,
        `${outcome.analysis.verdict} -> ${outcome.analysis.recommendedAction}`,
        `AI advisory recommendation generated (requires human confirmation).${overrideNote}`,
      ]
    );
  }

  return outcome;
}

/**
 * Bounded parallel AI enrichment after import (max 6 high-priority items,
 * concurrency 3) so imports stay fast and resilient against API latency/outages.
 */
export async function enrichPendingReviewsWithAi(
  workspaceId: string,
  reviewItemIds: string[],
  maxItems = 6
): Promise<{ attempted: number; completed: number; unavailable: number }> {
  if (reviewItemIds.length === 0) {
    return { attempted: 0, completed: 0, unavailable: 0 };
  }

  const eligibleRes = await query<{ id: string }>(
    `SELECT id
     FROM review_items
     WHERE workspace_id = $1
       AND id = ANY($2::uuid[])
       AND status = 'pending'
       AND ai_status = 'pending'
     ORDER BY priority ASC, created_at ASC
     LIMIT $3`,
    [workspaceId, reviewItemIds, maxItems]
  );

  const ids = eligibleRes.rows.map((r) => r.id);
  let completed = 0;
  let unavailable = 0;

  // Process in chunks of 3 for fast latency without hammering free-tier RPS
  for (let i = 0; i < ids.length; i += 3) {
    const chunk = ids.slice(i, i + 3);
    const results = await Promise.allSettled(
      chunk.map((id) => analyzeReviewItemWithAi(workspaceId, id))
    );
    for (const r of results) {
      if (r.status === "fulfilled" && r.value.status === "completed") {
        completed++;
      } else {
        unavailable++;
      }
    }
  }

  return { attempted: ids.length, completed, unavailable };
}

const EDITABLE_FIELD_MAP: Record<
  string,
  { column: string; type: "number" | "integer" | "zip" | "string"; issueCodes: string[] }
> = {
  list_price: {
    column: "list_price",
    type: "number",
    issueCodes: ["price_conflict", "outlier_list_price", "missing_list_price", "suspicious_price_above_arv"],
  },
  sqft: {
    column: "sqft",
    type: "integer",
    issueCodes: ["outlier_sqft", "missing_sqft"],
  },
  zip: {
    column: "zip",
    type: "zip",
    issueCodes: ["missing_zip", "invalid_zip_truncated", "invalid_zip_format"],
  },
  beds: {
    column: "beds",
    type: "number",
    issueCodes: ["missing_beds", "outlier_beds", "invalid_beds"],
  },
  baths: {
    column: "baths",
    type: "number",
    issueCodes: ["missing_baths", "outlier_baths", "invalid_baths"],
  },
  arv_estimate: {
    column: "arv_estimate",
    type: "number",
    issueCodes: [],
  },
  repair_estimate: {
    column: "repair_estimate",
    type: "number",
    issueCodes: [],
  },
  rent_estimate_monthly: {
    column: "rent_estimate_monthly",
    type: "number",
    issueCodes: [],
  },
  status: {
    column: "status",
    type: "string",
    issueCodes: [],
  },
};

function parseValidatedFieldValue(
  field: string,
  raw: string | number | null
): string | number {
  const spec = EDITABLE_FIELD_MAP[field];
  if (!spec) {
    throw new ReviewValidationError(`Field "${field}" cannot be edited.`);
  }
  if (raw === null || String(raw).trim() === "") {
    throw new ReviewValidationError(`Please provide a non-empty value for "${field}".`);
  }

  if (spec.type === "zip") {
    const s = String(raw).trim();
    if (!/^\d{5}$/.test(s)) {
      throw new ReviewValidationError(`ZIP code must be a valid 5-digit US ZIP (got "${s}").`);
    }
    return s;
  }

  if (spec.type === "number" || spec.type === "integer") {
    const cleaned = String(raw).replace(/[$,\s]/g, "");
    const num = Number(cleaned);
    if (!Number.isFinite(num)) {
      throw new ReviewValidationError(`"${field}" must be a valid number.`);
    }
    if (field === "list_price" && !isPlausiblePrice(num)) {
      throw new ReviewValidationError(
        `List price ($${num.toLocaleString()}) is outside plausible domain bounds ($10,000–$5,000,000).`
      );
    }
    if (field === "sqft" && !isPlausibleSqft(num)) {
      throw new ReviewValidationError(
        `Square footage (${num}) is outside plausible domain bounds (300–15,000 sqft).`
      );
    }
    if ((field === "beds" || field === "baths") && (num < 0 || num > 20)) {
      throw new ReviewValidationError(`"${field}" must be between 0 and 20.`);
    }
    if (
      (field === "arv_estimate" ||
        field === "repair_estimate" ||
        field === "rent_estimate_monthly") &&
      num < 0
    ) {
      throw new ReviewValidationError(`"${field}" cannot be negative.`);
    }
    return spec.type === "integer" ? Math.round(num) : Math.round(num * 100) / 100;
  }

  return String(raw).trim().slice(0, 80);
}

/**
 * Resolves a human review item inside an ACID PostgreSQL transaction with
 * strict idempotency (FOR UPDATE status check + UNIQUE review_decisions constraint).
 */
export async function resolveReviewItem(params: {
  workspaceId: string;
  reviewItemId: string;
  input: ResolveReviewInput;
}): Promise<{
  decisionId: string;
  reviewItemId: string;
  status: ReviewStatus;
  canonicalPropertyId: string;
  validationStatus: ValidationStatus;
  qualityScore: number;
}> {
  const { workspaceId, reviewItemId } = params;
  const { action, selectedValues, note } = ResolveReviewInputSchema.parse(
    params.input
  );

  return withTransaction(async (client) => {
    // 1. Lock the review item row to prevent race conditions / double execution
    const itemRes = await client.query<{
      id: string;
      item_type: string;
      status: ReviewStatus;
      canonical_property_id: string;
      secondary_canonical_id: string | null;
      duplicate_candidate_id: string | null;
      proposed_resolution: Record<string, unknown>;
    }>(
      `SELECT id, item_type, status, canonical_property_id,
              secondary_canonical_id, duplicate_candidate_id, proposed_resolution
       FROM review_items
       WHERE id = $1 AND workspace_id = $2
       FOR UPDATE`,
      [reviewItemId, workspaceId]
    );

    if (itemRes.rows.length === 0) {
      throw new ReviewNotFoundError();
    }

    const item = itemRes.rows[0];
    if (item.status !== "pending") {
      throw new ReviewAlreadyResolvedError();
    }

    // 2. Lock primary canonical property
    const propRes = await client.query<CanonicalDbRow>(
      `SELECT * FROM canonical_properties
       WHERE id = $1 AND workspace_id = $2
       FOR UPDATE`,
      [item.canonical_property_id, workspaceId]
    );
    if (propRes.rows.length === 0) {
      throw new ReviewNotFoundError("Canonical property not found.");
    }
    const primary = propRes.rows[0];

    // 3. Insert immutable review_decisions record (UNIQUE(review_item_id) enforces DB idempotency)
    const decRes = await client.query<{ id: string }>(
      `INSERT INTO review_decisions (
         workspace_id, review_item_id, action, selected_values, note
       )
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING id`,
      [
        workspaceId,
        reviewItemId,
        action,
        JSON.stringify(selectedValues),
        note ?? null,
      ]
    );
    const decisionId = decRes.rows[0].id;

    const auditMethod =
      action === "manual_edit" ? "human_manual" : "human_approved";

    let finalReviewStatus: ReviewStatus;
    let updatedValidationStatus = primary.validation_status;
    let updatedQualityScore = Number(primary.quality_score);

    // 4. Branch by review item type & human action
    if (item.item_type === "ambiguous_duplicate") {
      if (action === "approve") {
        // Human confirmed: merge secondary property INTO primary while preserving all raw_records
        if (!item.secondary_canonical_id) {
          throw new ReviewValidationError("Secondary property reference is missing.");
        }
        const secRes = await client.query<CanonicalDbRow>(
          `SELECT * FROM canonical_properties
           WHERE id = $1 AND workspace_id = $2
           FOR UPDATE`,
          [item.secondary_canonical_id, workspaceId]
        );
        if (secRes.rows.length === 0) {
          throw new ReviewNotFoundError("Secondary property not found.");
        }
        const secondary = secRes.rows[0];

        // Re-link immutable raw_records from secondary -> primary
        await client.query(
          `UPDATE raw_records
           SET canonical_property_id = $1
           WHERE workspace_id = $2 AND canonical_property_id = $3`,
          [primary.id, workspaceId, secondary.id]
        );

        // Soft-merge secondary (never hard-deleted so provenance remains intact)
        await client.query(
          `UPDATE canonical_properties
           SET merged_into_id = $1, updated_at = now()
           WHERE id = $2 AND workspace_id = $3`,
          [primary.id, secondary.id, workspaceId]
        );

        const combinedSources = Array.from(
          new Set([
            ...(primary.sources_json ?? []),
            ...(secondary.sources_json ?? []),
          ])
        );
        const combinedExtIds = Array.from(
          new Set([
            ...(primary.external_ids ?? []),
            ...(secondary.external_ids ?? []),
          ])
        );

        // Fill missing non-locked fields on primary from secondary
        const mergedZip = primary.zip ?? secondary.zip;
        const mergedBeds =
          primary.beds !== null
            ? Number(primary.beds)
            : secondary.beds !== null
              ? Number(secondary.beds)
              : null;
        const mergedBaths =
          primary.baths !== null
            ? Number(primary.baths)
            : secondary.baths !== null
              ? Number(secondary.baths)
              : null;
        const mergedSqft = primary.sqft ?? secondary.sqft;
        const mergedPrice =
          primary.list_price !== null
            ? Number(primary.list_price)
            : secondary.list_price !== null
              ? Number(secondary.list_price)
              : null;

        const clearedIssues = (primary.unresolved_issues ?? []).filter((iss) => {
          if (iss.field === "zip" && mergedZip) return false;
          if (iss.field === "beds" && mergedBeds !== null) return false;
          if (iss.field === "baths" && mergedBaths !== null) return false;
          if (iss.field === "sqft" && mergedSqft !== null) return false;
          if (iss.field === "list_price" && mergedPrice !== null) return false;
          return true;
        });

        const health = recomputeCanonicalHealth({
          address: primary.address,
          city: primary.city,
          state: primary.state,
          zip: mergedZip,
          propertyType: primary.property_type ?? secondary.property_type,
          beds: mergedBeds,
          baths: mergedBaths,
          sqft: mergedSqft,
          listPrice: mergedPrice,
          arvEstimate:
            primary.arv_estimate !== null ? Number(primary.arv_estimate) : null,
          unresolvedIssues: clearedIssues,
        });

        await client.query(
          `UPDATE canonical_properties
           SET zip = $1,
               beds = $2,
               baths = $3,
               sqft = $4,
               list_price = $5,
               sources_json = $6::jsonb,
               source_count = $7,
               external_ids = $8::jsonb,
               unresolved_issues = $9::jsonb,
               unresolved_issue_count = $10,
               validation_status = $11,
               quality_score = $12,
               updated_at = now()
           WHERE id = $13`,
          [
            mergedZip,
            mergedBeds,
            mergedBaths,
            mergedSqft,
            mergedPrice,
            JSON.stringify(combinedSources),
            combinedSources.length,
            JSON.stringify(combinedExtIds),
            JSON.stringify(clearedIssues),
            health.unresolvedIssueCount,
            health.validationStatus,
            health.qualityScore,
            primary.id,
          ]
        );

        if (item.duplicate_candidate_id) {
          await client.query(
            `UPDATE duplicate_candidates
             SET resolution_status = 'merged', resolved_at = now()
             WHERE id = $1`,
            [item.duplicate_candidate_id]
          );
        }

        // Dismiss remaining open review items pointing purely to the merged secondary
        await client.query(
          `UPDATE review_items
           SET status = 'approved', resolved_at = now()
           WHERE workspace_id = $1 AND canonical_property_id = $2 AND status = 'pending' AND id <> $3`,
          [workspaceId, secondary.id, reviewItemId]
        );

        await client.query(
          `INSERT INTO audit_events (
             workspace_id, canonical_property_id, review_decision_id,
             source, field_name, original_value, updated_value, reason, method
           )
           VALUES ($1, $2, $3, 'Human Reviewer', 'entity_merge', $4, $5, $6, $7)`,
          [
            workspaceId,
            primary.id,
            decisionId,
            `${secondary.display_code} (${secondary.address})`,
            `Merged into ${primary.display_code} (${primary.address})`,
            note || "Human reviewer confirmed ambiguous duplicate pair represents the same property",
            auditMethod,
          ]
        );

        finalReviewStatus = "approved";
        updatedValidationStatus = health.validationStatus;
        updatedQualityScore = health.qualityScore;
      } else {
        // keep_separate or reject -> keep distinct!
        if (item.duplicate_candidate_id) {
          await client.query(
            `UPDATE duplicate_candidates
             SET resolution_status = 'kept_separate', resolved_at = now()
             WHERE id = $1`,
            [item.duplicate_candidate_id]
          );
        }

        await client.query(
          `INSERT INTO audit_events (
             workspace_id, canonical_property_id, review_decision_id,
             source, field_name, original_value, updated_value, reason, method
           )
           VALUES ($1, $2, $3, 'Human Reviewer', 'entity_merge', $4, 'kept_separate', $5, $6)`,
          [
            workspaceId,
            primary.id,
            decisionId,
            item.secondary_canonical_id,
            note || "Human reviewer confirmed records are distinct properties and kept them separate",
            auditMethod,
          ]
        );

        finalReviewStatus = action === "reject" ? "rejected" : "kept_separate";
      }
    } else {
      // Price conflict, attribute conflict, critical outlier, or missing/invalid field
      if (action === "reject") {
        // Keep current state, mark review item rejected/acknowledged
        await client.query(
          `INSERT INTO audit_events (
             workspace_id, canonical_property_id, review_decision_id,
             source, field_name, original_value, updated_value, reason, method
           )
           VALUES ($1, $2, $3, 'Human Reviewer', $4, $5, $5, $6, 'human_approved')`,
          [
            workspaceId,
            primary.id,
            decisionId,
            item.item_type,
            primary.validation_status,
            note || "Human reviewer rejected proposed change and retained current canonical status",
          ]
        );
        finalReviewStatus = "rejected";
      } else {
        // Determine fields to apply: either explicit selectedValues or proposed_resolution
        const fieldsToApply: Record<string, string | number | null> = {};
        if (Object.keys(selectedValues).length > 0) {
          for (const [k, v] of Object.entries(selectedValues)) {
            if (EDITABLE_FIELD_MAP[k] && v !== null && String(v).trim() !== "") {
              fieldsToApply[k] = v;
            }
          }
        } else if (action === "approve" && item.proposed_resolution) {
          for (const [k, v] of Object.entries(item.proposed_resolution)) {
            if (
              EDITABLE_FIELD_MAP[k] &&
              v !== null &&
              v !== undefined &&
              String(v).trim() !== ""
            ) {
              fieldsToApply[k] = v as string | number;
            }
          }
        }

        if (Object.keys(fieldsToApply).length === 0) {
          throw new ReviewValidationError(
            "Please select a source value or enter at least one valid field value to resolve this item."
          );
        }

        const nextValues: Record<string, string | number> = {};
        const clearedIssueCodes = new Set<string>();
        const nextLocked: Record<string, boolean> = {
          ...(primary.human_locked_fields ?? {}),
        };

        for (const [field, rawVal] of Object.entries(fieldsToApply)) {
          const validated = parseValidatedFieldValue(field, rawVal);
          nextValues[field] = validated;
          nextLocked[field] = true;
          for (const code of EDITABLE_FIELD_MAP[field].issueCodes) {
            clearedIssueCodes.add(code);
          }
        }

        const remainingIssues = (primary.unresolved_issues ?? []).filter(
          (iss) => !clearedIssueCodes.has(iss.code)
        );

        const nextZip =
          nextValues.zip !== undefined ? String(nextValues.zip) : primary.zip;
        const nextBeds =
          nextValues.beds !== undefined
            ? Number(nextValues.beds)
            : primary.beds !== null
              ? Number(primary.beds)
              : null;
        const nextBaths =
          nextValues.baths !== undefined
            ? Number(nextValues.baths)
            : primary.baths !== null
              ? Number(primary.baths)
              : null;
        const nextSqft =
          nextValues.sqft !== undefined ? Number(nextValues.sqft) : primary.sqft;
        const nextListPrice =
          nextValues.list_price !== undefined
            ? Number(nextValues.list_price)
            : primary.list_price !== null
              ? Number(primary.list_price)
              : null;
        const nextArv =
          nextValues.arv_estimate !== undefined
            ? Number(nextValues.arv_estimate)
            : primary.arv_estimate !== null
              ? Number(primary.arv_estimate)
              : null;
        const nextRepair =
          nextValues.repair_estimate !== undefined
            ? Number(nextValues.repair_estimate)
            : primary.repair_estimate !== null
              ? Number(primary.repair_estimate)
              : null;
        const nextRent =
          nextValues.rent_estimate_monthly !== undefined
            ? Number(nextValues.rent_estimate_monthly)
            : primary.rent_estimate_monthly !== null
              ? Number(primary.rent_estimate_monthly)
              : null;
        const nextStatus =
          nextValues.status !== undefined
            ? String(nextValues.status)
            : primary.status;

        const health = recomputeCanonicalHealth({
          address: primary.address,
          city: primary.city,
          state: primary.state,
          zip: nextZip,
          propertyType: primary.property_type,
          beds: nextBeds,
          baths: nextBaths,
          sqft: nextSqft,
          listPrice: nextListPrice,
          arvEstimate: nextArv,
          unresolvedIssues: remainingIssues,
        });

        await client.query(
          `UPDATE canonical_properties
           SET zip = $1,
               beds = $2,
               baths = $3,
               sqft = $4,
               list_price = $5,
               arv_estimate = $6,
               repair_estimate = $7,
               rent_estimate_monthly = $8,
               status = $9,
               human_locked_fields = $10::jsonb,
               unresolved_issues = $11::jsonb,
               unresolved_issue_count = $12,
               validation_status = $13,
               quality_score = $14,
               updated_at = now()
           WHERE id = $15`,
          [
            nextZip,
            nextBeds,
            nextBaths,
            nextSqft,
            nextListPrice,
            nextArv,
            nextRepair,
            nextRent,
            nextStatus,
            JSON.stringify(nextLocked),
            JSON.stringify(remainingIssues),
            health.unresolvedIssueCount,
            health.validationStatus,
            health.qualityScore,
            primary.id,
          ]
        );

        // Write field-level audit events for every modified field
        const previousSnapshot: Record<string, unknown> = {
          zip: primary.zip,
          beds: primary.beds,
          baths: primary.baths,
          sqft: primary.sqft,
          list_price: primary.list_price,
          arv_estimate: primary.arv_estimate,
          repair_estimate: primary.repair_estimate,
          rent_estimate_monthly: primary.rent_estimate_monthly,
          status: primary.status,
        };

        for (const [field, val] of Object.entries(nextValues)) {
          const prev = previousSnapshot[field];
          await client.query(
            `INSERT INTO audit_events (
               workspace_id, canonical_property_id, review_decision_id,
               source, field_name, original_value, updated_value, reason, method
             )
             VALUES ($1, $2, $3, 'Human Reviewer', $4, $5, $6, $7, $8)`,
            [
              workspaceId,
              primary.id,
              decisionId,
              field,
              prev === null || prev === undefined ? null : String(prev),
              String(val),
              note ||
                (action === "manual_edit"
                  ? `Manually corrected ${field} in Review Queue (field locked against future auto-overwrite)`
                  : `Approved ${field} resolution in Review Queue (field locked against future auto-overwrite)`),
              auditMethod,
            ]
          );
        }

        finalReviewStatus = action === "manual_edit" ? "edited" : "approved";
        updatedValidationStatus = health.validationStatus;
        updatedQualityScore = health.qualityScore;
      }
    }

    // 5. Mark review item resolved
    await client.query(
      `UPDATE review_items
       SET status = $1, resolved_at = now()
       WHERE id = $2`,
      [finalReviewStatus, reviewItemId]
    );

    return {
      decisionId,
      reviewItemId,
      status: finalReviewStatus,
      canonicalPropertyId: primary.id,
      validationStatus: updatedValidationStatus,
      qualityScore: updatedQualityScore,
    };
  });
}

/**
 * Direct property update endpoint helper (used for adjusting ARV/Repair/Rent
 * estimate assumptions or editing property fields from the Properties drawer).
 */
export async function updateCanonicalProperty(params: {
  workspaceId: string;
  propertyId: string;
  updates: Record<string, string | number | null>;
  note?: string;
}): Promise<{
  id: string;
  validationStatus: ValidationStatus;
  qualityScore: number;
}> {
  const { workspaceId, propertyId, updates, note } = params;

  return withTransaction(async (client) => {
    const propRes = await client.query<CanonicalDbRow>(
      `SELECT * FROM canonical_properties
       WHERE id = $1 AND workspace_id = $2 AND merged_into_id IS NULL
       FOR UPDATE`,
      [propertyId, workspaceId]
    );
    if (propRes.rows.length === 0) {
      throw new ReviewNotFoundError("Property not found.");
    }
    const primary = propRes.rows[0];

    const nextValues: Record<string, string | number> = {};
    const clearedIssueCodes = new Set<string>();
    const nextLocked: Record<string, boolean> = {
      ...(primary.human_locked_fields ?? {}),
    };

    for (const [field, rawVal] of Object.entries(updates)) {
      if (!EDITABLE_FIELD_MAP[field]) continue;
      if (rawVal === undefined || rawVal === null || String(rawVal).trim() === "") {
        continue;
      }
      const validated = parseValidatedFieldValue(field, rawVal);
      nextValues[field] = validated;
      nextLocked[field] = true;
      for (const code of EDITABLE_FIELD_MAP[field].issueCodes) {
        clearedIssueCodes.add(code);
      }
    }

    if (Object.keys(nextValues).length === 0) {
      throw new ReviewValidationError("No valid editable fields were provided.");
    }

    const remainingIssues = (primary.unresolved_issues ?? []).filter(
      (iss) => !clearedIssueCodes.has(iss.code)
    );

    const nextZip =
      nextValues.zip !== undefined ? String(nextValues.zip) : primary.zip;
    const nextBeds =
      nextValues.beds !== undefined
        ? Number(nextValues.beds)
        : primary.beds !== null
          ? Number(primary.beds)
          : null;
    const nextBaths =
      nextValues.baths !== undefined
        ? Number(nextValues.baths)
        : primary.baths !== null
          ? Number(primary.baths)
          : null;
    const nextSqft =
      nextValues.sqft !== undefined ? Number(nextValues.sqft) : primary.sqft;
    const nextListPrice =
      nextValues.list_price !== undefined
        ? Number(nextValues.list_price)
        : primary.list_price !== null
          ? Number(primary.list_price)
          : null;
    const nextArv =
      nextValues.arv_estimate !== undefined
        ? Number(nextValues.arv_estimate)
        : primary.arv_estimate !== null
          ? Number(primary.arv_estimate)
          : null;
    const nextRepair =
      nextValues.repair_estimate !== undefined
        ? Number(nextValues.repair_estimate)
        : primary.repair_estimate !== null
          ? Number(primary.repair_estimate)
          : null;
    const nextRent =
      nextValues.rent_estimate_monthly !== undefined
        ? Number(nextValues.rent_estimate_monthly)
        : primary.rent_estimate_monthly !== null
          ? Number(primary.rent_estimate_monthly)
          : null;
    const nextStatus =
      nextValues.status !== undefined
        ? String(nextValues.status)
        : primary.status;

    const health = recomputeCanonicalHealth({
      address: primary.address,
      city: primary.city,
      state: primary.state,
      zip: nextZip,
      propertyType: primary.property_type,
      beds: nextBeds,
      baths: nextBaths,
      sqft: nextSqft,
      listPrice: nextListPrice,
      arvEstimate: nextArv,
      unresolvedIssues: remainingIssues,
    });

    await client.query(
      `UPDATE canonical_properties
       SET zip = $1,
           beds = $2,
           baths = $3,
           sqft = $4,
           list_price = $5,
           arv_estimate = $6,
           repair_estimate = $7,
           rent_estimate_monthly = $8,
           status = $9,
           human_locked_fields = $10::jsonb,
           unresolved_issues = $11::jsonb,
           unresolved_issue_count = $12,
           validation_status = $13,
           quality_score = $14,
           updated_at = now()
       WHERE id = $15`,
      [
        nextZip,
        nextBeds,
        nextBaths,
        nextSqft,
        nextListPrice,
        nextArv,
        nextRepair,
        nextRent,
        nextStatus,
        JSON.stringify(nextLocked),
        JSON.stringify(remainingIssues),
        health.unresolvedIssueCount,
        health.validationStatus,
        health.qualityScore,
        primary.id,
      ]
    );

    const prevMap: Record<string, unknown> = {
      zip: primary.zip,
      beds: primary.beds,
      baths: primary.baths,
      sqft: primary.sqft,
      list_price: primary.list_price,
      arv_estimate: primary.arv_estimate,
      repair_estimate: primary.repair_estimate,
      rent_estimate_monthly: primary.rent_estimate_monthly,
      status: primary.status,
    };

    for (const [field, val] of Object.entries(nextValues)) {
      const prev = prevMap[field];
      if (String(prev ?? "") === String(val)) continue;
      await client.query(
        `INSERT INTO audit_events (
           workspace_id, canonical_property_id, source, field_name,
           original_value, updated_value, reason, method
         )
         VALUES ($1, $2, 'Analyst Edit', $3, $4, $5, $6, 'human_manual')`,
        [
          workspaceId,
          primary.id,
          field,
          prev === null || prev === undefined ? null : String(prev),
          String(val),
          note || `Analyst updated ${field} assumption/value directly`,
        ]
      );
    }

    return {
      id: primary.id,
      validationStatus: health.validationStatus,
      qualityScore: health.qualityScore,
    };
  });
}

export type { ReviewAction };
