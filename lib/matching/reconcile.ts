import {
  isPlausiblePrice,
  isPlausibleSqft,
  type CleanedRowResult,
} from "@/lib/validation/validator";
import type {
  RecordIssue,
  ReviewItemType,
  ReviewPriority,
  ValidationStatus,
} from "@/types/property";

const PHYSICAL_SOURCE_RANK: Record<string, number> = {
  "County Records": 5,
  "Partner Feed": 4,
  "Agent Spreadsheet": 3,
  "Legacy System": 2,
  "Manual Entry": 1,
};

const MARKET_SOURCE_RANK: Record<string, number> = {
  "Partner Feed": 5,
  "Agent Spreadsheet": 4,
  "County Records": 3,
  "Legacy System": 2,
  "Manual Entry": 1,
};

const ESTIMATE_SOURCE_RANK: Record<string, number> = {
  "Partner Feed": 5,
  "Agent Spreadsheet": 4,
  "Legacy System": 3,
  "County Records": 2,
  "Manual Entry": 1,
};

function getRank(table: Record<string, number>, source: string): number {
  return table[source] ?? 0;
}

export interface FieldDiffOption {
  field: string;
  values: Array<{
    value: string | number | null;
    sources: string[];
    recordIds: string[];
    isOutlier?: boolean;
  }>;
  recommendedValue: string | number | null;
  recommendationReason: string;
}

export interface ReconciledAuditDraft {
  source: string | null;
  fieldName: string;
  originalValue: string | null;
  updatedValue: string | null;
  reason: string;
  method: "deterministic";
  rowNumber?: number;
}

export interface ReconciledReviewDraft {
  itemType: ReviewItemType;
  priority: ReviewPriority;
  title: string;
  summary: string;
  fieldDiffs: FieldDiffOption[];
  proposedResolution: Record<string, unknown>;
  dedupeFingerprint: string;
}

export interface ReconciledCanonicalDraft {
  canonicalKey: string;
  externalIds: string[];
  address: string;
  streetNumber: string | null;
  streetName: string | null;
  unit: string | null;
  city: string;
  state: string;
  zip: string | null;
  zipPlus4: string | null;
  propertyType: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  listPrice: number | null;
  arvEstimate: number | null;
  repairEstimate: number | null;
  rentEstimateMonthly: number | null;
  daysListed: number | null;
  status: string | null;
  listedDate: string | null;
  primarySource: string;
  sources: string[];
  sourceCount: number;
  validationStatus: ValidationStatus;
  unresolvedIssues: RecordIssue[];
  unresolvedIssueCount: number;
  qualityScore: number;
  siblingRecoveries: number;
  auditEvents: ReconciledAuditDraft[];
  reviewItems: ReconciledReviewDraft[];
}

export interface ExistingCanonicalSnapshot {
  id: string;
  canonicalKey: string;
  zip: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  listPrice: number | null;
  propertyType: string | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  arvEstimate: number | null;
  repairEstimate: number | null;
  rentEstimateMonthly: number | null;
  daysListed: number | null;
  status: string | null;
  listedDate: string | null;
  humanLockedFields: Record<string, boolean>;
}

interface CandidateValue<T> {
  value: T;
  source: string;
  recordId: string;
  rowNumber: number;
}

