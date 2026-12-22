import {
  AiConflictAnalysisSchema,
  AiMatchAnalysisSchema,
  type VerifiedAiAnalysis,
} from "./schemas";
import { isPlausiblePrice, isPlausibleSqft } from "@/lib/validation/validator";

export interface PropertySnapshotForAi {
  displayCode?: string | null;
  address: string;
  streetNumber?: string | null;
  streetName?: string | null;
  unit?: string | null;
  city: string;
  state: string;
  zip?: string | null;
  propertyType?: string | null;
  beds?: number | null;
  baths?: number | null;
  sqft?: number | null;
  yearBuilt?: number | null;
  lotSqft?: number | null;
  listPrice?: number | null;
  arvEstimate?: number | null;
  repairEstimate?: number | null;
  rentEstimateMonthly?: number | null;
  status?: string | null;
  sources?: string[];
}

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /disregard\s+(all\s+)?(previous|prior|system)/i,
  /system\s*prompt/i,
  /you\s+are\s+now\s+/i,
  /output\s+merge\s+for\s+all/i,
  /<\s*\/?\s*untrusted_property_data\s*>/i,
];

const ALLOWED_INPUT_FIELDS = new Set([
  "address",
  "streetNumber",
  "street_number",
  "streetName",
  "street_name",
  "unit",
  "city",
  "state",
  "zip",
  "propertyType",
  "property_type",
  "beds",
  "baths",
  "sqft",
  "yearBuilt",
  "year_built",
  "lotSqft",
  "lot_sqft",
  "listPrice",
  "list_price",
  "arvEstimate",
  "arv_estimate",
  "repairEstimate",
  "repair_estimate",
  "rentEstimateMonthly",
  "rent_estimate_monthly",
  "status",
  "sources",
  "source",
  "listed_date",
  "days_listed",
]);

function sanitizeUntrustedString(value: string): {
  clean: string;
  flaggedInjection: boolean;
} {
  const flaggedInjection = PROMPT_INJECTION_PATTERNS.some((re) => re.test(value));
  const clean = value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/<\s*\/?\s*untrusted_property_data\s*>/gi, "[redacted-tag]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  return { clean, flaggedInjection };
}

export function sanitizePropertyForPrompt(record: PropertySnapshotForAi): {
  sanitized: Record<string, unknown>;
  injectionAttemptDetected: boolean;
} {
  let injectionAttemptDetected = false;

  const cleanStr = (val: string | null | undefined): string | null => {
    if (!val) return null;
    const res = sanitizeUntrustedString(val);
    if (res.flaggedInjection) injectionAttemptDetected = true;
    return res.clean;
  };

  const sanitized: Record<string, unknown> = {
    address: cleanStr(record.address),
    street_number: cleanStr(record.streetNumber),
    street_name: cleanStr(record.streetName),
    unit: cleanStr(record.unit),
    city: cleanStr(record.city),
    state: cleanStr(record.state),
    zip: cleanStr(record.zip),
    property_type: cleanStr(record.propertyType),
    beds: record.beds ?? null,
    baths: record.baths ?? null,
    sqft: record.sqft ?? null,
    year_built: record.yearBuilt ?? null,
    lot_sqft: record.lotSqft ?? null,
    list_price: record.listPrice ?? null,
    arv_estimate: record.arvEstimate ?? null,
    repair_estimate: record.repairEstimate ?? null,
    rent_estimate_monthly: record.rentEstimateMonthly ?? null,
    status: cleanStr(record.status),
    sources: (record.sources ?? []).map((s) => cleanStr(s)).filter(Boolean),
  };

  return { sanitized, injectionAttemptDetected };
}

/**
 * Deterministic post-AI verification layer for ambiguous duplicate evaluation.
 * Rejects malformed schemas, flags ungrounded citations, and overrides unsafe
 * merge recommendations (conflicting unit numbers, different cities/states, etc.).
 */
