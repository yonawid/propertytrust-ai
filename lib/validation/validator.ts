import { normalizeAddress } from "@/lib/normalization/address";
import {
  normalizeCity,
  normalizeDate,
  normalizePropertyType,
  normalizeSource,
  normalizeState,
  normalizeStatus,
  normalizeZip,
  parseCurrency,
  parseNumber,
  parseSqft,
  type BatchDateConventions,
} from "@/lib/normalization/fields";
import type {
  NormalizedPropertyPayload,
  RecordIssue,
  RowStatus,
} from "@/types/property";

export const DOMAIN_BOUNDS = {
  MIN_LIST_PRICE: 10_000,
  MAX_LIST_PRICE: 5_000_000,
  MAX_PRICE_TO_ARV_RATIO: 5,
  MIN_SQFT: 300,
  MAX_SQFT: 15_000,
  MIN_YEAR_BUILT: 1800,
  MAX_YEAR_BUILT: new Date().getUTCFullYear() + 1,
  MAX_BEDS: 20,
  MAX_BATHS: 20,
  MIN_LOT_SQFT: 200,
  MAX_LOT_SQFT: 5_000_000,
} as const;

export function isPlausiblePrice(
  price: number | null,
  arvEstimate: number | null = null
): boolean {
  if (price === null || !Number.isFinite(price)) return false;
  if (price < DOMAIN_BOUNDS.MIN_LIST_PRICE || price > DOMAIN_BOUNDS.MAX_LIST_PRICE) {
    return false;
  }
  if (
    arvEstimate !== null &&
    arvEstimate >= 20_000 &&
    arvEstimate <= DOMAIN_BOUNDS.MAX_LIST_PRICE &&
    price > arvEstimate * DOMAIN_BOUNDS.MAX_PRICE_TO_ARV_RATIO
  ) {
    return false;
  }
  return true;
}

export function isPlausibleSqft(sqft: number | null): boolean {
  if (sqft === null || !Number.isFinite(sqft)) return false;
  return sqft >= DOMAIN_BOUNDS.MIN_SQFT && sqft <= DOMAIN_BOUNDS.MAX_SQFT;
}

export interface CleanedRowResult {
  rowNumber: number;
  rowStatus: RowStatus;
  canonicalKey: string | null;
  rawPayload: Record<string, string>;
  normalized: NormalizedPropertyPayload;
  issues: RecordIssue[];
  autoFixedCount: number;
  substantiveIssueCount: number;
  rowQualityScore: number;
}