function pickBestValue<T extends string | number>(
  candidates: Array<CandidateValue<T>>,
  rankTable: Record<string, number>,
  preferConsensus = false
): {
  winner: T | null;
  winnerSource: string | null;
  distinctValues: Array<{
    value: T;
    sources: string[];
    recordIds: string[];
    maxRank: number;
  }>;
} {
  if (candidates.length === 0) {
    return { winner: null, winnerSource: null, distinctValues: [] };
  }

  const grouped = new Map<
    string,
    { value: T; sources: Set<string>; recordIds: string[]; maxRank: number }
  >();

  for (const c of candidates) {
    const key = String(c.value);
    const existing = grouped.get(key) ?? {
      value: c.value,
      sources: new Set<string>(),
      recordIds: [],
      maxRank: -1,
    };
    existing.sources.add(c.source);
    existing.recordIds.push(c.recordId);
    existing.maxRank = Math.max(existing.maxRank, getRank(rankTable, c.source));
    grouped.set(key, existing);
  }

  const distinctValues = Array.from(grouped.values()).map((g) => ({
    value: g.value,
    sources: Array.from(g.sources),
    recordIds: g.recordIds,
    maxRank: g.maxRank,
  }));

  distinctValues.sort((a, b) => {
    if (preferConsensus && b.sources.length !== a.sources.length) {
      return b.sources.length - a.sources.length;
    }
    if (b.maxRank !== a.maxRank) return b.maxRank - a.maxRank;
    return b.sources.length - a.sources.length;
  });

  const best = distinctValues[0];
  return {
    winner: best.value,
    winnerSource: best.sources[0] ?? null,
    distinctValues,
  };
}

