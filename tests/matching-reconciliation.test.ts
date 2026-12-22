import { describe, expect, it } from "vitest";
import { parseAndCleanCsv } from "@/lib/ingestion/csv-parser";
import {
  detectAmbiguousCandidates,
  detectReusedExternalIds,
  type MatchableEntity,
} from "@/lib/matching/dedupe";
import { reconcilePropertyCluster } from "@/lib/matching/reconcile";

function makeCsv(rows: string[]): string {
  const header =
    "record_id,id,address,city,state,zip,property_type,beds,baths,sqft,year_built,lot_sqft,list_price,arv_estimate,repair_estimate,rent_estimate_monthly,days_listed,status,source,listed_date";
  return [header, ...rows].join("\n");
}

describe("Deduplication and field-aware reconciliation", () => {
  it("consolidates exact duplicates, discards extreme price outlier, and recovers missing fields from siblings", () => {
    const csv = makeCsv([
      'R1,P006,9678 Magnolia Ct,Atlanta,GA,,Single Family,4,2,2470,2013,7593,"$144,000.0",213000,27000,1850,18,New,agent spreadsheet,2026-04-02',
      "R2,P006,9678 MAGNOLIA CT,atlanta,GA,30361,Single Family,4,,2470,2013,7593,144000,213000,27000,1850,18,New,LEGACY,2026-04-20",
      "R3,P006,9678 Magnolia Court,Atlanta,GA,30361,Single Family,4,2,,2013,7593,1200,213000,27000,1850,18,New,Partner Feed,2026-11-19",
    ]);

    const parsed = parseAndCleanCsv(csv);
    const keys = new Set(parsed.rows.map((r) => r.canonicalKey));
    expect(keys.size).toBe(1);

    const draft = reconcilePropertyCluster(
      parsed.rows[0].canonicalKey!,
      parsed.rows
    );
    expect(draft.validationStatus).toBe("verified");
    expect(draft.listPrice).toBe(144000);
    expect(draft.zip).toBe("30361");
    expect(draft.baths).toBe(2);
    expect(draft.sqft).toBe(2470);
    expect(draft.siblingRecoveries).toBeGreaterThanOrEqual(4);
    expect(draft.reviewItems).toHaveLength(0);
    expect(
      draft.auditEvents.some((e) => e.fieldName === "list_price" && e.reason.includes("outlier"))
    ).toBe(true);
  });

  it("routes plausible multi-source price conflicts to high-priority human review instead of silently closing", () => {
    const csv = makeCsv([
      "R1,P025,5244 Sycamore St,Kansas Cty,MO,64148,Townhouse,2,2.5,3055,1980,9067,218000,326000,39000,2490,86,Pending,Partner Feed,2026-06-15",
      "R2,P025,5244 Sycamore Street,Kansas City,MO,64148,Townhouse,2,2.5,3055,1980,9067,206000,326000,39000,2490,86,Pending,county_records,2026-03-11",
    ]);

    const parsed = parseAndCleanCsv(csv);
    const draft = reconcilePropertyCluster(
      parsed.rows[0].canonicalKey!,
      parsed.rows
    );

    expect(draft.validationStatus).toBe("needs_review");
    // Market precedence favors Partner Feed ($218,000) as tentative proposal, but requires review
    expect(draft.listPrice).toBe(218000);
    expect(draft.reviewItems).toHaveLength(1);
    expect(draft.reviewItems[0].itemType).toBe("price_conflict");
    expect(draft.reviewItems[0].priority).toBe("high");
  });

  it("quarantines standalone outlier prices and strips them from canonical listPrice", () => {
    const csv = makeCsv([
      "R1,P034,1431 Oak Blvd,Atlanta,GA,30346,Townhouse,3,2.5,2169,2014,9491,9999999,366000,39000,3650,12,Active,manual entry,2026-11-08",
    ]);

    const parsed = parseAndCleanCsv(csv);
    const draft = reconcilePropertyCluster(
      parsed.rows[0].canonicalKey!,
      parsed.rows
    );

    expect(draft.validationStatus).toBe("quarantined");
    expect(draft.listPrice).toBeNull();
    expect(draft.reviewItems[0].itemType).toBe("critical_outlier");
    expect(draft.reviewItems[0].priority).toBe("high");
  });

  it("protects human-locked canonical fields from being silently overwritten by a newer import", () => {
    const csv = makeCsv([
      "R1,P025,5244 Sycamore St,Kansas City,MO,64148,Townhouse,2,2.5,3055,1980,9067,206000,326000,39000,2490,86,Pending,county_records,2026-12-01",
    ]);

    const parsed = parseAndCleanCsv(csv);
    const draft = reconcilePropertyCluster(
      parsed.rows[0].canonicalKey!,
      parsed.rows,
      {
        id: "existing-uuid",
        canonicalKey: parsed.rows[0].canonicalKey!,
        zip: "64148",
        beds: 2,
        baths: 2.5,
        sqft: 3055,
        listPrice: 218000,
        propertyType: "Townhouse",
        yearBuilt: 1980,
        lotSqft: 9067,
        arvEstimate: 326000,
        repairEstimate: 39000,
        rentEstimateMonthly: 2490,
        daysListed: 86,
        status: "Pending",
        listedDate: "2026-06-15",
        humanLockedFields: { list_price: true },
      }
    );

    expect(draft.listPrice).toBe(218000); // Protected!
    expect(draft.validationStatus).toBe("needs_review");
    expect(draft.reviewItems[0].itemType).toBe("price_conflict");
  });

  it("blocks distinct apartment units from merging while surfacing fuzzy street typos for review", () => {
    const entities: MatchableEntity[] = [
      {
        canonicalKey: "100|oak st|2a|dallas|tx",
        address: "100 Oak St Unit 2A",
        streetNumber: "100",
        streetName: "Oak St",
        unit: "2A",
        city: "Dallas",
        state: "TX",
        zip: "75201",
        propertyType: "Townhouse",
        beds: 2,
        baths: 2,
        sqft: 1150,
        yearBuilt: 2005,
        lotSqft: 2500,
        listPrice: 215000,
        arvEstimate: 260000,
        externalIds: ["A1"],
        sources: ["Partner Feed"],
      },
      {
        canonicalKey: "100|oak st|2b|dallas|tx",
        address: "100 Oak St Unit 2B",
        streetNumber: "100",
        streetName: "Oak St",
        unit: "2B",
        city: "Dallas",
        state: "TX",
        zip: "75201",
        propertyType: "Townhouse",
        beds: 2,
        baths: 2,
        sqft: 1150,
        yearBuilt: 2005,
        lotSqft: 2500,
        listPrice: 219000,
        arvEstimate: 265000,
        externalIds: ["A2"],
        sources: ["County Records"],
      },
      {
        canonicalKey: "1525|hickory ln||fort worth|tx",
        address: "1525 Hickory Ln",
        streetNumber: "1525",
        streetName: "Hickory Ln",
        unit: null,
        city: "Fort Worth",
        state: "TX",
        zip: "76114",
        propertyType: "Single Family",
        beds: 3,
        baths: 2,
        sqft: 1976,
        yearBuilt: 1986,
        lotSqft: 5535,
        listPrice: 156000,
        arvEstimate: 254000,
        externalIds: ["P001"],
        sources: ["Partner Feed"],
      },
      {
        canonicalKey: "1525|hickry ln||fort worth|tx",
        address: "1525 Hickry Ln",
        streetNumber: "1525",
        streetName: "Hickry Ln",
        unit: null,
        city: "Fort Worth",
        state: "TX",
        zip: "76114",
        propertyType: "Single Family",
        beds: 3,
        baths: 2,
        sqft: 1976,
        yearBuilt: 1986,
        lotSqft: 5535,
        listPrice: 164000,
        arvEstimate: 254000,
        externalIds: ["P999"],
        sources: ["Manual Entry"],
      },
    ];

    const candidates = detectAmbiguousCandidates(entities);
    const unitBlocked = candidates.find(
      (c) => c.matchTier === "distinct_units_blocked"
    );
    expect(unitBlocked).toBeDefined();
    expect(unitBlocked?.recommendedAction).toBe("keep_separate");
    expect(unitBlocked?.requiresHumanReview).toBe(false);

    const fuzzyMatch = candidates.find((c) => c.matchTier === "ambiguous_fuzzy");
    expect(fuzzyMatch).toBeDefined();
    expect(fuzzyMatch?.recommendedAction).toBe("review_merge");
    expect(fuzzyMatch?.requiresHumanReview).toBe(true);
  });

  it("flags reused external IDs across unrelated properties without merging them", () => {
    const warnings = detectReusedExternalIds([
      {
        canonicalKey: "6819|oak ave||houston|tx",
        address: "6819 Oak Ave",
        streetNumber: "6819",
        streetName: "Oak Ave",
        unit: null,
        city: "Houston",
        state: "TX",
        zip: "77061",
        propertyType: "Single Family",
        beds: 3,
        baths: 2,
        sqft: 1955,
        yearBuilt: 1983,
        lotSqft: 5084,
        listPrice: 373000,
        arvEstimate: 490000,
        externalIds: ["P031"],
        sources: ["Manual Entry"],
      },
      {
        canonicalKey: "473|pine ln||atlanta|ga",
        address: "473 Pine Ln",
        streetNumber: "473",
        streetName: "Pine Ln",
        unit: null,
        city: "Atlanta",
        state: "GA",
        zip: "30346",
        propertyType: "Townhouse",
        beds: 3,
        baths: 2.5,
        sqft: 2169,
        yearBuilt: 2014,
        lotSqft: 9491,
        listPrice: 271000,
        arvEstimate: 366000,
        externalIds: ["P031"],
        sources: ["Manual Entry"],
      },
    ]);

    expect(warnings).toHaveLength(1);
    expect(warnings[0].externalId).toBe("P031");
    expect(warnings[0].states).toEqual(["TX", "GA"]);
  });
});