export function cleanAndValidateRow(
  rowNumber: number,
  mappedRow: Record<string, string>,
  conventions: BatchDateConventions,
  malformedReason?: string | null
): CleanedRowResult {
  const issues: RecordIssue[] = [];

  const cityRes = normalizeCity(mappedRow.city);
  const stateRes = normalizeState(mappedRow.state);
  const rawAddress = (mappedRow.address ?? "").trim();

  const addrRes = rawAddress
    ? normalizeAddress(mappedRow.address ?? "", cityRes.value, stateRes.value)
    : null;

  const zipRes = normalizeZip(mappedRow.zip);
  const sourceRes = normalizeSource(mappedRow.source);
  const typeRes = normalizePropertyType(mappedRow.property_type);
  const statusRes = normalizeStatus(mappedRow.status);

  const bedsRes = parseNumber(mappedRow.beds);
  const bathsRes = parseNumber(mappedRow.baths);
  const sqftRes = parseSqft(mappedRow.sqft);
  const yearRes = parseNumber(mappedRow.year_built, { integer: true });
  const lotRes = parseNumber(mappedRow.lot_sqft, { integer: true });
  const priceRes = parseCurrency(mappedRow.list_price);
  const arvRes = parseCurrency(mappedRow.arv_estimate);
  const repairRes = parseCurrency(mappedRow.repair_estimate);
  const rentRes = parseCurrency(mappedRow.rent_estimate_monthly);
  const daysRes = parseNumber(mappedRow.days_listed, { integer: true });
  const dateRes = normalizeDate(mappedRow.listed_date, conventions);

  // Structural / malformed checks
  if (malformedReason) {
    issues.push({
      code: "malformed_csv_row",
      field: "row",
      severity: "error",
      category: "malformed",
      message: malformedReason,
      autoFixed: false,
    });
  }

  if (!addrRes || !addrRes.display) {
    issues.push({
      code: "missing_address",
      field: "address",
      severity: "error",
      category: "malformed",
      message: "Missing required street address",
      originalValue: mappedRow.address ?? null,
      autoFixed: false,
    });
  } else if (addrRes.changed) {
    issues.push({
      code: "address_formatted",
      field: "address",
      severity: "info",
      category: "formatting",
      message: `Normalized address (${addrRes.reasons.join(", ")})`,
      originalValue: mappedRow.address,
      normalizedValue: addrRes.display,
      autoFixed: true,
    });
  }

  if (!cityRes.value) {
    issues.push({
      code: "missing_city",
      field: "city",
      severity: "error",
      category: "malformed",
      message: "Missing required city",
      originalValue: mappedRow.city ?? null,
      autoFixed: false,
    });
  } else if (cityRes.changed) {
    issues.push({
      code: "city_formatted",
      field: "city",
      severity: "info",
      category: "formatting",
      message: cityRes.reason ?? "Normalized city formatting",
      originalValue: mappedRow.city,
      normalizedValue: cityRes.value,
      autoFixed: true,
    });
  }

  if (!stateRes.value) {
    issues.push({
      code: "missing_state",
      field: "state",
      severity: "error",
      category: "malformed",
      message: "Missing required state",
      originalValue: mappedRow.state ?? null,
      autoFixed: false,
    });
  } else if (!stateRes.valid) {
    issues.push({
      code: "invalid_state",
      field: "state",
      severity: "error",
      category: "invalid",
      message: `Unrecognized US state code "${mappedRow.state}"`,
      originalValue: mappedRow.state,
      autoFixed: false,
    });
  } else if (stateRes.changed) {
    issues.push({
      code: "state_formatted",
      field: "state",
      severity: "info",
      category: "formatting",
      message: "Normalized state to 2-letter USPS code",
      originalValue: mappedRow.state,
      normalizedValue: stateRes.value,
      autoFixed: true,
    });
  }

  // ZIP checks
  if (zipRes.status === "missing") {
    issues.push({
      code: "missing_zip",
      field: "zip",
      severity: "warning",
      category: "missing",
      message: "Missing 5-digit ZIP code",
      originalValue: null,
      autoFixed: false,
    });
  } else if (zipRes.status === "invalid_truncated_4digit") {
    issues.push({
      code: "invalid_zip_truncated",
      field: "zip",
      severity: "error",
      category: "invalid",
      message: `4-digit truncated ZIP "${mappedRow.zip}" (not left-padded because trailing digit is missing)`,
      originalValue: mappedRow.zip,
      autoFixed: false,
    });
  } else if (zipRes.status === "invalid_format") {
    issues.push({
      code: "invalid_zip_format",
      field: "zip",
      severity: "error",
      category: "invalid",
      message: `Invalid ZIP code format "${mappedRow.zip}"`,
      originalValue: mappedRow.zip,
      autoFixed: false,
    });
  } else if (zipRes.status === "normalized_zip_plus4") {
    issues.push({
      code: "zip_plus4_normalized",
      field: "zip",
      severity: "info",
      category: "formatting",
      message: "Extracted 5-digit base ZIP from ZIP+4 (full ZIP+4 preserved)",
      originalValue: mappedRow.zip,
      normalizedValue: zipRes.zip,
      autoFixed: true,
    });
  }

  // Source formatting
  if (sourceRes.changed) {
    issues.push({
      code: "source_formatted",
      field: "source",
      severity: "info",
      category: "formatting",
      message: `Standardized source label ("${mappedRow.source}" -> "${sourceRes.value}")`,
      originalValue: mappedRow.source,
      normalizedValue: sourceRes.value,
      autoFixed: true,
    });
  }

  // Numeric & physical attribute checks (NEVER treat missing as 0)
  if (bedsRes.invalid) {
    issues.push({
      code: "invalid_beds",
      field: "beds",
      severity: "error",
      category: "invalid",
      message: `Non-numeric bedrooms value "${mappedRow.beds}"`,
      originalValue: mappedRow.beds,
      autoFixed: false,
    });
  } else if (bedsRes.value === null) {
    issues.push({
      code: "missing_beds",
      field: "beds",
      severity: "warning",
      category: "missing",
      message: "Missing bedroom count (kept null, not defaulted to 0)",
      autoFixed: false,
    });
  } else if (bedsRes.value < 0 || bedsRes.value > DOMAIN_BOUNDS.MAX_BEDS) {
    issues.push({
      code: "outlier_beds",
      field: "beds",
      severity: "error",
      category: "outlier",
      message: `Implausible bedroom count (${bedsRes.value})`,
      originalValue: mappedRow.beds,
      autoFixed: false,
    });
  }

  if (bathsRes.invalid) {
    issues.push({
      code: "invalid_baths",
      field: "baths",
      severity: "error",
      category: "invalid",
      message: `Non-numeric bathrooms value "${mappedRow.baths}"`,
      originalValue: mappedRow.baths,
      autoFixed: false,
    });
  } else if (bathsRes.value === null) {
    issues.push({
      code: "missing_baths",
      field: "baths",
      severity: "warning",
      category: "missing",
      message: "Missing bathroom count (kept null, not defaulted to 0)",
      autoFixed: false,
    });
  } else if (bathsRes.value < 0 || bathsRes.value > DOMAIN_BOUNDS.MAX_BATHS) {
    issues.push({
      code: "outlier_baths",
      field: "baths",
      severity: "error",
      category: "outlier",
      message: `Implausible bathroom count (${bathsRes.value})`,
      originalValue: mappedRow.baths,
      autoFixed: false,
    });
  }

  if (sqftRes.invalid) {
    issues.push({
      code: "invalid_sqft",
      field: "sqft",
      severity: "error",
      category: "invalid",
      message: `Invalid square footage "${mappedRow.sqft}"`,
      originalValue: mappedRow.sqft,
      autoFixed: false,
    });
  } else if (sqftRes.value === null) {
    issues.push({
      code: "missing_sqft",
      field: "sqft",
      severity: "warning",
      category: "missing",
      message: "Missing square footage",
      autoFixed: false,
    });
  } else {
    if (sqftRes.formatted) {
      issues.push({
        code: "sqft_formatted",
        field: "sqft",
        severity: "info",
        category: "formatting",
        message: "Parsed formatted square footage string to integer",
        originalValue: mappedRow.sqft,
        normalizedValue: String(sqftRes.value),
        autoFixed: true,
      });
    }
    if (!isPlausibleSqft(sqftRes.value)) {
      issues.push({
        code: "outlier_sqft",
        field: "sqft",
        severity: "error",
        category: "outlier",
        message: `Extreme square footage outlier (${sqftRes.value.toLocaleString()} sqft; expected ${DOMAIN_BOUNDS.MIN_SQFT}–${DOMAIN_BOUNDS.MAX_SQFT.toLocaleString()})`,
        originalValue: mappedRow.sqft,
        autoFixed: false,
      });
    }
  }

  if (yearRes.invalid) {
    issues.push({
      code: "invalid_year_built",
      field: "year_built",
      severity: "error",
      category: "invalid",
      message: `Invalid year built "${mappedRow.year_built}"`,
      originalValue: mappedRow.year_built,
      autoFixed: false,
    });
  } else if (
    yearRes.value !== null &&
    (yearRes.value < DOMAIN_BOUNDS.MIN_YEAR_BUILT ||
      yearRes.value > DOMAIN_BOUNDS.MAX_YEAR_BUILT)
  ) {
    issues.push({
      code: "outlier_year_built",
      field: "year_built",
      severity: "error",
      category: "outlier",
      message: `Implausible year built (${yearRes.value})`,
      originalValue: mappedRow.year_built,
      autoFixed: false,
    });
  }

  if (lotRes.invalid) {
    issues.push({
      code: "invalid_lot_sqft",
      field: "lot_sqft",
      severity: "error",
      category: "invalid",
      message: `Invalid lot size "${mappedRow.lot_sqft}"`,
      originalValue: mappedRow.lot_sqft,
      autoFixed: false,
    });
  } else if (
    lotRes.value !== null &&
    (lotRes.value < DOMAIN_BOUNDS.MIN_LOT_SQFT ||
      lotRes.value > DOMAIN_BOUNDS.MAX_LOT_SQFT)
  ) {
    issues.push({
      code: "outlier_lot_sqft",
      field: "lot_sqft",
      severity: "error",
      category: "outlier",
      message: `Implausible lot size (${lotRes.value} sqft)`,
      originalValue: mappedRow.lot_sqft,
      autoFixed: false,
    });
  }

  // Price checks
  if (priceRes.invalid) {
    issues.push({
      code: "invalid_list_price",
      field: "list_price",
      severity: "error",
      category: "invalid",
      message: `Invalid list price "${mappedRow.list_price}"`,
      originalValue: mappedRow.list_price,
      autoFixed: false,
    });
  } else if (priceRes.value === null) {
    issues.push({
      code: "missing_list_price",
      field: "list_price",
      severity: "warning",
      category: "missing",
      message: "Missing asking list price",
      autoFixed: false,
    });
  } else {
    if (priceRes.formatted) {
      issues.push({
        code: "currency_formatted",
        field: "list_price",
        severity: "info",
        category: "formatting",
        message: "Parsed formatted currency string to numeric dollars",
        originalValue: mappedRow.list_price,
        normalizedValue: String(priceRes.value),
        autoFixed: true,
      });
    }
    if (!isPlausiblePrice(priceRes.value, arvRes.value)) {
      issues.push({
        code: "outlier_list_price",
        field: "list_price",
        severity: "error",
        category: "outlier",
        message: `Extreme list price outlier ($${priceRes.value.toLocaleString()}; expected $${DOMAIN_BOUNDS.MIN_LIST_PRICE.toLocaleString()}–$${DOMAIN_BOUNDS.MAX_LIST_PRICE.toLocaleString()})`,
        originalValue: mappedRow.list_price,
        autoFixed: false,
      });
    } else if (
      arvRes.value !== null &&
      arvRes.value >= 20_000 &&
      priceRes.value > arvRes.value
    ) {
      issues.push({
        code: "suspicious_price_above_arv",
        field: "list_price",
        severity: "warning",
        category: "outlier",
        message: `Asking price ($${priceRes.value.toLocaleString()}) exceeds ARV estimate ($${arvRes.value.toLocaleString()})`,
        originalValue: mappedRow.list_price,
        autoFixed: false,
      });
    }
  }

  // Date checks
  if (dateRes.status === "normalized") {
    issues.push({
      code: "date_normalized",
      field: "listed_date",
      severity: "info",
      category: "formatting",
      message: "Standardized listing date to ISO YYYY-MM-DD",
      originalValue: mappedRow.listed_date,
      normalizedValue: dateRes.value,
      autoFixed: true,
    });
  } else if (dateRes.status === "ambiguous") {
    issues.push({
      code: "ambiguous_date_format",
      field: "listed_date",
      severity: "warning",
      category: "invalid",
      message: `Ambiguous date "${mappedRow.listed_date}" (could be MM/DD or DD/MM with no batch disambiguation)`,
      originalValue: mappedRow.listed_date,
      autoFixed: false,
    });
  } else if (dateRes.status === "invalid") {
    issues.push({
      code: "invalid_date",
      field: "listed_date",
      severity: "error",
      category: "invalid",
      message: `Invalid date "${mappedRow.listed_date}"`,
      originalValue: mappedRow.listed_date,
      autoFixed: false,
    });
  }

  const normalized: NormalizedPropertyPayload = {
    recordId: mappedRow.record_id?.trim() || null,
    externalId: mappedRow.id?.trim() || null,
    address: addrRes?.display || null,
    streetNumber: addrRes?.streetNumber ?? null,
    streetName: addrRes?.streetName ?? null,
    unit: addrRes?.unit ?? null,
    city: cityRes.value,
    state: stateRes.valid ? stateRes.value : null,
    zip: zipRes.zip,
    zipPlus4: zipRes.zipPlus4,
    propertyType: typeRes.value,
    beds:
      bedsRes.value !== null &&
      bedsRes.value >= 0 &&
      bedsRes.value <= DOMAIN_BOUNDS.MAX_BEDS
        ? bedsRes.value
        : null,
    baths:
      bathsRes.value !== null &&
      bathsRes.value >= 0 &&
      bathsRes.value <= DOMAIN_BOUNDS.MAX_BATHS
        ? bathsRes.value
        : null,
    sqft: sqftRes.value,
    yearBuilt:
      yearRes.value !== null &&
      yearRes.value >= DOMAIN_BOUNDS.MIN_YEAR_BUILT &&
      yearRes.value <= DOMAIN_BOUNDS.MAX_YEAR_BUILT
        ? yearRes.value
        : null,
    lotSqft:
      lotRes.value !== null &&
      lotRes.value >= DOMAIN_BOUNDS.MIN_LOT_SQFT &&
      lotRes.value <= DOMAIN_BOUNDS.MAX_LOT_SQFT
        ? lotRes.value
        : null,
    listPrice: priceRes.value,
    arvEstimate: arvRes.value,
    repairEstimate: repairRes.value,
    rentEstimateMonthly: rentRes.value,
    daysListed: daysRes.value,
    status: statusRes.value,
    source: sourceRes.value,
    listedDate: dateRes.value,
  };

  const isMalformed =
    Boolean(malformedReason) ||
    !normalized.address ||
    !normalized.city ||
    !stateRes.value;

  const autoFixedCount = issues.filter((i) => i.autoFixed).length;
  const substantiveIssueCount = issues.filter(
    (i) => !i.autoFixed && i.category !== "formatting"
  ).length;

  let rowStatus: RowStatus;
  if (isMalformed) {
    rowStatus = "malformed";
  } else if (substantiveIssueCount > 0) {
    rowStatus = "flagged";
  } else if (autoFixedCount > 0) {
    rowStatus = "cleaned";
  } else {
    rowStatus = "valid";
  }

  // Raw record quality score (Before cleaning):
  // Validity 40% (5 checks) + Completeness 30% (9 core fields) + Standardization 15% (6 formatting checks) + Uniqueness placeholder 15%
  const validityFails = [
    priceRes.invalid || (priceRes.value !== null && !isPlausiblePrice(priceRes.value, arvRes.value)),
    sqftRes.invalid || (sqftRes.value !== null && !isPlausibleSqft(sqftRes.value)),
    zipRes.status === "invalid_truncated_4digit" || zipRes.status === "invalid_format",
    yearRes.invalid || (yearRes.value !== null && (yearRes.value < DOMAIN_BOUNDS.MIN_YEAR_BUILT || yearRes.value > DOMAIN_BOUNDS.MAX_YEAR_BUILT)),
    !stateRes.valid,
  ].filter(Boolean).length;
  const validityScore = ((5 - validityFails) / 5) * 40;

  const corePresent = [
    normalized.address,
    normalized.city,
    normalized.state,
    normalized.zip,
    normalized.propertyType,
    normalized.beds,
    normalized.baths,
    isPlausibleSqft(normalized.sqft) ? normalized.sqft : null,
    isPlausiblePrice(normalized.listPrice, normalized.arvEstimate)
      ? normalized.listPrice
      : null,
  ].filter((v) => v !== null && v !== "").length;
  const completenessScore = (corePresent / 9) * 30;

  const formatIssues = [
    addrRes?.changed ?? false,
    cityRes.changed,
    zipRes.status === "normalized_zip_plus4",
    priceRes.formatted,
    sqftRes.formatted,
    dateRes.status === "normalized" || dateRes.status === "ambiguous" || dateRes.status === "invalid",
  ].filter(Boolean).length;
  const standardizationScore = ((6 - formatIssues) / 6) * 15;

  // Baseline uniqueness credit (adjusted at batch level for duplicates)
  const rowQualityScore =
    Math.round((validityScore + completenessScore + standardizationScore + 15) * 100) /
    100;

  return {
    rowNumber,
    rowStatus,
    canonicalKey: isMalformed ? null : (addrRes?.canonicalKey ?? null),
    rawPayload: mappedRow,
    normalized,
    issues,
    autoFixedCount,
    substantiveIssueCount,
    rowQualityScore,
  };
}
