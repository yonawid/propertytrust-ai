import { jaroWinklerSimilarity } from "./similarity";
import { isPlausibleSqft } from "@/lib/validation/validator";

export interface MatchableEntity {
  canonicalKey: string;
  address: string;
  streetNumber: string | null;
  streetName: string | null;
  unit: string | null;
  city: string;
  state: string;
  zip: string | null;
  propertyType: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  listPrice: number | null;
  arvEstimate: number | null;
  externalIds: string[];
  sources: string[];
}

export type MatchTier =
  | "exact_normalized"
  | "ambiguous_fuzzy"
  | "same_street_spec_match"
  | "distinct_units_blocked"
  | "reused_id_warning";

export interface CandidateMatchResult {
  leftCanonicalKey: string;
  rightCanonicalKey: string;
  matchTier: MatchTier;
  heuristicScore: number;
  supportingEvidence: string[];
  conflictingEvidence: string[];
  recommendedAction:
    | "auto_merge"
    | "review_merge"
    | "keep_separate"
    | "resolve_conflict";
  requiresHumanReview: boolean;
}

function withinPercent(a: number | null, b: number | null, pct: number): boolean {
  if (a === null || b === null || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) <= pct;
}

function normalizeStreetForComparison(streetName: string | null): string {
  return (streetName ?? "").trim().toLowerCase();
}

