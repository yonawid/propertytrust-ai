import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseAndCleanCsv, CsvValidationError } from "@/lib/ingestion/csv-parser";
import {
  detectAmbiguousCandidates,
  detectReusedExternalIds,
} from "@/lib/matching/dedupe";
import { reconcilePropertyCluster } from "@/lib/matching/reconcile";
import { computeBatchQualitySummary } from "@/lib/quality/scorer";
import {
  buildCanonicalCsvExport,
  sanitizeCsvCell,
} from "@/lib/export/csv-exporter";
import type { CanonicalProperty } from "@/types/property";

describe("Official 187-row messy-properties.csv end-to-end processing", () => {
  it("cleans, deduplicates, reconciles, and scores all 187 seed rows accurately", () => {
    const csvPath = path.join(process.cwd(), "data", "messy-properties.csv");
    const csvText = fs.readFileSync(csvPath, "utf8");

    const parsed = parseAndCleanCsv(csvText);
    expect(parsed.rows).toHaveLength(187);
    expect(parsed.malformedCount).toBe(0);
    expect(parsed.dateConventions).toEqual({ dashOrder: "DMY", slashOrder: "MDY" });

    // Group by canonical key
    const clusters = new Map<string, typeof parsed.rows>();
    for (const row of parsed.rows) {
      const list = clusters.get(row.canonicalKey!) ?? [];
      list.push(row);
      clusters.set(row.canonicalKey!, list);
    }

    expect(clusters.size).toBe(120);

    const canonicals = Array.from(clusters.entries()).map(([key, rows]) =>
      reconcilePropertyCluster(key, rows)
    );

    const exactDuplicatesFound = parsed.rows.length - canonicals.length;
    expect(exactDuplicatesFound).toBe(67);

    const priceConflicts = canonicals.filter((c) =>
      c.reviewItems.some((r) => r.itemType === "price_conflict")
    );
    expect(priceConflicts).toHaveLength(3);

    const verified = canonicals.filter((c) => c.validationStatus === "verified");
    expect(verified).toHaveLength(68);

    const entities = canonicals.map((c) => ({
      canonicalKey: c.canonicalKey,
      address: c.address,
      streetNumber: c.streetNumber,
      streetName: c.streetName,
      unit: c.unit,
      city: c.city,
      state: c.state,
      zip: c.zip,
      propertyType: c.propertyType,
      beds: c.beds,
      baths: c.baths,
      sqft: c.sqft,
      yearBuilt: c.yearBuilt,
      lotSqft: c.lotSqft,
      listPrice: c.listPrice,
      arvEstimate: c.arvEstimate,
      externalIds: c.externalIds,
      sources: c.sources,
    }));

    const ambiguous = detectAmbiguousCandidates(entities).filter(
      (c) => c.requiresHumanReview
    );
    // 3 same-street identical-spec pairs (Ash Ave, Ash Ln, Cedar Blvd)
    expect(ambiguous).toHaveLength(3);

    const reusedIds = detectReusedExternalIds(entities);
    expect(reusedIds).toHaveLength(20);

    const summary = computeBatchQualitySummary({
      rows: parsed.rows,
      canonicals,
      exactDuplicatesFound,
      ambiguousCandidateCount: ambiguous.length,
      distinctUnitsProtectedCount: 0,
      reusedExternalIdCount: reusedIds.length,
    });

    expect(summary.afterQualityScore).toBeGreaterThan(summary.beforeQualityScore);
    expect(summary.completenessAfterPct).toBeGreaterThan(
      summary.completenessBeforePct
    );
    expect(summary.deduplicationReductionPct).toBeCloseTo(35.8, 1);
    expect(summary.sourceScorecard).toHaveLength(5);
    expect(summary.siblingRecoveries).toBeGreaterThanOrEqual(35);
  });

  it("handles adversarial synthetic dataset edge cases cleanly", () => {
    const csvPath = path.join(
      process.cwd(),
      "data",
      "adversarial-properties.csv"
    );
    const csvText = fs.readFileSync(csvPath, "utf8");
    const parsed = parseAndCleanCsv(csvText);

    expect(parsed.rows).toHaveLength(10);
    expect(parsed.malformedCount).toBe(1); // ADV10 missing address

    const clusters = new Map<string, typeof parsed.rows>();
    for (const row of parsed.rows) {
      if (row.rowStatus === "malformed" || !row.canonicalKey) continue;
      const list = clusters.get(row.canonicalKey) ?? [];
      list.push(row);
      clusters.set(row.canonicalKey, list);
    }

    // ADV01+ADV02 merge (Unit 2A), ADV06+ADV07 merge (N Main St), ADV03 stays separate (Unit 2B)
    expect(clusters.size).toBe(7);

    const canonicals = Array.from(clusters.entries()).map(([k, r]) =>
      reconcilePropertyCluster(k, r)
    );
    const candidates = detectAmbiguousCandidates(
      canonicals.map((c) => ({
        canonicalKey: c.canonicalKey,
        address: c.address,
        streetNumber: c.streetNumber,
        streetName: c.streetName,
        unit: c.unit,
        city: c.city,
        state: c.state,
        zip: c.zip,
        propertyType: c.propertyType,
        beds: c.beds,
        baths: c.baths,
        sqft: c.sqft,
        yearBuilt: c.yearBuilt,
        lotSqft: c.lotSqft,
        listPrice: c.listPrice,
        arvEstimate: c.arvEstimate,
        externalIds: c.externalIds,
        sources: c.sources,
      }))
    );

    expect(
      candidates.some((c) => c.matchTier === "distinct_units_blocked")
    ).toBe(true);
    expect(candidates.some((c) => c.matchTier === "ambiguous_fuzzy")).toBe(true);
  });

  it("rejects CSV missing required headers with CsvValidationError", () => {
    expect(() => parseAndCleanCsv("foo,bar\n1,2")).toThrow(CsvValidationError);
  });
});