export function verifyMatchAiOutput(params: {
  rawJson: unknown;
  left: PropertySnapshotForAi;
  right: PropertySnapshotForAi;
  model: string;
  injectionAttemptDetected: boolean;
}): VerifiedAiAnalysis {
  const parsed = AiMatchAnalysisSchema.parse(params.rawJson);
  const guardrailOverrides: string[] = [];

  let verdict = parsed.verdict;
  let recommendedAction = parsed.recommendedAction;

  // Guardrail 1: NEVER allow LLM to recommend merging explicitly different apartment/unit numbers
  const leftUnit = params.left.unit?.trim().toUpperCase() || null;
  const rightUnit = params.right.unit?.trim().toUpperCase() || null;
  if (
    leftUnit &&
    rightUnit &&
    leftUnit !== rightUnit &&
    (recommendedAction === "merge" || verdict === "likely_same_property")
  ) {
    verdict = "likely_distinct_properties";
    recommendedAction = "keep_separate";
    guardrailOverrides.push(
      `Overrode unsafe AI merge recommendation: conflicting apartment/unit numbers (Unit ${leftUnit} vs Unit ${rightUnit}).`
    );
  }

  // Guardrail 2: NEVER allow LLM to recommend merging records in different cities or states
  const sameCity =
    params.left.city.trim().toLowerCase() ===
    params.right.city.trim().toLowerCase();
  const sameState =
    params.left.state.trim().toUpperCase() ===
    params.right.state.trim().toUpperCase();
  if (
    (!sameCity || !sameState) &&
    (recommendedAction === "merge" || verdict === "likely_same_property")
  ) {
    verdict = "likely_distinct_properties";
    recommendedAction = "keep_separate";
    guardrailOverrides.push(
      `Overrode unsafe AI merge recommendation: records belong to different jurisdictions (${params.left.city}, ${params.left.state} vs ${params.right.city}, ${params.right.state}).`
    );
  }

  // Guardrail 3: Different house numbers on the same street cannot be auto-endorsed as merge without warning
  const leftNum = params.left.streetNumber?.trim().toUpperCase() || null;
  const rightNum = params.right.streetNumber?.trim().toUpperCase() || null;
  if (
    leftNum &&
    rightNum &&
    leftNum !== rightNum &&
    recommendedAction === "merge"
  ) {
    recommendedAction = "manual_review";
    if (verdict === "likely_same_property") {
      verdict = "uncertain_needs_human";
    }
    guardrailOverrides.push(
      `Downgraded AI merge recommendation to manual_review: street numbers differ (${leftNum} vs ${rightNum}), requiring human parcel verification.`
    );
  }

  // Guardrail 4: Grounding check on cited fields
  const validCited: string[] = [];
  const ungroundedCited: string[] = [];
  for (const field of parsed.citedFields) {
    if (ALLOWED_INPUT_FIELDS.has(field)) {
      validCited.push(field);
    } else {
      ungroundedCited.push(field);
    }
  }

  return {
    kind: "match",
    model: params.model,
    verifiedAt: new Date().toISOString(),
    verdict,
    recommendedAction,
    reasoning: parsed.reasoning,
    supportingEvidence: parsed.supportingEvidence,
    conflictingEvidence: parsed.conflictingEvidence,
    citedFields: validCited,
    ungroundedCitedFields: ungroundedCited,
    guardrailOverrides,
    injectionAttemptDetected: params.injectionAttemptDetected,
    requiresHumanConfirmation: true,
  };
}

/**
 * Deterministic post-AI verification layer for multi-source factual conflicts.
 * Ensures the LLM cannot invent ungrounded prices/values or endorse outliers.
 */
export function verifyConflictAiOutput(params: {
  rawJson: unknown;
  field: string;
  validCandidateValues: Array<string | number>;
  arvEstimate?: number | null;
  model: string;
  injectionAttemptDetected: boolean;
}): VerifiedAiAnalysis {
  const parsed = AiConflictAnalysisSchema.parse(params.rawJson);
  const guardrailOverrides: string[] = [];

  let verdict = parsed.verdict;
  let recommendedAction = parsed.recommendedAction;
  let recommendedValue = parsed.recommendedValue;

  // Guardrail 1: Recommended value MUST match one of the actual valid source values (no fabrication)
  if (recommendedValue !== null) {
    const matchesSource = params.validCandidateValues.some(
      (v) => String(v) === String(recommendedValue)
    );
    if (!matchesSource) {
      guardrailOverrides.push(
        `Blocked ungrounded AI value (${String(recommendedValue)}): does not match any valid source record (${params.validCandidateValues.join(", ")}).`
      );
      recommendedValue = null;
      recommendedAction = "manual_review";
      verdict = "uncertain_needs_human";
    }
  }

  // Guardrail 2: Domain plausibility check on recommended numeric values
  if (recommendedValue !== null && params.field === "list_price") {
    const num = Number(recommendedValue);
    if (!isPlausiblePrice(num, params.arvEstimate ?? null)) {
      guardrailOverrides.push(
        `Blocked implausible AI price recommendation ($${num.toLocaleString()}).`
      );
      recommendedValue = null;
      recommendedAction = "manual_review";
      verdict = "uncertain_needs_human";
    }
  } else if (recommendedValue !== null && params.field === "sqft") {
    const num = Number(recommendedValue);
    if (!isPlausibleSqft(num)) {
      guardrailOverrides.push(
        `Blocked implausible AI sqft recommendation (${num}).`
      );
      recommendedValue = null;
      recommendedAction = "manual_review";
      verdict = "uncertain_needs_human";
    }
  }

  const validCited: string[] = [];
  const ungroundedCited: string[] = [];
  for (const field of parsed.citedFields) {
    if (ALLOWED_INPUT_FIELDS.has(field)) {
      validCited.push(field);
    } else {
      ungroundedCited.push(field);
    }
  }

  return {
    kind: "conflict",
    model: params.model,
    verifiedAt: new Date().toISOString(),
    verdict,
    recommendedAction,
    recommendedValue,
    recommendedSource: parsed.recommendedSource,
    reasoning: parsed.reasoning,
    supportingEvidence: parsed.supportingEvidence,
    conflictingEvidence: parsed.conflictingEvidence,
    citedFields: validCited,
    ungroundedCitedFields: ungroundedCited,
    guardrailOverrides,
    injectionAttemptDetected: params.injectionAttemptDetected,
    requiresHumanConfirmation: true,
  };
}
