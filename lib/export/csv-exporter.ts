import type { CanonicalProperty } from "@/types/property";

export type ExportMode =
  | "verified_only"
  | "exclude_quarantined"
  | "all_with_status";

/**
 * Protects CSV output against spreadsheet formula injection (CSV Injection / DDE)
 * by prefixing cells beginning with =, +, -, @, tab, or carriage return with `'`.
 */
export function sanitizeCsvCell(
  value: string | number | boolean | null | undefined
): string {
  if (value === null || value === undefined) return "";
  let str = String(value);

  // Guard leading formula triggers (including after leading whitespace)
  if (/^[\s]*[=+\-@]/.test(str) || /^[\t\r]/.test(str)) {
    str = `'${str}`;
  }

  // RFC 4180 escaping
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const EXPORT_HEADERS = [
  "property_code",
  "address",
  "city",
  "state",
  "zip",
  "property_type",
  "beds",
  "baths",
  "sqft",
  "year_built",
  "lot_sqft",
  "list_price",
  "arv_estimate",
  "repair_estimate",
  "rent_estimate_monthly",
  "days_listed",
  "status",
  "listed_date",
  "primary_source",
  "source_count",
  "sources",
  "validation_status",
  "quality_score",
  "unresolved_issue_count",
] as const;

export interface ExportCsvResult {
  csv: string;
  includedCount: number;
  excludedCount: number;
  excludedByStatus: Record<string, number>;
}

export function buildCanonicalCsvExport(
  properties: CanonicalProperty[],
  mode: ExportMode = "exclude_quarantined"
): ExportCsvResult {
  const included: CanonicalProperty[] = [];
  const excludedByStatus: Record<string, number> = {};

  for (const prop of properties) {
    const shouldInclude =
      mode === "all_with_status" ||
      (mode === "verified_only" && prop.validationStatus === "verified") ||
      (mode === "exclude_quarantined" &&
        prop.validationStatus !== "quarantined" &&
        prop.validationStatus !== "needs_review");

    if (shouldInclude) {
      included.push(prop);
    } else {
      excludedByStatus[prop.validationStatus] =
        (excludedByStatus[prop.validationStatus] ?? 0) + 1;
    }
  }

  const lines: string[] = [EXPORT_HEADERS.join(",")];

  for (const prop of included) {
    const row = [
      prop.displayCode,
      prop.address,
      prop.city,
      prop.state,
      prop.zip ?? "",
      prop.propertyType ?? "",
      prop.beds ?? "",
      prop.baths ?? "",
      prop.sqft ?? "",
      prop.yearBuilt ?? "",
      prop.lotSqft ?? "",
      prop.listPrice ?? "",
      prop.arvEstimate ?? "",
      prop.repairEstimate ?? "",
      prop.rentEstimateMonthly ?? "",
      prop.daysListed ?? "",
      prop.status ?? "",
      prop.listedDate ?? "",
      prop.primarySource ?? "",
      prop.sourceCount,
      prop.sources.join("; "),
      prop.validationStatus,
      prop.qualityScore,
      prop.unresolvedIssueCount,
    ].map(sanitizeCsvCell);

    lines.push(row.join(","));
  }

  return {
    csv: lines.join("\r\n") + "\r\n",
    includedCount: included.length,
    excludedCount: properties.length - included.length,
    excludedByStatus,
  };
}
