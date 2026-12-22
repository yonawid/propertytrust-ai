import {
  isPlausiblePrice,
  isPlausibleSqft,
  type CleanedRowResult,
} from "@/lib/validation/validator";
import type { ReconciledCanonicalDraft } from "@/lib/matching/reconcile";

export const QUALITY_FORMULA_SPEC = {
  weights: {
    validity: 40,
    completeness: 30,
    standardization: 15,
    uniquenessAndResolution: 15,
  },
  description:
    "Composite Trust Score (0–100) = 40% Domain Validity + 30% Core Field Completeness + 15% Format Standardization + 15% Uniqueness & Conflict Resolution.",
  limitations:
    "Measures structural validity, completeness, format conformance, and cross-source consistency. It cannot independently confirm whether a plausible asking price reflects off-platform market ground truth without human or MLS verification.",
} as const;

export interface SourceQualityStat {
  source: string;
  totalRecords: number;
  avgQualityScore: number;
  cleanRowCount: number;
  formattingIssues: number;
  missingFields: number;
  invalidOrOutlierCount: number;
}

export interface IssueBreakdownItem {
  code: string;
  label: string;
  beforeCount: number;
  afterCount: number;
  autoFixedCount: number;
}

export interface BatchQualitySummary {
  totalRows: number;
  validRows: number;
  cleanedRows: number;
  flaggedRows: number;
  malformedRows: number;
  exactDuplicatesFound: number;
  canonicalCount: number;
  verifiedCount: number;
  needsReviewCount: number;
  incompleteCount: number;
  quarantinedCount: number;
  autoFixedCount: number;
  siblingRecoveries: number;
  reusedExternalIdCount: number;
  ambiguousCandidateCount: number;
  distinctUnitsProtectedCount: number;
  beforeQualityScore: number;
  afterQualityScore: number;
  deduplicationReductionPct: number;
  completenessBeforePct: number;
  completenessAfterPct: number;
  issueBreakdown: IssueBreakdownItem[];
  sourceScorecard: SourceQualityStat[];
}

const ISSUE_LABELS: Record<string, string> = {
  date_normalized: "Non-ISO Listing Dates",
  city_formatted: "Inconsistent City Names / Casing",
  address_formatted: "Address Casing & Street Suffixes",
  currency_formatted: "Currency-Formatted List Prices",
  sqft_formatted: "Unit-Suffixed Square Footage",
  zip_plus4_normalized: "ZIP+4 Format Variations",
  source_formatted: "Inconsistent Source Labels",
  missing_zip: "Missing ZIP Codes",
  invalid_zip_truncated: "Truncated 4-Digit ZIP Codes",
  invalid_zip_format: "Malformed ZIP Codes",
  missing_beds: "Missing Bedroom Count",
  missing_baths: "Missing Bathroom Count",
  missing_sqft: "Missing Square Footage",
  missing_list_price: "Missing List Price",
  outlier_list_price: "Extreme List Price Outliers",
  outlier_sqft: "Extreme Sqft Outliers",
  price_conflict: "Multi-Source Price Conflicts",
  malformed_csv_row: "Malformed CSV Rows",
  ambiguous_date_format: "Ambiguous Date Format",
};

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
}