export function reconcilePropertyCluster(
  canonicalKey: string,
  rows: CleanedRowResult[],
  existing?: ExistingCanonicalSnapshot | null
): ReconciledCanonicalDraft {
  const first = rows[0].normalized;
  const sources = Array.from(new Set(rows.map((r) => r.normalized.source)));
  const externalIds = Array.from(
    new Set(
      rows
        .map((r) => r.normalized.externalId)
        .filter((id): id is string => Boolean(id))
    )
  );

  const auditEvents: ReconciledAuditDraft[] = [];
  const reviewItems: ReconciledReviewDraft[] = [];
  const unresolvedIssues: RecordIssue[] = [];
  let siblingRecoveries = 0;

  // Record deterministic per-row formatting audit events
  for (const row of rows) {
    for (const issue of row.issues) {
      if (issue.autoFixed) {
        auditEvents.push({
          source: row.normalized.source,
          fieldName: issue.field,
          originalValue: issue.originalValue ?? null,
          updatedValue: issue.normalizedValue ?? null,
          reason: issue.message,
          method: "deterministic",
          rowNumber: row.rowNumber,
        });
      }
    }
  }

  const locked = existing?.humanLockedFields ?? {};

  // Helper to collect valid candidates for a physical/estimate/market field
  const collect = <T extends string | number>(
    getter: (r: CleanedRowResult) => T | null,
    filter?: (val: T, r: CleanedRowResult) => boolean
  ): Array<CandidateValue<T>> => {
    const out: Array<CandidateValue<T>> = [];
    for (const r of rows) {
      const val = getter(r);
      if (val === null || val === undefined) continue;
      if (filter && !filter(val, r)) continue;
      out.push({
        value: val,
        source: r.normalized.source,
        recordId: r.normalized.recordId ?? `row-${r.rowNumber}`,
        rowNumber: r.rowNumber,
      });
    }
    return out;
  };

  // --- ZIP ---
  const zipRes = pickBestValue(
    collect((r) => r.normalized.zip),
    PHYSICAL_SOURCE_RANK
  );
  const zipPlus4Res = pickBestValue(
    collect((r) => r.normalized.zipPlus4),
    PHYSICAL_SOURCE_RANK
  );
  const finalZip = locked.zip ? (existing?.zip ?? zipRes.winner) : (zipRes.winner ?? existing?.zip ?? null);

  if (finalZip && rows.length > 1) {
    const missingOrBadZipRows = rows.filter((r) => !r.normalized.zip);
    if (missingOrBadZipRows.length > 0) {
      siblingRecoveries += missingOrBadZipRows.length;
      auditEvents.push({
        source: zipRes.winnerSource,
        fieldName: "zip",
        originalValue: missingOrBadZipRows[0].rawPayload.zip || null,
        updatedValue: finalZip,
        reason: `Recovered valid 5-digit ZIP from exact-address sibling (${zipRes.winnerSource}) for ${missingOrBadZipRows.length} record(s)`,
        method: "deterministic",
      });
    }
  }
  if (!finalZip) {
    const truncated = rows.find((r) =>
      r.issues.some((i) => i.code === "invalid_zip_truncated")
    );
    unresolvedIssues.push({
      code: truncated ? "invalid_zip_truncated" : "missing_zip",
      field: "zip",
      severity: truncated ? "error" : "warning",
      category: truncated ? "invalid" : "missing",
      message: truncated
        ? `Truncated 4-digit ZIP "${truncated.rawPayload.zip}" cannot be safely auto-guessed`
        : "Missing 5-digit ZIP code across all sources",
      originalValue: truncated?.rawPayload.zip ?? null,
      autoFixed: false,
    });
  }

  // --- BEDS ---
  const bedsRes = pickBestValue(
    collect((r) => r.normalized.beds),
    PHYSICAL_SOURCE_RANK
  );
  const finalBeds = locked.beds
    ? (existing?.beds ?? bedsRes.winner)
    : (bedsRes.winner ?? existing?.beds ?? null);
  if (finalBeds !== null && rows.length > 1) {
    const missingBedsCount = rows.filter((r) => r.normalized.beds === null).length;
    if (missingBedsCount > 0) {
      siblingRecoveries += missingBedsCount;
      auditEvents.push({
        source: bedsRes.winnerSource,
        fieldName: "beds",
        originalValue: null,
        updatedValue: String(finalBeds),
        reason: `Recovered bedroom count from sibling source (${bedsRes.winnerSource})`,
        method: "deterministic",
      });
    }
  }
  if (finalBeds === null) {
    unresolvedIssues.push({
      code: "missing_beds",
      field: "beds",
      severity: "warning",
      category: "missing",
      message: "Missing bedroom count across all sources (kept null, not zero)",
      autoFixed: false,
    });
  }

  // --- BATHS ---
  const bathsRes = pickBestValue(
    collect((r) => r.normalized.baths),
    PHYSICAL_SOURCE_RANK
  );
  const finalBaths = locked.baths
    ? (existing?.baths ?? bathsRes.winner)
    : (bathsRes.winner ?? existing?.baths ?? null);
  if (finalBaths !== null && rows.length > 1) {
    const missingBathsCount = rows.filter((r) => r.normalized.baths === null).length;
    if (missingBathsCount > 0) {
      siblingRecoveries += missingBathsCount;
      auditEvents.push({
        source: bathsRes.winnerSource,
        fieldName: "baths",
        originalValue: null,
        updatedValue: String(finalBaths),
        reason: `Recovered bathroom count from sibling source (${bathsRes.winnerSource})`,
        method: "deterministic",
      });
    }
  }
  if (finalBaths === null) {
    unresolvedIssues.push({
      code: "missing_baths",
      field: "baths",
      severity: "warning",
      category: "missing",
      message: "Missing bathroom count across all sources (kept null, not zero)",
      autoFixed: false,
    });
  }

  // --- SQFT (disqualify outliers before survivorship) ---
  const validSqftCandidates = collect(
    (r) => r.normalized.sqft,
    (val) => isPlausibleSqft(val)
  );
  const outlierSqftRows = rows.filter(
    (r) => r.normalized.sqft !== null && !isPlausibleSqft(r.normalized.sqft)
  );
  const sqftRes = pickBestValue(validSqftCandidates, PHYSICAL_SOURCE_RANK, true);
  const finalSqft = locked.sqft
    ? (existing?.sqft ?? sqftRes.winner)
    : (sqftRes.winner ?? existing?.sqft ?? null);

  let hasCriticalOutlier = false;

  if (finalSqft !== null && rows.length > 1) {
    const badOrMissingSqft = rows.filter(
      (r) => r.normalized.sqft === null || !isPlausibleSqft(r.normalized.sqft)
    );
    if (badOrMissingSqft.length > 0) {
      siblingRecoveries += badOrMissingSqft.length;
      auditEvents.push({
        source: sqftRes.winnerSource,
        fieldName: "sqft",
        originalValue: outlierSqftRows[0]?.rawPayload.sqft ?? null,
        updatedValue: String(finalSqft),
        reason:
          outlierSqftRows.length > 0
            ? `Rejected extreme sqft outlier (${outlierSqftRows[0].normalized.sqft}) in favor of valid sibling value (${sqftRes.winnerSource})`
            : `Recovered missing square footage from sibling source (${sqftRes.winnerSource})`,
        method: "deterministic",
      });
    }
  } else if (finalSqft === null && outlierSqftRows.length > 0) {
    hasCriticalOutlier = true;
    const outlierVal = outlierSqftRows[0].normalized.sqft;
    unresolvedIssues.push({
      code: "outlier_sqft",
      field: "sqft",
      severity: "error",
      category: "outlier",
      message: `Extreme sqft outlier (${outlierVal?.toLocaleString()} sqft) quarantined with no valid sibling record`,
      originalValue: outlierSqftRows[0].rawPayload.sqft,
      autoFixed: false,
    });
  } else if (finalSqft === null) {
    unresolvedIssues.push({
      code: "missing_sqft",
      field: "sqft",
      severity: "warning",
      category: "missing",
      message: "Missing square footage across all sources",
      autoFixed: false,
    });
  }

  // --- ESTIMATES (clearly separated from facts; editable by analyst) ---
  const arvRes = pickBestValue(
    collect((r) => r.normalized.arvEstimate),
    ESTIMATE_SOURCE_RANK
  );
  const repairRes = pickBestValue(
    collect((r) => r.normalized.repairEstimate),
    ESTIMATE_SOURCE_RANK
  );
  const rentRes = pickBestValue(
    collect((r) => r.normalized.rentEstimateMonthly),
    ESTIMATE_SOURCE_RANK
  );

  const finalArv = locked.arv_estimate
    ? (existing?.arvEstimate ?? arvRes.winner)
    : (arvRes.winner ?? existing?.arvEstimate ?? null);
  const finalRepair = locked.repair_estimate
    ? (existing?.repairEstimate ?? repairRes.winner)
    : (repairRes.winner ?? existing?.repairEstimate ?? null);
  const finalRent = locked.rent_estimate_monthly
    ? (existing?.rentEstimateMonthly ?? rentRes.winner)
    : (rentRes.winner ?? existing?.rentEstimateMonthly ?? null);

  // --- LIST PRICE (disqualify outliers first; escalate plausible multi-source conflicts) ---
  const validPriceCandidates = collect(
    (r) => r.normalized.listPrice,
    (val, r) => isPlausiblePrice(val, r.normalized.arvEstimate ?? finalArv)
  );
  const outlierPriceRows = rows.filter(
    (r) =>
      r.normalized.listPrice !== null &&
      !isPlausiblePrice(r.normalized.listPrice, r.normalized.arvEstimate ?? finalArv)
  );
  const priceRes = pickBestValue(validPriceCandidates, MARKET_SOURCE_RANK, true);

  const finalPrice: number | null = locked.list_price
    ? (existing?.listPrice ?? priceRes.winner)
    : (priceRes.winner ?? existing?.listPrice ?? null);
  let hasPriceConflict = false;

  if (finalPrice !== null && outlierPriceRows.length > 0) {
    siblingRecoveries += outlierPriceRows.length;
    auditEvents.push({
      source: priceRes.winnerSource,
      fieldName: "list_price",
      originalValue: outlierPriceRows[0].rawPayload.list_price,
      updatedValue: String(finalPrice),
      reason: `Rejected extreme list price outlier ($${outlierPriceRows[0].normalized.listPrice?.toLocaleString()}) in favor of valid sibling price (${priceRes.winnerSource})`,
      method: "deterministic",
    });
  }

  // Check plausible multi-source conflict (including conflict with human-locked value!)
  const existingLockedPriceDisagrees =
    Boolean(locked.list_price) &&
    existing?.listPrice !== null &&
    existing?.listPrice !== undefined &&
    priceRes.winner !== null &&
    priceRes.winner !== existing.listPrice;

  if (priceRes.distinctValues.length > 1 || existingLockedPriceDisagrees) {
    hasPriceConflict = true;
    const allOptions = priceRes.distinctValues.map((d) => ({
      value: d.value,
      sources: d.sources,
      recordIds: d.recordIds,
    }));

    if (
      existingLockedPriceDisagrees &&
      existing?.listPrice !== null &&
      existing?.listPrice !== undefined &&
      !allOptions.some((o) => o.value === existing.listPrice)
    ) {
      allOptions.unshift({
        value: existing.listPrice,
        sources: ["Human Verified (Locked)"],
        recordIds: ["canonical"],
      });
    }

    const sortedPrices = allOptions
      .map((o) => Number(o.value))
      .sort((a, b) => a - b);
    const spreadPct =
      sortedPrices[0] > 0
        ? (((sortedPrices[sortedPrices.length - 1] - sortedPrices[0]) /
            sortedPrices[0]) *
            100).toFixed(1)
        : "0";

    const recommendedPrice = finalPrice;
    const reason = locked.list_price
      ? "Human-verified canonical price is locked; incoming source disagrees and requires review"
      : priceRes.distinctValues[0].sources.length >
          (priceRes.distinctValues[1]?.sources.length ?? 0)
        ? `Majority source consensus (${priceRes.distinctValues[0].sources.join(", ")}) + live listing feed precedence over lagging records`
        : `Market feed precedence (${priceRes.winnerSource}) prioritized for live asking price`;

    unresolvedIssues.push({
      code: "price_conflict",
      field: "list_price",
      severity: "error",
      category: "conflict",
      message: `Conflicting plausible asking prices (${allOptions.map((o) => `$${Number(o.value).toLocaleString()}`).join(" vs ")}; ${spreadPct}% spread)`,
      autoFixed: false,
    });

    reviewItems.push({
      itemType: "price_conflict",
      priority: "high",
      title: `Price Conflict: ${first.address}, ${first.city}`,
      summary: `Multiple sources report plausible but conflicting asking prices (${allOptions.map((o) => `$${Number(o.value).toLocaleString()} [${o.sources.join(", ")}]`).join(" vs ")}).`,
      fieldDiffs: [
        {
          field: "list_price",
          values: [
            ...allOptions,
            ...outlierPriceRows.map((o) => ({
              value: o.normalized.listPrice,
              sources: [o.normalized.source],
              recordIds: [o.normalized.recordId ?? `row-${o.rowNumber}`],
              isOutlier: true,
            })),
          ],
          recommendedValue: recommendedPrice,
          recommendationReason: reason,
        },
      ],
      proposedResolution: {
        list_price: recommendedPrice,
        source: priceRes.winnerSource,
      },
      dedupeFingerprint: `price_conflict|${canonicalKey}`,
    });
  } else if (finalPrice === null && outlierPriceRows.length > 0) {
    hasCriticalOutlier = true;
    unresolvedIssues.push({
      code: "outlier_list_price",
      field: "list_price",
      severity: "error",
      category: "outlier",
      message: `Extreme list price outlier ($${outlierPriceRows[0].normalized.listPrice?.toLocaleString()}) quarantined with no valid sibling record`,
      originalValue: outlierPriceRows[0].rawPayload.list_price,
      autoFixed: false,
    });
  } else if (finalPrice === null) {
    unresolvedIssues.push({
      code: "missing_list_price",
      field: "list_price",
      severity: "warning",
      category: "missing",
      message: "Missing asking list price across all sources",
      autoFixed: false,
    });
  }

  // Create high-priority review item for standalone critical outliers (price and/or sqft)
  if (hasCriticalOutlier) {
    const outlierDiffs: FieldDiffOption[] = [];
    if (finalPrice === null && outlierPriceRows.length > 0) {
      outlierDiffs.push({
        field: "list_price",
        values: outlierPriceRows.map((o) => ({
          value: o.normalized.listPrice,
          sources: [o.normalized.source],
          recordIds: [o.normalized.recordId ?? `row-${o.rowNumber}`],
          isOutlier: true,
        })),
        recommendedValue: null,
        recommendationReason:
          "Reported list price failed domain plausibility bounds; enter verified price manually or keep quarantined.",
      });
    }
    if (finalSqft === null && outlierSqftRows.length > 0) {
      outlierDiffs.push({
        field: "sqft",
        values: outlierSqftRows.map((o) => ({
          value: o.normalized.sqft,
          sources: [o.normalized.source],
          recordIds: [o.normalized.recordId ?? `row-${o.rowNumber}`],
          isOutlier: true,
        })),
        recommendedValue: null,
        recommendationReason:
          "Reported square footage failed domain bounds (300–15,000 sqft); enter verified sqft manually or keep quarantined.",
      });
    }

    reviewItems.push({
      itemType: "critical_outlier",
      priority: "high",
      title: `Outlier Quarantined: ${first.address}, ${first.city}`,
      summary: outlierDiffs
        .map((d) => `${d.field} reported as ${d.values[0]?.value} (${d.values[0]?.sources.join(", ")})`)
        .join("; "),
      fieldDiffs: outlierDiffs,
      proposedResolution: { action: "manual_correction_required" },
      dedupeFingerprint: `critical_outlier|${canonicalKey}`,
    });
  }

  // Other scalar attributes
  const propTypeRes = pickBestValue(
    collect((r) => r.normalized.propertyType),
    PHYSICAL_SOURCE_RANK
  );
  const yearBuiltRes = pickBestValue(
    collect((r) => r.normalized.yearBuilt),
    PHYSICAL_SOURCE_RANK
  );
  const lotSqftRes = pickBestValue(
    collect((r) => r.normalized.lotSqft),
    PHYSICAL_SOURCE_RANK
  );
  const daysListedRes = pickBestValue(
    collect((r) => r.normalized.daysListed),
    MARKET_SOURCE_RANK
  );
  const statusRes = pickBestValue(
    collect((r) => r.normalized.status),
    MARKET_SOURCE_RANK
  );
  const listedDateRes = pickBestValue(
    collect((r) => r.normalized.listedDate),
    MARKET_SOURCE_RANK
  );

  // Create medium-priority review item for remaining missing/invalid fields (ZIP, beds, baths, missing sqft)
  const incompleteIssues = unresolvedIssues.filter(
    (i) =>
      i.code === "invalid_zip_truncated" ||
      i.code === "missing_zip" ||
      i.code === "missing_beds" ||
      i.code === "missing_baths" ||
      i.code === "missing_sqft" ||
      i.code === "missing_list_price"
  );

  if (incompleteIssues.length > 0 && !hasCriticalOutlier && !hasPriceConflict) {
    reviewItems.push({
      itemType: "missing_or_invalid_field",
      priority: "medium",
      title: `Incomplete Record: ${first.address}, ${first.city}`,
      summary: incompleteIssues.map((i) => i.message).join("; "),
      fieldDiffs: incompleteIssues.map((i) => ({
        field: i.field,
        values: [
          {
            value: i.originalValue ?? null,
            sources,
            recordIds: rows.map((r) => r.normalized.recordId ?? `row-${r.rowNumber}`),
          },
        ],
        recommendedValue: null,
        recommendationReason: "Requires manual entry or external source verification.",
      })),
      proposedResolution: { action: "manual_enrichment" },
      dedupeFingerprint: `incomplete|${canonicalKey}`,
    });
  }

  // Determine overall validationStatus
  let validationStatus: ValidationStatus;
  if (hasCriticalOutlier) {
    validationStatus = "quarantined";
  } else if (hasPriceConflict) {
    validationStatus = "needs_review";
  } else if (unresolvedIssues.length > 0) {
    validationStatus = "incomplete";
  } else {
    validationStatus = "verified";
  }

  // Canonical quality score (After cleaning & clustering):
  // Validity 40% + Completeness 30% + Standardization 15% + Uniqueness & Resolution 15%
  const validityFails = [
    finalPrice === null && outlierPriceRows.length > 0,
    finalSqft === null && outlierSqftRows.length > 0,
    unresolvedIssues.some((i) => i.code === "invalid_zip_truncated" || i.code === "invalid_zip_format"),
    false,
    !first.state,
  ].filter(Boolean).length;
  const validityScore = ((5 - validityFails) / 5) * 40;

  const corePresent = [
    first.address,
    first.city,
    first.state,
    finalZip,
    propTypeRes.winner ?? existing?.propertyType ?? null,
    finalBeds,
    finalBaths,
    finalSqft,
    finalPrice,
  ].filter((v) => v !== null && v !== "").length;
  const completenessScore = (corePresent / 9) * 30;

  // Canonical fields are standardized
  const standardizationScore = 15;
  const resolutionScore = hasPriceConflict || hasCriticalOutlier ? 0 : 15;
  const qualityScore =
    Math.round(
      (validityScore + completenessScore + standardizationScore + resolutionScore) *
        100
    ) / 100;

  // Pick primary source by highest market/physical rank among cluster sources
  const primarySource = [...sources].sort(
    (a, b) => getRank(PHYSICAL_SOURCE_RANK, b) - getRank(PHYSICAL_SOURCE_RANK, a)
  )[0];

  // Ensure exact-address consolidation itself is audited when >= 2 rows merged
  if (rows.length > 1) {
    auditEvents.push({
      source: primarySource,
      fieldName: "entity_cluster",
      originalValue: rows
        .map((r) => `${r.normalized.recordId ?? `row-${r.rowNumber}`} (${r.normalized.source})`)
        .join(", "),
      updatedValue: `${first.address}, ${first.city}, ${first.state}`,
      reason: `Consolidated ${rows.length} exact-match normalized records into 1 canonical property`,
      method: "deterministic",
    });
  }

  return {
    canonicalKey,
    externalIds,
    address: first.address ?? "",
    streetNumber: first.streetNumber,
    streetName: first.streetName,
    unit: first.unit,
    city: first.city ?? "",
    state: first.state ?? "",
    zip: finalZip,
    zipPlus4: zipPlus4Res.winner ?? null,
    propertyType: propTypeRes.winner ?? existing?.propertyType ?? null,
    beds: finalBeds,
    baths: finalBaths,
    sqft: finalSqft,
    yearBuilt: yearBuiltRes.winner ?? existing?.yearBuilt ?? null,
    lotSqft: lotSqftRes.winner ?? existing?.lotSqft ?? null,
    listPrice: finalPrice,
    arvEstimate: finalArv,
    repairEstimate: finalRepair,
    rentEstimateMonthly: finalRent,
    daysListed: daysListedRes.winner ?? existing?.daysListed ?? null,
    status: statusRes.winner ?? existing?.status ?? null,
    listedDate: listedDateRes.winner ?? existing?.listedDate ?? null,
    primarySource,
    sources,
    sourceCount: sources.length,
    validationStatus,
    unresolvedIssues,
    unresolvedIssueCount: unresolvedIssues.length,
    qualityScore,
    siblingRecoveries,
    auditEvents,
    reviewItems,
  };
}
