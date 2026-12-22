import { normalizeWhitespace, toTitleWord } from "./address";
import type { SourceName } from "@/types/property";

const CITY_ALIAS_MAP: Record<string, string> = {
  "kansas cty": "Kansas City",
  "kansas city": "Kansas City",
  kc: "Kansas City",
  "ft worth": "Fort Worth",
  "ft. worth": "Fort Worth",
  "fort worth": "Fort Worth",
  "st louis": "St. Louis",
  "st. louis": "St. Louis",
  "saint louis": "St. Louis",
  atl: "Atlanta",
  indy: "Indianapolis",
};

const US_STATE_MAP: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND",
  ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV",
  wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};

const VALID_STATE_CODES = new Set(Object.values(US_STATE_MAP));

const SOURCE_ALIAS_MAP: Record<string, SourceName> = {
  county_records: "County Records",
  "county records": "County Records",
  county: "County Records",
  "partner feed": "Partner Feed",
  partner_feed: "Partner Feed",
  partner: "Partner Feed",
  "agent spreadsheet": "Agent Spreadsheet",
  agent_spreadsheet: "Agent Spreadsheet",
  "agent listing": "Agent Spreadsheet",
  agent_listing: "Agent Spreadsheet",
  legacy: "Legacy System",
  "legacy system": "Legacy System",
  legacy_system: "Legacy System",
  "manual entry": "Manual Entry",
  manual_entry: "Manual Entry",
  manual: "Manual Entry",
};

const PROPERTY_TYPE_MAP: Record<string, string> = {
  "single family": "Single Family",
  "single-family": "Single Family",
  sfr: "Single Family",
  sfh: "Single Family",
  townhouse: "Townhouse",
  townhome: "Townhouse",
  duplex: "Duplex",
  condo: "Condo",
  condominium: "Condo",
  "multi family": "Multi-Family",
  "multi-family": "Multi-Family",
};

const STATUS_MAP: Record<string, string> = {
  new: "New",
  active: "Active",
  pending: "Pending",
  sold: "Sold",
  closed: "Closed",
  "off market": "Off Market",
  withdrawn: "Withdrawn",
};

const NULL_LIKE = new Set(["", "null", "n/a", "na", "none", "unknown", "-", "—"]);

export function isMissingRaw(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true;
  return NULL_LIKE.has(raw.trim().toLowerCase());
}

export function normalizeCity(raw: string | null | undefined): {
  value: string | null;
  changed: boolean;
  reason: string | null;
} {
  if (isMissingRaw(raw)) return { value: null, changed: false, reason: null };
  const input = raw as string;
  const trimmed = normalizeWhitespace(input);
  const lower = trimmed.toLowerCase();

  let canonical: string;
  let reason: string | null = null;

  if (CITY_ALIAS_MAP[lower]) {
    canonical = CITY_ALIAS_MAP[lower];
    if (lower !== canonical.toLowerCase()) {
      reason = `standardized city abbreviation/spelling ("${trimmed}" -> "${canonical}")`;
    }
  } else {
    canonical = trimmed
      .split(" ")
      .map((w) => toTitleWord(w))
      .join(" ");
  }

  const changed = canonical !== input;
  if (changed && !reason) {
    reason =
      trimmed !== input
        ? "trimmed city whitespace and standardized casing"
        : "standardized city casing";
  }

  return { value: canonical, changed, reason };
}

export function normalizeState(raw: string | null | undefined): {
  value: string | null;
  valid: boolean;
  changed: boolean;
} {
  if (isMissingRaw(raw)) return { value: null, valid: false, changed: false };
  const input = raw as string;
  const cleaned = normalizeWhitespace(input);
  const upper = cleaned.toUpperCase();

  if (VALID_STATE_CODES.has(upper)) {
    return { value: upper, valid: true, changed: upper !== input };
  }

  const mapped = US_STATE_MAP[cleaned.toLowerCase()];
  if (mapped) {
    return { value: mapped, valid: true, changed: mapped !== input };
  }

  return { value: upper, valid: false, changed: upper !== input };
}

export type ZipStatus =
  | "valid"
  | "normalized_zip_plus4"
  | "missing"
  | "invalid_truncated_4digit"
  | "invalid_format";