export function detectAmbiguousCandidates(
  entities: MatchableEntity[]
): CandidateMatchResult[] {
  const candidates: CandidateMatchResult[] = [];
  const seenPairs = new Set<string>();

  const pairId = (a: string, b: string) =>
    a < b ? `${a}||${b}` : `${b}||${a}`;

  // 1. Block by (state, normalized city) — avoids O(n^2) comparisons across markets
  const blocks = new Map<string, MatchableEntity[]>();
  for (const entity of entities) {
    const blockKey = `${entity.state.toUpperCase()}|${entity.city.toLowerCase()}`;
    const list = blocks.get(blockKey) ?? [];
    list.push(entity);
    blocks.set(blockKey, list);
  }

  for (const block of blocks.values()) {
    for (let i = 0; i < block.length; i++) {
      for (let j = i + 1; j < block.length; j++) {
        const left = block[i];
        const right = block[j];
        if (left.canonicalKey === right.canonicalKey) continue;

        const key = pairId(left.canonicalKey, right.canonicalKey);
        if (seenPairs.has(key)) continue;

        const leftStreet = normalizeStreetForComparison(left.streetName);
        const rightStreet = normalizeStreetForComparison(right.streetName);
        const sameStreetNum =
          Boolean(left.streetNumber) && left.streetNumber === right.streetNumber;
        const streetSim = jaroWinklerSimilarity(leftStreet, rightStreet);

        // HARD SAFEGUARD: Same building address with explicitly different units (e.g. Unit 2A vs Unit 2B)
        if (
          sameStreetNum &&
          streetSim >= 0.95 &&
          left.unit &&
          right.unit &&
          left.unit !== right.unit
        ) {
          seenPairs.add(key);
          candidates.push({
            leftCanonicalKey: left.canonicalKey,
            rightCanonicalKey: right.canonicalKey,
            matchTier: "distinct_units_blocked",
            heuristicScore: 0.92,
            supportingEvidence: [
              `Same building street address (${left.streetNumber} ${left.streetName}, ${left.city}, ${left.state})`,
            ],
            conflictingEvidence: [
              `Distinct apartment/unit designators: Unit ${left.unit} vs Unit ${right.unit} — blocked from merging`,
            ],
            recommendedAction: "keep_separate",
            requiresHumanReview: false,
          });
          continue;
        }

        // Skip pairs with conflicting explicit unit numbers
        if (left.unit && right.unit && left.unit !== right.unit) {
          continue;
        }

        // TIER 3a: Same street number + high street-name fuzzy similarity (typo or missing unit variant)
        if (sameStreetNum && streetSim >= 0.82) {
          const supporting: string[] = [
            `Identical house number (${left.streetNumber}) in ${left.city}, ${left.state}`,
            `High heuristic street similarity (${streetSim.toFixed(3)}) between "${left.streetName}" and "${right.streetName}"`,
          ];
          const conflicting: string[] = [];

          if (leftStreet !== rightStreet) {
            conflicting.push(
              `Street spelling differs ("${left.streetName}" vs "${right.streetName}")`
            );
          }
          if (left.unit !== right.unit) {
            conflicting.push(
              `Unit missing on one record (${left.unit ? `Unit ${left.unit}` : "none"} vs ${right.unit ? `Unit ${right.unit}` : "none"})`
            );
          }
          if (left.yearBuilt && right.yearBuilt && left.yearBuilt === right.yearBuilt) {
            supporting.push(`Matching year built (${left.yearBuilt})`);
          } else if (left.yearBuilt && right.yearBuilt) {
            conflicting.push(`Year built differs (${left.yearBuilt} vs ${right.yearBuilt})`);
          }
          if (
            isPlausibleSqft(left.sqft) &&
            isPlausibleSqft(right.sqft) &&
            withinPercent(left.sqft, right.sqft, 0.02)
          ) {
            supporting.push(`Matching square footage (${left.sqft} sqft)`);
          }
          if (
            left.listPrice &&
            right.listPrice &&
            left.listPrice !== right.listPrice
          ) {
            conflicting.push(
              `List price differs ($${left.listPrice.toLocaleString()} vs $${right.listPrice.toLocaleString()})`
            );
          }

          seenPairs.add(key);
          candidates.push({
            leftCanonicalKey: left.canonicalKey,
            rightCanonicalKey: right.canonicalKey,
            matchTier: "ambiguous_fuzzy",
            heuristicScore: streetSim,
            supportingEvidence: supporting,
            conflictingEvidence: conflicting,
            recommendedAction: "review_merge",
            requiresHumanReview: true,
          });
          continue;
        }

        // TIER 3b: Same exact street name + different house number + strong identical parcel specs
        // Surfaces suspicious same-street duplicates (e.g. 5917 vs 6857 Cedar Blvd) for human/AI review
        // while rejecting unrelated houses on the same street.
        if (
          !sameStreetNum &&
          leftStreet.length > 0 &&
          leftStreet === rightStreet
        ) {
          const sameType =
            Boolean(left.propertyType) && left.propertyType === right.propertyType;
          const sameYear =
            left.yearBuilt !== null && left.yearBuilt === right.yearBuilt;
          const sameLot = withinPercent(left.lotSqft, right.lotSqft, 0.01);
          const sameArv = withinPercent(left.arvEstimate, right.arvEstimate, 0.01);
          const sameSqft =
            isPlausibleSqft(left.sqft) &&
            isPlausibleSqft(right.sqft) &&
            withinPercent(left.sqft, right.sqft, 0.02);

          if (sameType && sameYear && sameLot && (sameArv || sameSqft)) {
            const supporting: string[] = [
              `Same street (${left.streetName}) in ${left.city}, ${left.state}`,
              `Identical parcel attributes: ${left.propertyType}, built ${left.yearBuilt}, lot ${left.lotSqft?.toLocaleString()} sqft`,
            ];
            if (sameSqft) {
              supporting.push(`Identical living area (${left.sqft?.toLocaleString()} sqft)`);
            }
            if (sameArv) {
              supporting.push(`Identical ARV estimate ($${left.arvEstimate?.toLocaleString()})`);
            }

            const conflicting: string[] = [
              `Different house numbers (${left.streetNumber ?? "?"} vs ${right.streetNumber ?? "?"}) — never auto-merged`,
            ];
            if (left.zip && right.zip && left.zip !== right.zip) {
              conflicting.push(`Different ZIP codes (${left.zip} vs ${right.zip})`);
            }
            if (
              left.listPrice &&
              right.listPrice &&
              left.listPrice !== right.listPrice
            ) {
              conflicting.push(
                `Different list prices ($${left.listPrice.toLocaleString()} vs $${right.listPrice.toLocaleString()})`
              );
            }

            seenPairs.add(key);
            candidates.push({
              leftCanonicalKey: left.canonicalKey,
              rightCanonicalKey: right.canonicalKey,
              matchTier: "same_street_spec_match",
              heuristicScore: 0.76,
              supportingEvidence: supporting,
              conflictingEvidence: conflicting,
              recommendedAction: "review_merge",
              requiresHumanReview: true,
            });
          }
        }
      }
    }
  }

  return candidates;
}

export interface ReusedExternalIdWarning {
  externalId: string;
  canonicalKeys: string[];
  addresses: string[];
  states: string[];
}

export function detectReusedExternalIds(
  entities: MatchableEntity[]
): ReusedExternalIdWarning[] {
  const byExtId = new Map<string, MatchableEntity[]>();

  for (const entity of entities) {
    for (const extId of entity.externalIds) {
      const trimmed = extId.trim();
      if (!trimmed) continue;
      const list = byExtId.get(trimmed) ?? [];
      list.push(entity);
      byExtId.set(trimmed, list);
    }
  }

  const warnings: ReusedExternalIdWarning[] = [];
  for (const [externalId, list] of byExtId.entries()) {
    const uniqueKeys = Array.from(new Set(list.map((e) => e.canonicalKey)));
    if (uniqueKeys.length > 1) {
      warnings.push({
        externalId,
        canonicalKeys: uniqueKeys,
        addresses: list.map((e) => `${e.address}, ${e.city}, ${e.state}`),
        states: Array.from(new Set(list.map((e) => e.state))),
      });
    }
  }

  return warnings.sort((a, b) => b.canonicalKeys.length - a.canonicalKeys.length);
}