describe("Safe CSV export and formula injection protection", () => {
  it("neutralizes dangerous leading spreadsheet formula characters", () => {
    expect(sanitizeCsvCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeCsvCell("+SUM(A1:A5)")).toBe("'+SUM(A1:A5)");
    expect(sanitizeCsvCell("-2+3")).toBe("'-2+3");
    expect(sanitizeCsvCell("@SUM(1,1)")).toBe("\"'@SUM(1,1)\"");
    expect(sanitizeCsvCell("  =HYPERLINK(\"http://evil\")")).toBe(
      "\"'  =HYPERLINK(\"\"http://evil\"\")\""
    );
    expect(sanitizeCsvCell("1525 Hickory Ln")).toBe("1525 Hickory Ln");
  });

  it("excludes quarantined and needs_review records in default mode and reports exact exclusion count", () => {
    const base: CanonicalProperty = {
      id: "1",
      workspaceId: "ws",
      canonicalKey: "k1",
      displayCode: "PROP-0001",
      externalIds: ["P001"],
      address: "1525 Hickory Ln",
      streetNumber: "1525",
      streetName: "Hickory Ln",
      unit: null,
      city: "Fort Worth",
      state: "TX",
      zip: "76114",
      zipPlus4: null,
      propertyType: "Single Family",
      beds: 3,
      baths: 2,
      sqft: 1976,
      yearBuilt: 1986,
      lotSqft: 5535,
      listPrice: 156000,
      arvEstimate: 254000,
      repairEstimate: 25000,
      rentEstimateMonthly: 2660,
      daysListed: 28,
      status: "Active",
      listedDate: "2026-08-13",
      primarySource: "Partner Feed",
      sources: ["Partner Feed"],
      sourceCount: 1,
      validationStatus: "verified",
      humanLockedFields: {},
      unresolvedIssues: [],
      unresolvedIssueCount: 0,
      qualityScore: 100,
      createdAt: "2026-12-22T00:00:00Z",
      updatedAt: "2026-12-22T00:00:00Z",
    };

    const props: CanonicalProperty[] = [
      base,
      {
        ...base,
        id: "2",
        displayCode: "PROP-0002",
        address: "=CMD|'/C calc'!A0 888 Pine Rd",
        validationStatus: "quarantined",
      },
      {
        ...base,
        id: "3",
        displayCode: "PROP-0003",
        validationStatus: "needs_review",
      },
    ];

    const cleanOnly = buildCanonicalCsvExport(props, "exclude_quarantined");
    expect(cleanOnly.includedCount).toBe(1);
    expect(cleanOnly.excludedCount).toBe(2);
    expect(cleanOnly.excludedByStatus).toEqual({
      quarantined: 1,
      needs_review: 1,
    });

    const allExport = buildCanonicalCsvExport(props, "all_with_status");
    expect(allExport.includedCount).toBe(3);
    expect(allExport.csv).toContain("'=CMD|'/C calc'!A0 888 Pine Rd");
  });
});