export function normalizeZip(raw: string | null | undefined): {
  zip: string | null;
  zipPlus4: string | null;
  status: ZipStatus;
  changed: boolean;
} {
  if (isMissingRaw(raw)) {
    return { zip: null, zipPlus4: null, status: "missing", changed: false };
  }
  const input = (raw as string).trim();

  if (/^\d{5}$/.test(input)) {
    return {
      zip: input,
      zipPlus4: null,
      status: "valid",
      changed: input !== raw,
    };
  }

  const plus4 = input.match(/^(\d{5})-(\d{4})$/);
  if (plus4) {
    return {
      zip: plus4[1],
      zipPlus4: input,
      status: "normalized_zip_plus4",
      changed: true,
    };
  }

  // Empirical rule from seed data: 4-digit ZIPs lost their trailing 5th digit
  // (e.g. 6414 -> 64147/64148, 3036 -> 30361/30362). NEVER left-pad with 0.
  if (/^\d{4}$/.test(input)) {
    return {
      zip: null,
      zipPlus4: null,
      status: "invalid_truncated_4digit",
      changed: false,
    };
  }

  return {
    zip: null,
    zipPlus4: null,
    status: "invalid_format",
    changed: false,
  };
}

export function normalizeSource(raw: string | null | undefined): {
  value: SourceName;
  changed: boolean;
} {
  if (isMissingRaw(raw)) {
    return { value: "Unknown Source", changed: false };
  }
  const input = raw as string;
  const trimmed = normalizeWhitespace(input);
  const mapped = SOURCE_ALIAS_MAP[trimmed.toLowerCase()];
  if (mapped) {
    return { value: mapped, changed: mapped !== input };
  }
  const titled = trimmed
    .split(" ")
    .map((w) => toTitleWord(w))
    .join(" ");
  return { value: titled, changed: titled !== input };
}

export function normalizePropertyType(raw: string | null | undefined): {
  value: string | null;
  changed: boolean;
} {
  if (isMissingRaw(raw)) return { value: null, changed: false };
  const input = raw as string;
  const trimmed = normalizeWhitespace(input);
  const mapped = PROPERTY_TYPE_MAP[trimmed.toLowerCase()];
  if (mapped) {
    return { value: mapped, changed: mapped !== input };
  }
  const titled = trimmed
    .split(" ")
    .map((w) => toTitleWord(w))
    .join(" ");
  return { value: titled, changed: titled !== input };
}

export function normalizeStatus(raw: string | null | undefined): {
  value: string | null;
  changed: boolean;
} {
  if (isMissingRaw(raw)) return { value: null, changed: false };
  const input = raw as string;
  const trimmed = normalizeWhitespace(input);
  const mapped = STATUS_MAP[trimmed.toLowerCase()];
  if (mapped) {
    return { value: mapped, changed: mapped !== input };
  }
  const titled = trimmed
    .split(" ")
    .map((w) => toTitleWord(w))
    .join(" ");
  return { value: titled, changed: titled !== input };
}

export interface ParsedNumericResult {
  value: number | null;
  formatted: boolean;
  invalid: boolean;
}

export function parseCurrency(raw: string | null | undefined): ParsedNumericResult {
  if (isMissingRaw(raw)) return { value: null, formatted: false, invalid: false };
  const input = (raw as string).trim();
  const isPlain = /^-?\d+(\.\d+)?$/.test(input);
  const cleaned = input.replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return { value: null, formatted: false, invalid: true };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return { value: null, formatted: false, invalid: true };
  }
  return {
    value: Math.round(num * 100) / 100,
    formatted: !isPlain,
    invalid: false,
  };
}

export function parseSqft(raw: string | null | undefined): ParsedNumericResult {
  if (isMissingRaw(raw)) return { value: null, formatted: false, invalid: false };
  const input = (raw as string).trim();
  const isPlain = /^\d+$/.test(input);
  const cleaned = input
    .replace(/,/g, "")
    .replace(/\s*(sq\.?\s*ft\.?|sqft|sf)\s*$/i, "")
    .trim();
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return { value: null, formatted: false, invalid: true };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return { value: null, formatted: false, invalid: true };
  }
  return {
    value: Math.round(num),
    formatted: !isPlain,
    invalid: false,
  };
}

export function parseNumber(
  raw: string | null | undefined,
  options?: { integer?: boolean }
): ParsedNumericResult {
  if (isMissingRaw(raw)) return { value: null, formatted: false, invalid: false };
  const input = (raw as string).trim();
  const isPlain = /^-?\d+(\.\d+)?$/.test(input);
  const cleaned = input.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return { value: null, formatted: false, invalid: true };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return { value: null, formatted: false, invalid: true };
  }
  return {
    value: options?.integer ? Math.round(num) : num,
    formatted: !isPlain,
    invalid: false,
  };
}

