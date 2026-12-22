import { describe, expect, it } from "vitest";
import { normalizeAddress } from "@/lib/normalization/address";
import {
  inferBatchDateConventions,
  normalizeCity,
  normalizeDate,
  normalizeSource,
  normalizeState,
  normalizeZip,
  parseCurrency,
  parseSqft,
} from "@/lib/normalization/fields";
import { cleanAndValidateRow } from "@/lib/validation/validator";

describe("Deterministic address normalization", () => {
  it("standardizes casing, directionals, and USPS suffixes to match clean reference style", () => {
    const res = normalizeAddress("400 NORTH MAIN STREET", "Atlanta", "GA");
    expect(res.display).toBe("400 N Main St");
    expect(res.streetNumber).toBe("400");
    expect(res.streetName).toBe("N Main St");
    expect(res.unit).toBeNull();
    expect(res.canonicalKey).toBe("400|n main st||atlanta|ga");
  });

  it("normalizes equivalent unit markers to the same canonical key while separating distinct units", () => {
    const a1 = normalizeAddress("100 Oak St Apt 2A", "Dallas", "TX");
    const a2 = normalizeAddress("100 Oak Street #2a", "Dallas", "TX");
    const b1 = normalizeAddress("100 Oak St Apt 2B", "Dallas", "TX");

    expect(a1.display).toBe("100 Oak St Unit 2A");
    expect(a2.display).toBe("100 Oak St Unit 2A");
    expect(a1.canonicalKey).toBe(a2.canonicalKey);
    expect(a1.canonicalKey).not.toBe(b1.canonicalKey);
    expect(b1.unit).toBe("2B");
  });
});

describe("Field normalization and validation safeguards", () => {
  it("normalizes city aliases, casing, and whitespace", () => {
    expect(normalizeCity("Kansas Cty").value).toBe("Kansas City");
    expect(normalizeCity("Ft Worth").value).toBe("Fort Worth");
    expect(normalizeCity("Houston ").value).toBe("Houston");
    expect(normalizeCity("ATLANTA").value).toBe("Atlanta");
  });

  it("normalizes state names and rejects unknown state codes", () => {
    expect(normalizeState("texas")).toEqual({
      value: "TX",
      valid: true,
      changed: true,
    });
    expect(normalizeState("ZZ").valid).toBe(false);
  });

  it("extracts ZIP+4 and refuses to left-pad truncated 4-digit ZIP codes", () => {
    const plus4 = normalizeZip("75236-9363");
    expect(plus4.zip).toBe("75236");
    expect(plus4.zipPlus4).toBe("75236-9363");
    expect(plus4.status).toBe("normalized_zip_plus4");

    const truncated = normalizeZip("6414");
    expect(truncated.zip).toBeNull();
    expect(truncated.status).toBe("invalid_truncated_4digit");

    const missing = normalizeZip("");
    expect(missing.zip).toBeNull();
    expect(missing.status).toBe("missing");
  });

  it("parses formatted currency and sqft without converting missing values to zero", () => {
    expect(parseCurrency("$144,000.0")).toEqual({
      value: 144000,
      formatted: true,
      invalid: false,
    });
    expect(parseCurrency("")).toEqual({
      value: null,
      formatted: false,
      invalid: false,
    });
    expect(parseCurrency("not-a-price").invalid).toBe(true);

    expect(parseSqft("2,630 sqft")).toEqual({
      value: 2630,
      formatted: true,
      invalid: false,
    });
    expect(parseSqft("").value).toBeNull();
  });

  it("infers batch date separator conventions and flags genuinely ambiguous isolated dates", () => {
    const batchConv = inferBatchDateConventions([
      "17-11-2026",
      "02-04-2026",
      "5/25/2026",
      "10/7/2026",
    ]);
    expect(batchConv).toEqual({ dashOrder: "DMY", slashOrder: "MDY" });
    expect(normalizeDate("02-04-2026", batchConv).value).toBe("2026-04-02");
    expect(normalizeDate("10/7/2026", batchConv).value).toBe("2026-10-07");

    const ambiguousConv = inferBatchDateConventions(["03-04-2026"]);
    expect(ambiguousConv.dashOrder).toBe("AMBIGUOUS");
    expect(normalizeDate("03-04-2026", ambiguousConv).status).toBe("ambiguous");
  });

  it("standardizes all five source labels", () => {
    expect(normalizeSource("county_records").value).toBe("County Records");
    expect(normalizeSource("LEGACY").value).toBe("Legacy System");
    expect(normalizeSource("agent spreadsheet").value).toBe("Agent Spreadsheet");
    expect(normalizeSource("manual entry").value).toBe("Manual Entry");
    expect(normalizeSource("Partner Feed").value).toBe("Partner Feed");
  });

  it("flags extreme price and sqft outliers while keeping missing beds/baths null", () => {
    const row = cleanAndValidateRow(
      2,
      {
        record_id: "R0099",
        id: "P099",
        address: "123 MAIN STREET",
        city: "dallas",
        state: "TX",
        zip: "7523",
        property_type: "Single Family",
        beds: "",
        baths: "",
        sqft: "120",
        year_built: "1985",
        lot_sqft: "5500",
        list_price: "12",
        arv_estimate: "250000",
        repair_estimate: "25000",
        rent_estimate_monthly: "2000",
        days_listed: "10",
        status: "Active",
        source: "manual entry",
        listed_date: "2026/05/12",
      },
      { dashOrder: "DMY", slashOrder: "MDY" }
    );

    expect(row.rowStatus).toBe("flagged");
    expect(row.normalized.beds).toBeNull();
    expect(row.normalized.baths).toBeNull();
    expect(row.normalized.zip).toBeNull();
    const codes = row.issues.map((i) => i.code);
    expect(codes).toContain("invalid_zip_truncated");
    expect(codes).toContain("outlier_list_price");
    expect(codes).toContain("outlier_sqft");
    expect(codes).toContain("missing_beds");
    expect(codes).toContain("missing_baths");
  });
});