export function computeBatchQualitySummary(params: {
  rows: CleanedRowResult[];
  canonicals: ReconciledCanonicalDraft[];
  exactDuplicatesFound: number;
  ambiguousCandidateCount: number;
  distinctUnitsProtectedCount: number;
  reusedExternalIdCount: number;
}): BatchQualitySummary {
  const {
    rows,
    canonicals,
    exactDuplicatesFound,
    ambiguousCandidateCount,
    distinctUnitsProtectedCount,
    reusedExternalIdCount,
  } = params;

  // Count how many times each canonicalKey appeared in raw rows to penalize duplicate bloat in Before score
  const keyFreq = new Map<string, number>();
  for (const row of rows) {
    if (!row.canonicalKey) continue;
    keyFreq.set(row.canonicalKey, (keyFreq.get(row.canonicalKey) ?? 0) + 1);
  }

  const adjustedBeforeScores = rows.map((row) => {
    const freq = row.canonicalKey ? (keyFreq.get(row.canonicalKey) ?? 1) : 1;
    // Duplicate records forfeit the 15-pt uniqueness credit in the raw Before score
    const penalty = freq > 1 ? 15 : 0;
    return Math.max(0, Math.round((row.rowQualityScore - penalty) * 100) / 100);
  });

  const beforeQualityScore = avg(adjustedBeforeScores);
  const afterQualityScore = avg(canonicals.map((c) => c.qualityScore));

  // Separate deduplication reduction from field completeness
  const nonMalformedCount = rows.filter((r) => r.rowStatus !== "malformed").length;
  const deduplicationReductionPct =
    nonMalformedCount > 0
      ? Math.round(((nonMalformedCount - canonicals.length) / nonMalformedCount) * 1000) /
        10
      : 0;

  const rowCompletenessValues = rows.map((r) => {
    const n = r.normalized;
    const validSqft = isPlausibleSqft(n.sqft) ? n.sqft : null;
    const validPrice = isPlausiblePrice(n.listPrice, n.arvEstimate)
      ? n.listPrice
      : null;
    const present = [
      n.address,
      n.city,
      n.state,
      n.zip,
      n.propertyType,
      n.beds,
      n.baths,
      validSqft,
      validPrice,
    ].filter((v) => v !== null && v !== "").length;
    return (present / 9) * 100;
  });

  const canonCompletenessValues = canonicals.map((c) => {
    const present = [
      c.address,
      c.city,
      c.state,
      c.zip,
      c.propertyType,
      c.beds,
      c.baths,
      c.sqft,
      c.listPrice,
    ].filter((v) => v !== null && v !== "").length;
    return (present / 9) * 100;
  });

  const completenessBeforePct =
    Math.round(avg(rowCompletenessValues) * 10) / 10;
  const completenessAfterPct =
    Math.round(avg(canonCompletenessValues) * 10) / 10;

  // Issue breakdown before vs after
  const beforeCounts = new Map<string, number>();
  const autoFixedCounts = new Map<string, number>();
  for (const row of rows) {
    for (const issue of row.issues) {
      beforeCounts.set(issue.code, (beforeCounts.get(issue.code) ?? 0) + 1);
      if (issue.autoFixed) {
        autoFixedCounts.set(
          issue.code,
          (autoFixedCounts.get(issue.code) ?? 0) + 1
        );
      }
    }
  }

  const afterCounts = new Map<string, number>();
  for (const canon of canonicals) {
    for (const issue of canon.unresolvedIssues) {
      afterCounts.set(issue.code, (afterCounts.get(issue.code) ?? 0) + 1);
    }
  }
  const malformedCount = rows.filter((r) => r.rowStatus === "malformed").length;
  if (malformedCount > 0) {
    afterCounts.set("malformed_csv_row", malformedCount);
  }

  const allCodes = new Set([...beforeCounts.keys(), ...afterCounts.keys()]);
  const issueBreakdown: IssueBreakdownItem[] = Array.from(allCodes)
    .map((code) => ({
      code,
      label: ISSUE_LABELS[code] ?? code.replace(/_/g, " "),
      beforeCount: beforeCounts.get(code) ?? 0,
      afterCount: afterCounts.get(code) ?? 0,
      autoFixedCount: autoFixedCounts.get(code) ?? 0,
    }))
    .sort((a, b) => b.beforeCount - a.beforeCount || b.afterCount - a.afterCount);

  // Per-source quality scorecard
  const bySource = new Map<
    string,
    {
      scores: number[];
      cleanRowCount: number;
      formattingIssues: number;
      missingFields: number;
      invalidOrOutlierCount: number;
    }
  >();

  rows.forEach((row, idx) => {
    const src = row.normalized.source || "Unknown Source";
    const entry = bySource.get(src) ?? {
      scores: [],
      cleanRowCount: 0,
      formattingIssues: 0,
      missingFields: 0,
      invalidOrOutlierCount: 0,
    };
    entry.scores.push(adjustedBeforeScores[idx]);
    if (row.rowStatus === "valid" || row.rowStatus === "cleaned") {
      entry.cleanRowCount++;
    }
    for (const iss of row.issues) {
      if (iss.category === "formatting") entry.formattingIssues++;
      else if (iss.category === "missing") entry.missingFields++;
      else if (
        iss.category === "invalid" ||
        iss.category === "outlier" ||
        iss.category === "malformed"
      ) {
        entry.invalidOrOutlierCount++;
      }
    }
    bySource.set(src, entry);
  });

  const sourceScorecard: SourceQualityStat[] = Array.from(bySource.entries())
    .map(([source, data]) => ({
      source,
      totalRecords: data.scores.length,
      avgQualityScore: avg(data.scores),
      cleanRowCount: data.cleanRowCount,
      formattingIssues: data.formattingIssues,
      missingFields: data.missingFields,
      invalidOrOutlierCount: data.invalidOrOutlierCount,
    }))
    .sort((a, b) => b.avgQualityScore - a.avgQualityScore);

  const siblingRecoveries = canonicals.reduce(
    (sum, c) => sum + c.siblingRecoveries,
    0
  );
  const formattingAutoFixed = rows.reduce((sum, r) => sum + r.autoFixedCount, 0);

  return {
    totalRows: rows.length,
    validRows: rows.filter((r) => r.rowStatus === "valid").length,
    cleanedRows: rows.filter((r) => r.rowStatus === "cleaned").length,
    flaggedRows: rows.filter((r) => r.rowStatus === "flagged").length,
    malformedRows: malformedCount,
    exactDuplicatesFound,
    canonicalCount: canonicals.length,
    verifiedCount: canonicals.filter((c) => c.validationStatus === "verified").length,
    needsReviewCount: canonicals.filter((c) => c.validationStatus === "needs_review").length,
    incompleteCount: canonicals.filter((c) => c.validationStatus === "incomplete").length,
    quarantinedCount: canonicals.filter((c) => c.validationStatus === "quarantined").length,
    autoFixedCount: formattingAutoFixed + siblingRecoveries,
    siblingRecoveries,
    reusedExternalIdCount,
    ambiguousCandidateCount,
    distinctUnitsProtectedCount,
    beforeQualityScore,
    afterQualityScore,
    deduplicationReductionPct,
    completenessBeforePct,
    completenessAfterPct,
    issueBreakdown,
    sourceScorecard,
  };
}