export type DateOrder = "DMY" | "MDY" | "AMBIGUOUS";

export interface BatchDateConventions {
  dashOrder: DateOrder;
  slashOrder: DateOrder;
}

export function inferBatchDateConventions(
  rawDates: Array<string | null | undefined>
): BatchDateConventions {
  let dashP1Gt12 = 0;
  let dashP2Gt12 = 0;
  let slashP1Gt12 = 0;
  let slashP2Gt12 = 0;

  for (const raw of rawDates) {
    if (!raw) continue;
    const s = raw.trim();
    const dashMatch = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (dashMatch) {
      const p1 = Number(dashMatch[1]);
      const p2 = Number(dashMatch[2]);
      if (p1 > 12) dashP1Gt12++;
      if (p2 > 12) dashP2Gt12++;
    }
    const slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashMatch) {
      const p1 = Number(slashMatch[1]);
      const p2 = Number(slashMatch[2]);
      if (p1 > 12) slashP1Gt12++;
      if (p2 > 12) slashP2Gt12++;
    }
  }

  const dashOrder: DateOrder =
    dashP1Gt12 > 0 && dashP2Gt12 === 0
      ? "DMY"
      : dashP2Gt12 > 0 && dashP1Gt12 === 0
        ? "MDY"
        : "AMBIGUOUS";

  const slashOrder: DateOrder =
    slashP2Gt12 > 0 && slashP1Gt12 === 0
      ? "MDY"
      : slashP1Gt12 > 0 && slashP2Gt12 === 0
        ? "DMY"
        : "AMBIGUOUS";

  return { dashOrder, slashOrder };
}

function formatValidIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

export type DateParseStatus =
  | "valid_iso"
  | "normalized"
  | "missing"
  | "ambiguous"
  | "invalid";

export function normalizeDate(
  raw: string | null | undefined,
  conventions: BatchDateConventions
): {
  value: string | null;
  status: DateParseStatus;
  changed: boolean;
} {
  if (isMissingRaw(raw)) {
    return { value: null, status: "missing", changed: false };
  }
  const s = (raw as string).trim();

  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const valid = formatValidIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return valid
      ? { value: valid, status: "valid_iso", changed: valid !== raw }
      : { value: null, status: "invalid", changed: false };
  }

  // YYYY/MM/DD
  const isoSlash = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (isoSlash) {
    const valid = formatValidIsoDate(
      Number(isoSlash[1]),
      Number(isoSlash[2]),
      Number(isoSlash[3])
    );
    return valid
      ? { value: valid, status: "normalized", changed: true }
      : { value: null, status: "invalid", changed: false };
  }

  // DD-MM-YYYY or MM-DD-YYYY
  const dash = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dash) {
    const p1 = Number(dash[1]);
    const p2 = Number(dash[2]);
    const y = Number(dash[3]);
    if (p1 > 12) {
      const valid = formatValidIsoDate(y, p2, p1);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (p2 > 12) {
      const valid = formatValidIsoDate(y, p1, p2);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (p1 === p2) {
      const valid = formatValidIsoDate(y, p1, p2);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (conventions.dashOrder === "DMY") {
      const valid = formatValidIsoDate(y, p2, p1);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (conventions.dashOrder === "MDY") {
      const valid = formatValidIsoDate(y, p1, p2);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    return { value: null, status: "ambiguous", changed: false };
  }

  // M/D/YYYY or D/M/YYYY
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const p1 = Number(slash[1]);
    const p2 = Number(slash[2]);
    const y = Number(slash[3]);
    if (p2 > 12) {
      const valid = formatValidIsoDate(y, p1, p2);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (p1 > 12) {
      const valid = formatValidIsoDate(y, p2, p1);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (p1 === p2) {
      const valid = formatValidIsoDate(y, p1, p2);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (conventions.slashOrder === "MDY") {
      const valid = formatValidIsoDate(y, p1, p2);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    if (conventions.slashOrder === "DMY") {
      const valid = formatValidIsoDate(y, p2, p1);
      return valid
        ? { value: valid, status: "normalized", changed: true }
        : { value: null, status: "invalid", changed: false };
    }
    return { value: null, status: "ambiguous", changed: false };
  }

  return { value: null, status: "invalid", changed: false };
}
