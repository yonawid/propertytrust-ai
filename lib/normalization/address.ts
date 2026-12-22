import type { ParsedAddress } from "@/types/property";

const STREET_SUFFIX_MAP: Record<string, string> = {
  street: "St",
  st: "St",
  avenue: "Ave",
  ave: "Ave",
  av: "Ave",
  lane: "Ln",
  ln: "Ln",
  drive: "Dr",
  dr: "Dr",
  boulevard: "Blvd",
  blvd: "Blvd",
  court: "Ct",
  ct: "Ct",
  road: "Rd",
  rd: "Rd",
  circle: "Cir",
  cir: "Cir",
  place: "Pl",
  pl: "Pl",
  parkway: "Pkwy",
  pkwy: "Pkwy",
  terrace: "Ter",
  ter: "Ter",
  trail: "Trl",
  trl: "Trl",
  way: "Way",
};

const DIRECTIONAL_MAP: Record<string, string> = {
  north: "N",
  n: "N",
  south: "S",
  s: "S",
  east: "E",
  e: "E",
  west: "W",
  w: "W",
  northeast: "NE",
  ne: "NE",
  northwest: "NW",
  nw: "NW",
  southeast: "SE",
  se: "SE",
  southwest: "SW",
  sw: "SW",
};

export function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function toTitleWord(word: string): string {
  if (!word) return "";
  if (/^\d+(st|nd|rd|th)$/i.test(word)) {
    return word.toLowerCase();
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export interface NormalizedAddressResult extends ParsedAddress {
  changed: boolean;
  reasons: string[];
}

export function normalizeAddress(
  rawAddress: string,
  normalizedCity: string | null,
  normalizedState: string | null
): NormalizedAddressResult {
  const trimmed = normalizeWhitespace(rawAddress);
  const reasons: string[] = [];

  if (trimmed !== rawAddress) {
    reasons.push("trimmed whitespace");
  }

  // Extract apartment / unit / suite designators before suffix normalization
  let unit: string | null = null;
  let core = trimmed;

  const unitRegex =
    /(?:,?\s+|\s+)(?:apt\.?|apartment|unit|suite|ste\.?|#)\s*([a-z0-9-]+)\s*$/i;
  const unitMatch = core.match(unitRegex);
  if (unitMatch) {
    unit = unitMatch[1].toUpperCase();
    core = core.slice(0, unitMatch.index).trim().replace(/,+$/, "");
    if (!/\bUnit\s+[A-Z0-9-]+$/.test(trimmed)) {
      reasons.push("standardized unit designator");
    }
  } else {
    // Also support compact "#2A" right at end without space
    const compactHash = core.match(/(?:,?\s+)#([a-z0-9-]+)\s*$/i);
    if (compactHash) {
      unit = compactHash[1].toUpperCase();
      core = core.slice(0, compactHash.index).trim().replace(/,+$/, "");
      reasons.push("standardized unit designator");
    }
  }

  // Strip stray punctuation in street tokens while preserving hyphens inside numbers
  const rawTokens = core
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return {
      display: "",
      canonicalKey: "",
      streetNumber: null,
      streetName: null,
      unit,
      changed: trimmed !== rawAddress,
      reasons,
    };
  }

  let streetNumber: string | null = null;
  let nameTokens = [...rawTokens];

  if (/^\d+[a-z]?$/i.test(rawTokens[0])) {
    streetNumber = rawTokens[0].toUpperCase();
    nameTokens = rawTokens.slice(1);
  }

  // Standardize leading directional (e.g., "North Main St" -> "N Main St")
  if (nameTokens.length >= 2) {
    const firstLower = nameTokens[0].toLowerCase();
    if (DIRECTIONAL_MAP[firstLower]) {
      const mapped = DIRECTIONAL_MAP[firstLower];
      if (nameTokens[0] !== mapped) {
        reasons.push("standardized directional prefix");
      }
      nameTokens[0] = mapped;
    }
  }

  // Standardize trailing street suffix (e.g., "Street" -> "St", "Lane" -> "Ln")
  if (nameTokens.length >= 2) {
    const lastIdx = nameTokens.length - 1;
    const lastLower = nameTokens[lastIdx].toLowerCase();
    if (STREET_SUFFIX_MAP[lastLower]) {
      const mapped = STREET_SUFFIX_MAP[lastLower];
      if (nameTokens[lastIdx] !== mapped) {
        reasons.push("standardized street suffix");
      }
      nameTokens[lastIdx] = mapped;
    }
  }

  // Title-case remaining street name tokens (preserving normalized directionals/suffixes)
  const formattedStreetTokens = nameTokens.map((tok, idx) => {
    const lower = tok.toLowerCase();
    if (idx === 0 && DIRECTIONAL_MAP[lower] && nameTokens.length >= 2) {
      return DIRECTIONAL_MAP[lower];
    }
    if (
      idx === nameTokens.length - 1 &&
      STREET_SUFFIX_MAP[lower] &&
      nameTokens.length >= 2
    ) {
      return STREET_SUFFIX_MAP[lower];
    }
    return toTitleWord(tok);
  });

  const streetName =
    formattedStreetTokens.length > 0 ? formattedStreetTokens.join(" ") : null;

  const displayParts = [streetNumber, streetName, unit ? `Unit ${unit}` : null].filter(
    Boolean
  );
  const display = displayParts.join(" ");

  if (display !== trimmed && reasons.length === 0) {
    reasons.push("standardized address casing");
  }

  const keyNumber = (streetNumber ?? "").toLowerCase();
  const keyStreet = (streetName ?? "").toLowerCase();
  const keyUnit = (unit ?? "").toLowerCase();
  const keyCity = (normalizedCity ?? "").toLowerCase();
  const keyState = (normalizedState ?? "").toLowerCase();
  const canonicalKey = `${keyNumber}|${keyStreet}|${keyUnit}|${keyCity}|${keyState}`;

  return {
    display,
    canonicalKey,
    streetNumber,
    streetName,
    unit,
    changed: display !== rawAddress,
    reasons,
  };
}
