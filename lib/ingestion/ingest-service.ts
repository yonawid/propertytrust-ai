import { withTransaction } from "@/lib/database/pool";
import { parseAndCleanCsv } from "@/lib/ingestion/csv-parser";
import {
  detectAmbiguousCandidates,
  detectReusedExternalIds,
  type MatchableEntity,
} from "@/lib/matching/dedupe";
import {
  reconcilePropertyCluster,
  type ExistingCanonicalSnapshot,
  type FieldDiffOption,
} from "@/lib/matching/reconcile";
import {
  computeBatchQualitySummary,
  type BatchQualitySummary,
} from "@/lib/quality/scorer";

export type DatasetKind = "upload" | "demo_official" | "demo_adversarial";

export interface IngestResult {
  alreadyImported: boolean;
  batchId: string;
  filename: string;
  summary: BatchQualitySummary | Record<string, unknown>;
  skippedDuplicateRawRows: number;
  newCanonicalCount: number;
  updatedCanonicalCount: number;
  createdReviewItemIds: string[];
}

export async function ingestCsvIntoWorkspace(params: {
  workspaceId: string;
  filename: string;
  csvText: string;
  datasetKind?: DatasetKind;
}): Promise<IngestResult> {
  const { workspaceId, filename, csvText, datasetKind = "upload" } = params;
  const parsed = parseAndCleanCsv(csvText);

  return withTransaction(async (client) => {
    // 1. Duplicate file guard (idempotent re-upload protection)
    const existingBatch = await client.query<{
      id: string;
      filename: string;
      summary_json: Record<string, unknown>;
    }>(
      `SELECT id, filename, summary_json
       FROM import_batches
       WHERE workspace_id = $1 AND file_hash = $2`,
      [workspaceId, parsed.fileHash]
    );

    if (existingBatch.rows.length > 0) {
      return {
        alreadyImported: true,
        batchId: existingBatch.rows[0].id,
        filename: existingBatch.rows[0].filename,
        summary: existingBatch.rows[0].summary_json ?? {},
        skippedDuplicateRawRows: parsed.rows.length,
        newCanonicalCount: 0,
        updatedCanonicalCount: 0,
        createdReviewItemIds: [],
      };
    }

    // 2. Create import_batches record
    const batchInsert = await client.query<{ id: string }>(
      `INSERT INTO import_batches (
         workspace_id, filename, file_hash, dataset_kind, status, total_rows
       )
       VALUES ($1, $2, $3, $4, 'processing', $5)
       RETURNING id`,
      [workspaceId, filename, parsed.fileHash, datasetKind, parsed.rows.length]
    );
    const batchId = batchInsert.rows[0].id;

    // 3. Load already-persisted row hashes in workspace to prevent overlapping row duplication
    const existingHashesRes = await client.query<{ row_hash: string }>(
      `SELECT row_hash FROM raw_records WHERE workspace_id = $1`,
      [workspaceId]
    );
    const existingHashes = new Set(existingHashesRes.rows.map((r) => r.row_hash));

    const newRows = parsed.rows.filter((r) => !existingHashes.has(r.rowHash));
    const skippedDuplicateRawRows = parsed.rows.length - newRows.length;

    // 4. Insert immutable raw_records
    const rawIdByRowNumber = new Map<number, string>();
    for (const row of newRows) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO raw_records (
           workspace_id, import_batch_id, row_number, raw_record_id,
           raw_external_id, raw_source, normalized_source,
           raw_payload, normalized_payload, issues_json,
           row_status, quality_score, row_hash
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12, $13)
         ON CONFLICT (workspace_id, row_hash) DO NOTHING
         RETURNING id`,
        [
          workspaceId,
          batchId,
          row.rowNumber,
          row.normalized.recordId,
          row.normalized.externalId,
          row.rawPayload.source ?? null,
          row.normalized.source,
          JSON.stringify(row.rawPayload),
          JSON.stringify(row.normalized),
          JSON.stringify(row.issues),
          row.rowStatus,
          row.rowQualityScore,
          row.rowHash,
        ]
      );
      if (inserted.rows[0]) {
        rawIdByRowNumber.set(row.rowNumber, inserted.rows[0].id);
      }
    }

    // 5. Group non-malformed new rows by normalized canonicalKey
    const clusters = new Map<string, typeof newRows>();
    for (const row of newRows) {
      if (row.rowStatus === "malformed" || !row.canonicalKey) continue;
      const list = clusters.get(row.canonicalKey) ?? [];
      list.push(row);
      clusters.set(row.canonicalKey, list);
    }

    // 6. Load existing active canonical_properties in workspace
    const existingCanonRes = await client.query<{
      id: string;
      canonical_key: string;
      display_code: string;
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
      days_listed: number | null;
      status: string | null;
      listed_date: string | null;
      external_ids: string[];
      sources_json: string[];
      human_locked_fields: Record<string, boolean>;
    }>(
      `SELECT id, canonical_key, display_code, address, street_number, street_name,
              unit, city, state, zip, property_type, beds, baths, sqft, year_built,
              lot_sqft, list_price, arv_estimate, repair_estimate, rent_estimate_monthly,
              days_listed, status, listed_date::text, external_ids, sources_json,
              human_locked_fields
       FROM canonical_properties
       WHERE workspace_id = $1 AND merged_into_id IS NULL`,
      [workspaceId]
    );

    const existingByKey = new Map<
      string,
      ExistingCanonicalSnapshot & {
        displayCode: string;
        address: string;
        streetNumber: string | null;
        streetName: string | null;
        unit: string | null;
        city: string;
        state: string;
        externalIds: string[];
        sources: string[];
      }
    >();

    for (const row of existingCanonRes.rows) {
      existingByKey.set(row.canonical_key, {
        id: row.id,
        canonicalKey: row.canonical_key,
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
        daysListed: row.days_listed,
        status: row.status,
        listedDate: row.listed_date,
        externalIds: Array.isArray(row.external_ids) ? row.external_ids : [],
        sources: Array.isArray(row.sources_json) ? row.sources_json : [],
        humanLockedFields: row.human_locked_fields ?? {},
      });
    }

    let nextCodeNum = existingCanonRes.rows.length + 1;
    let newCanonicalCount = 0;
    let updatedCanonicalCount = 0;
    let exactDuplicatesFound = 0;

    const canonicalIdByKey = new Map<string, string>();
    for (const [k, v] of existingByKey.entries()) {
      canonicalIdByKey.set(k, v.id);
    }

    const reconciledDrafts = [];
    const createdReviewItemIds: string[] = [];

    // 7. Reconcile and upsert each exact-address cluster
    for (const [canonicalKey, clusterRows] of clusters.entries()) {
      const existing = existingByKey.get(canonicalKey) ?? null;
      if (existing) {
        exactDuplicatesFound += clusterRows.length;
      } else if (clusterRows.length > 1) {
        exactDuplicatesFound += clusterRows.length - 1;
      }

      const draft = reconcilePropertyCluster(canonicalKey, clusterRows, existing);
      reconciledDrafts.push(draft);

      const mergedSources = Array.from(
        new Set([...(existing?.sources ?? []), ...draft.sources])
      );
      const mergedExternalIds = Array.from(
        new Set([...(existing?.externalIds ?? []), ...draft.externalIds])
      );

      let canonicalId: string;
      if (existing) {
        updatedCanonicalCount++;
        const upd = await client.query<{ id: string }>(
          `UPDATE canonical_properties
           SET external_ids = $1::jsonb,
               zip = COALESCE($2, zip),
               zip_plus4 = COALESCE($3, zip_plus4),
               property_type = COALESCE($4, property_type),
               beds = COALESCE($5, beds),
               baths = COALESCE($6, baths),
               sqft = COALESCE($7, sqft),
               year_built = COALESCE($8, year_built),
               lot_sqft = COALESCE($9, lot_sqft),
               list_price = COALESCE($10, list_price),
               arv_estimate = COALESCE($11, arv_estimate),
               repair_estimate = COALESCE($12, repair_estimate),
               rent_estimate_monthly = COALESCE($13, rent_estimate_monthly),
               days_listed = COALESCE($14, days_listed),
               status = COALESCE($15, status),
               listed_date = COALESCE($16::date, listed_date),
               sources_json = $17::jsonb,
               source_count = $18,
               validation_status = $19,
               unresolved_issues = $20::jsonb,
               unresolved_issue_count = $21,
               quality_score = $22,
               updated_at = now()
           WHERE id = $23
           RETURNING id`,
          [
            JSON.stringify(mergedExternalIds),
            draft.zip,
            draft.zipPlus4,
            draft.propertyType,
            draft.beds,
            draft.baths,
            draft.sqft,
            draft.yearBuilt,
            draft.lotSqft,
            draft.listPrice,
            draft.arvEstimate,
            draft.repairEstimate,
            draft.rentEstimateMonthly,
            draft.daysListed,
            draft.status,
            draft.listedDate,
            JSON.stringify(mergedSources),
            mergedSources.length,
            draft.validationStatus,
            JSON.stringify(draft.unresolvedIssues),
            draft.unresolvedIssueCount,
            draft.qualityScore,
            existing.id,
          ]
        );
        canonicalId = upd.rows[0].id;
      } else {
        newCanonicalCount++;
        const displayCode = `PROP-${String(nextCodeNum++).padStart(4, "0")}`;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO canonical_properties (
             workspace_id, canonical_key, display_code, external_ids,
             address, street_number, street_name, unit, city, state, zip, zip_plus4,
             property_type, beds, baths, sqft, year_built, lot_sqft,
             list_price, arv_estimate, repair_estimate, rent_estimate_monthly,
             days_listed, status, listed_date, primary_source,
             sources_json, source_count, validation_status,
             unresolved_issues, unresolved_issue_count, quality_score
           )
           VALUES (
             $1, $2, $3, $4::jsonb,
             $5, $6, $7, $8, $9, $10, $11, $12,
             $13, $14, $15, $16, $17, $18,
             $19, $20, $21, $22,
             $23, $24, $25::date, $26,
             $27::jsonb, $28, $29,
             $30::jsonb, $31, $32
           )
           RETURNING id`,
          [
            workspaceId,
            draft.canonicalKey,
            displayCode,
            JSON.stringify(mergedExternalIds),
            draft.address,
            draft.streetNumber,
            draft.streetName,
            draft.unit,
            draft.city,
            draft.state,
            draft.zip,
            draft.zipPlus4,
            draft.propertyType,
            draft.beds,
            draft.baths,
            draft.sqft,
            draft.yearBuilt,
            draft.lotSqft,
            draft.listPrice,
            draft.arvEstimate,
            draft.repairEstimate,
            draft.rentEstimateMonthly,
            draft.daysListed,
            draft.status,
            draft.listedDate,
            draft.primarySource,
            JSON.stringify(mergedSources),
            mergedSources.length,
            draft.validationStatus,
            JSON.stringify(draft.unresolvedIssues),
            draft.unresolvedIssueCount,
            draft.qualityScore,
          ]
        );
        canonicalId = ins.rows[0].id;
      }

      canonicalIdByKey.set(canonicalKey, canonicalId);

      // Link raw_records in this cluster to canonical_property_id
      const clusterRawIds = clusterRows
        .map((r) => rawIdByRowNumber.get(r.rowNumber))
        .filter((id): id is string => Boolean(id));

      if (clusterRawIds.length > 0) {
        await client.query(
          `UPDATE raw_records
           SET canonical_property_id = $1
           WHERE id = ANY($2::uuid[])`,
          [canonicalId, clusterRawIds]
        );
      }

      // Insert deterministic exact-match duplicate_candidates record if cluster has >= 2 rows
      if (clusterRawIds.length > 1) {
        for (let i = 1; i < clusterRawIds.length; i++) {
          await client.query(
            `INSERT INTO duplicate_candidates (
               workspace_id, import_batch_id,
               left_raw_record_id, right_raw_record_id,
               left_canonical_id, right_canonical_id,
               match_tier, heuristic_score,
               supporting_evidence, conflicting_evidence,
               ai_status, recommended_action, requires_human_review,
               resolution_status, resolved_at
             )
             VALUES ($1, $2, $3, $4, $5, $5, 'exact_normalized', 1.000, $6::jsonb, '[]'::jsonb,
                     'not_needed', 'auto_merge', false, 'auto_merged', now())`,
            [
              workspaceId,
              batchId,
              clusterRawIds[0],
              clusterRawIds[i],
              canonicalId,
              JSON.stringify([
                `Exact match after address, street suffix, and city normalization (${draft.address}, ${draft.city}, ${draft.state})`,
              ]),
            ]
          );
        }
      }

      // Persist deterministic audit events for this cluster
      for (const evt of draft.auditEvents) {
        const rawRecordId = evt.rowNumber
          ? (rawIdByRowNumber.get(evt.rowNumber) ?? null)
          : null;
        await client.query(
          `INSERT INTO audit_events (
             workspace_id, import_batch_id, canonical_property_id, raw_record_id,
             source, field_name, original_value, updated_value, reason, method
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            workspaceId,
            batchId,
            canonicalId,
            rawRecordId,
            evt.source,
            evt.fieldName,
            evt.originalValue,
            evt.updatedValue,
            evt.reason,
            evt.method,
          ]
        );
      }

      // Persist review items for conflicts, critical outliers, and incomplete fields
      for (const item of draft.reviewItems) {
        const aiStatus =
          item.itemType === "price_conflict" || item.itemType === "attribute_conflict"
            ? "pending"
            : "not_applicable";
        const insertedReview = await client.query<{ id: string }>(
          `INSERT INTO review_items (
             workspace_id, import_batch_id, canonical_property_id,
             item_type, priority, status, title, summary,
             field_diffs, proposed_resolution, ai_status, dedupe_fingerprint
           )
           VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8::jsonb, $9::jsonb, $10, $11)
           ON CONFLICT (workspace_id, dedupe_fingerprint) WHERE status = 'pending'
           DO NOTHING
           RETURNING id`,
          [
            workspaceId,
            batchId,
            canonicalId,
            item.itemType,
            item.priority,
            item.title,
            item.summary,
            JSON.stringify(item.fieldDiffs),
            JSON.stringify(item.proposedResolution),
            aiStatus,
            item.dedupeFingerprint,
          ]
        );
        if (insertedReview.rows[0]) {
          createdReviewItemIds.push(insertedReview.rows[0].id);
        }
      }
    }

    // 8. Build full active entity list in workspace for tiered ambiguous matching & ID collision detection
    const allMatchableEntities: MatchableEntity[] = [];
    const seenEntityKeys = new Set<string>();

    for (const draft of reconciledDrafts) {
      seenEntityKeys.add(draft.canonicalKey);
      allMatchableEntities.push({
        canonicalKey: draft.canonicalKey,
        address: draft.address,
        streetNumber: draft.streetNumber,
        streetName: draft.streetName,
        unit: draft.unit,
        city: draft.city,
        state: draft.state,
        zip: draft.zip,
        propertyType: draft.propertyType,
        beds: draft.beds,
        baths: draft.baths,
        sqft: draft.sqft,
        yearBuilt: draft.yearBuilt,
        lotSqft: draft.lotSqft,
        listPrice: draft.listPrice,
        arvEstimate: draft.arvEstimate,
        externalIds: draft.externalIds,
        sources: draft.sources,
      });
    }

    for (const [k, existing] of existingByKey.entries()) {
      if (seenEntityKeys.has(k)) continue;
      allMatchableEntities.push({
        canonicalKey: k,
        address: existing.address,
        streetNumber: existing.streetNumber,
        streetName: existing.streetName,
        unit: existing.unit,
        city: existing.city,
        state: existing.state,
        zip: existing.zip,
        propertyType: existing.propertyType,
        beds: existing.beds,
        baths: existing.baths,
        sqft: existing.sqft,
        yearBuilt: existing.yearBuilt,
        lotSqft: existing.lotSqft,
        listPrice: existing.listPrice,
        arvEstimate: existing.arvEstimate,
        externalIds: existing.externalIds,
        sources: existing.sources,
      });
    }

    const entityByKey = new Map(
      allMatchableEntities.map((e) => [e.canonicalKey, e])
    );

    const ambiguousCandidates = detectAmbiguousCandidates(allMatchableEntities);
    const reusedIds = detectReusedExternalIds(allMatchableEntities);

    let reviewableAmbiguousCount = 0;
    let distinctUnitsProtectedCount = 0;

    for (const cand of ambiguousCandidates) {
      const leftId = canonicalIdByKey.get(cand.leftCanonicalKey);
      const rightId = canonicalIdByKey.get(cand.rightCanonicalKey);
      if (!leftId || !rightId) continue;

      if (cand.matchTier === "distinct_units_blocked") {
        distinctUnitsProtectedCount++;
      }

      const candRes = await client.query<{ id: string }>(
        `INSERT INTO duplicate_candidates (
           workspace_id, import_batch_id,
           left_canonical_id, right_canonical_id,
           match_tier, heuristic_score,
           supporting_evidence, conflicting_evidence,
           ai_status, recommended_action, requires_human_review, resolution_status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12)
         RETURNING id`,
        [
          workspaceId,
          batchId,
          leftId,
          rightId,
          cand.matchTier,
          cand.heuristicScore,
          JSON.stringify(cand.supportingEvidence),
          JSON.stringify(cand.conflictingEvidence),
          cand.requiresHumanReview ? "pending" : "not_needed",
          cand.recommendedAction,
          cand.requiresHumanReview,
          cand.requiresHumanReview ? "pending" : "kept_separate",
        ]
      );

      if (cand.requiresHumanReview) {
        reviewableAmbiguousCount++;
        const leftEnt = entityByKey.get(cand.leftCanonicalKey);
        const rightEnt = entityByKey.get(cand.rightCanonicalKey);

        const diffFields: FieldDiffOption[] = [
          {
            field: "address",
            values: [
              {
                value: leftEnt?.address ?? "",
                sources: leftEnt?.sources ?? [],
                recordIds: [leftId],
              },
              {
                value: rightEnt?.address ?? "",
                sources: rightEnt?.sources ?? [],
                recordIds: [rightId],
              },
            ],
            recommendedValue: null,
            recommendationReason:
              "Heuristic match only — verify whether these represent the same physical property or distinct parcels.",
          },
          {
            field: "list_price",
            values: [
              {
                value: leftEnt?.listPrice ?? null,
                sources: leftEnt?.sources ?? [],
                recordIds: [leftId],
              },
              {
                value: rightEnt?.listPrice ?? null,
                sources: rightEnt?.sources ?? [],
                recordIds: [rightId],
              },
            ],
            recommendedValue: null,
            recommendationReason: "Compare asking price and specs before merging.",
          },
          {
            field: "sqft",
            values: [
              {
                value: leftEnt?.sqft ?? null,
                sources: leftEnt?.sources ?? [],
                recordIds: [leftId],
              },
              {
                value: rightEnt?.sqft ?? null,
                sources: rightEnt?.sources ?? [],
                recordIds: [rightId],
              },
            ],
            recommendedValue: null,
            recommendationReason: "Compare living area across both records.",
          },
        ];

        const fpKey = [cand.leftCanonicalKey, cand.rightCanonicalKey]
          .sort()
          .join("||");

        const revRes = await client.query<{ id: string }>(
          `INSERT INTO review_items (
             workspace_id, import_batch_id,
             canonical_property_id, secondary_canonical_id, duplicate_candidate_id,
             item_type, priority, status, title, summary,
             field_diffs, proposed_resolution, ai_status, dedupe_fingerprint
           )
           VALUES ($1, $2, $3, $4, $5, 'ambiguous_duplicate', 'high', 'pending', $6, $7, $8::jsonb, $9::jsonb, 'pending', $10)
           ON CONFLICT (workspace_id, dedupe_fingerprint) WHERE status = 'pending'
           DO NOTHING
           RETURNING id`,
          [
            workspaceId,
            batchId,
            leftId,
            rightId,
            candRes.rows[0].id,
            `Ambiguous Match: ${leftEnt?.address ?? "Property A"} vs ${rightEnt?.address ?? "Property B"}`,
            `Heuristic similarity ${cand.heuristicScore.toFixed(2)} (${cand.matchTier.replace(/_/g, " ")}). ${cand.conflictingEvidence[0] ?? ""}`,
            JSON.stringify(diffFields),
            JSON.stringify({
              recommendedAction: cand.recommendedAction,
              supportingEvidence: cand.supportingEvidence,
              conflictingEvidence: cand.conflictingEvidence,
              heuristicScore: cand.heuristicScore,
              matchTier: cand.matchTier,
            }),
            `ambiguous_duplicate|${fpKey}`,
          ]
        );
        if (revRes.rows[0]) {
          createdReviewItemIds.push(revRes.rows[0].id);
        }
      }
    }

    // 9. Compute accurate before-and-after batch quality summary
    const summary = computeBatchQualitySummary({
      rows: newRows,
      canonicals: reconciledDrafts,
      exactDuplicatesFound,
      ambiguousCandidateCount: reviewableAmbiguousCount,
      distinctUnitsProtectedCount,
      reusedExternalIdCount: reusedIds.length,
    });

    const enrichedSummary = {
      ...summary,
      headerMapping: parsed.mappedHeaders,
      unmappedHeaders: parsed.unmappedHeaders,
      dateConventions: parsed.dateConventions,
      reusedExternalIdsSample: reusedIds.slice(0, 10),
    };

    // 10. Finalize import_batches record
    await client.query(
      `UPDATE import_batches
       SET status = 'completed',
           valid_rows = $1,
           cleaned_rows = $2,
           flagged_rows = $3,
           malformed_rows = $4,
           exact_duplicates_found = $5,
           ambiguous_candidates_found = $6,
           auto_fixed_count = $7,
           before_quality_score = $8,
           after_quality_score = $9,
           summary_json = $10::jsonb
       WHERE id = $11`,
      [
        summary.validRows,
        summary.cleanedRows,
        summary.flaggedRows,
        summary.malformedRows,
        summary.exactDuplicatesFound,
        summary.ambiguousCandidateCount,
        summary.autoFixedCount,
        summary.beforeQualityScore,
        summary.afterQualityScore,
        JSON.stringify(enrichedSummary),
        batchId,
      ]
    );

    return {
      alreadyImported: false,
      batchId,
      filename,
      summary: enrichedSummary,
      skippedDuplicateRawRows,
      newCanonicalCount,
      updatedCanonicalCount,
      createdReviewItemIds,
    };
  });
}
