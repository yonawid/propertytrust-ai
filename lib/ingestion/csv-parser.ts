import crypto from "node:crypto";
import Papa from "papaparse";
import { inferBatchDateConventions } from "@/lib/normalization/fields";
import {
  cleanAndValidateRow,
  type CleanedRowResult,
} from "@/lib/validation/validator";

const HEADER_ALIAS_MAP: Record<string, string> = {
  record_id: "record_id",
  recordid: "record_id",
  id: "id",
  property_id: "id",
  listing_id: "id",
  address: "address",
  street_address: "address",
  property_address: "address",
  street: "address",
  city: "city",
  state: "state",
  st: "state",
  zip: "zip",
  zip_code: "zip",
  zipcode: "zip",
  postal_code: "zip",
  property_type: "property_type",
  type: "property_type",
  beds: "beds",
  bedrooms: "beds",
  bed: "beds",
  baths: "baths",
  bathrooms: "baths",
  bath: "baths",
  sqft: "sqft",
  sq_ft: "sqft",
  square_feet: "sqft",
  living_area: "sqft",
  year_built: "year_built",
  yr_built: "year_built",
  lot_sqft: "lot_sqft",
  lot_size: "lot_sqft",
  list_price: "list_price",
  price: "list_price",
  asking_price: "list_price",
  arv_estimate: "arv_estimate",
  arv: "arv_estimate",
  repair_estimate: "repair_estimate",
  repairs: "repair_estimate",
  rent_estimate_monthly: "rent_estimate_monthly",
  rent_estimate: "rent_estimate_monthly",
  monthly_rent: "rent_estimate_monthly",
  days_listed: "days_listed",
  dom: "days_listed",
  days_on_market: "days_listed",
  status: "status",
  listing_status: "status",
  source: "source",
  data_source: "source",
  feed: "source",
  listed_date: "listed_date",
  list_date: "listed_date",
  date_listed: "listed_date",
};

const REQUIRED_CANONICAL_HEADERS = ["address", "city", "state"] as const;

export class CsvValidationError extends Error {
  public readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = "CsvValidationError";
    this.details = details;
  }
}

export interface ParsedCsvBatch {
  fileHash: string;
  originalHeaders: string[];
  mappedHeaders: Record<string, string>;
  unmappedHeaders: string[];
  rows: Array<CleanedRowResult & { rowHash: string }>;
  malformedCount: number;
  dateConventions: {
    dashOrder: string;
    slashOrder: string;
  };
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function parseAndCleanCsv(csvText: string): ParsedCsvBatch {
  const trimmed = csvText.replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new CsvValidationError("CSV file is empty.");
  }

  const parsed = Papa.parse<Record<string, unknown>>(trimmed, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => header.trim(),
  });

  const originalHeaders = (parsed.meta.fields ?? []).filter(Boolean);
  if (originalHeaders.length === 0) {
    throw new CsvValidationError("CSV file does not contain a header row.");
  }

  const mappedHeaders: Record<string, string> = {};
  const unmappedHeaders: string[] = [];
  const presentCanonical = new Set<string>();

  for (const header of originalHeaders) {
    const key = header.toLowerCase().replace(/[\s-]+/g, "_");
    const canonical = HEADER_ALIAS_MAP[key];
    if (canonical) {
      mappedHeaders[header] = canonical;
      presentCanonical.add(canonical);
    } else {
      unmappedHeaders.push(header);
    }
  }

  const missingRequired = REQUIRED_CANONICAL_HEADERS.filter(
    (req) => !presentCanonical.has(req)
  );
  if (missingRequired.length > 0) {
    throw new CsvValidationError(
      `Missing required CSV columns: ${missingRequired.join(", ")}`,
      [
        `Detected columns: ${originalHeaders.join(", ")}`,
        `Required columns: address, city, state`,
      ]
    );
  }

  // Index Papa Parse row-level errors (e.g., TooFewFields / TooManyFields / Quotes)
  const errorsByRow = new Map<number, string[]>();
  for (const err of parsed.errors) {
    if (typeof err.row === "number") {
      const list = errorsByRow.get(err.row) ?? [];
      list.push(`${err.code}: ${err.message}`);
      errorsByRow.set(err.row, list);
    }
  }

  // Build normalized-key raw string records
  const rawMappedRows: Array<{
    rowNumber: number;
    mapped: Record<string, string>;
    malformedReason: string | null;
  }> = [];

  parsed.data.forEach((rawObj, idx) => {
    const mapped: Record<string, string> = {};
    for (const [origKey, val] of Object.entries(rawObj)) {
      if (origKey === "__parsed_extra") continue;
      const canonical = mappedHeaders[origKey] ?? origKey;
      mapped[canonical] = val === null || val === undefined ? "" : String(val);
    }

    const rowErrors = [...(errorsByRow.get(idx) ?? [])];
    if (Array.isArray(rawObj.__parsed_extra) && rawObj.__parsed_extra.length > 0) {
      rowErrors.push(
        `Row has ${rawObj.__parsed_extra.length} unexpected extra column value(s)`
      );
    }

    rawMappedRows.push({
      rowNumber: idx + 2, // 1-based CSV line number accounting for header
      mapped,
      malformedReason: rowErrors.length > 0 ? rowErrors.join("; ") : null,
    });
  });

  if (rawMappedRows.length === 0) {
    throw new CsvValidationError("CSV file contains headers but zero data rows.");
  }

  const dateConventions = inferBatchDateConventions(
    rawMappedRows.map((r) => r.mapped.listed_date)
  );

  // Track exact identical rows within the same CSV so internal duplicate rows
  // still get distinct rowHash values while repeated uploads dedupe cleanly.
  const seenBaseHashes = new Map<string, number>();

  const rows = rawMappedRows.map(({ rowNumber, mapped, malformedReason }) => {
    const cleaned = cleanAndValidateRow(
      rowNumber,
      mapped,
      dateConventions,
      malformedReason
    );

    const stableEntries = Object.keys(mapped)
      .sort()
      .map((k) => `${k}=${mapped[k]}`)
      .join("|");
    const baseHash = sha256(stableEntries);
    const occ = (seenBaseHashes.get(baseHash) ?? 0) + 1;
    seenBaseHashes.set(baseHash, occ);
    const rowHash = occ === 1 ? baseHash : sha256(`${baseHash}#${occ}`);

    return { ...cleaned, rowHash };
  });

  return {
    fileHash: sha256(trimmed),
    originalHeaders,
    mappedHeaders,
    unmappedHeaders,
    rows,
    malformedCount: rows.filter((r) => r.rowStatus === "malformed").length,
    dateConventions,
  };
}
