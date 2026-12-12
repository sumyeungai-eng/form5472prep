import { describe, expect, it } from "vitest";
import {
  NO_ACTIVITY_CODE,
  describePbaCode,
  isValidPbaCode,
  pbaCodesFor,
  pbaYearFor,
  searchPbaCodes,
} from ".";

const years = [2023, 2024, 2025] as const;
const goodCodes = ["541600", "541512", "523900", "999000"] as const;
const badCodes = ["541611", "541510", "000000", "999999"] as const;

describe("IRS Form 1120 PBA code data", () => {
  it("contains several hundred distinct 6-digit codes for every extracted year", () => {
    for (const year of years) {
      const codes = pbaCodesFor(year);
      const distinct = new Set(codes.map((item) => item.code));

      expect(codes.length).toBeGreaterThan(300);
      expect(distinct.size).toBe(codes.length);
      expect(codes.every((item) => /^\d{6}$/.test(item.code))).toBe(true);
    }
  });

  it("contains the required good codes and excludes known off-list codes every year", () => {
    for (const year of years) {
      for (const code of goodCodes) {
        expect(isValidPbaCode(code, year), `${code} should be valid for ${year}`).toBe(true);
      }
      for (const code of badCodes) {
        expect(isValidPbaCode(code, year), `${code} should be invalid for ${year}`).toBe(false);
      }
    }
  });
});

describe("PBA code helpers", () => {
  it("chooses the nearest available IRS list by tax year", () => {
    expect(pbaYearFor(2019)).toBe(2023);
    expect(pbaYearFor(2023)).toBe(2023);
    expect(pbaYearFor(2024)).toBe(2024);
    expect(pbaYearFor(2025)).toBe(2025);
    expect(pbaYearFor(2027)).toBe(2025);
  });

  it("describes valid codes and returns null for off-list codes", () => {
    expect(describePbaCode("541600", 2025)).toContain("Consulting");
    expect(describePbaCode("541611", 2025)).toBeNull();
  });

  it("searches by code prefix and description word prefixes", () => {
    expect(searchPbaCodes("5415", 2025).map((item) => item.code)).toContain("541512");

    const consultingResults = searchPbaCodes("consult", 2025);
    expect(consultingResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "541600",
          description: expect.stringContaining("Consulting"),
        }),
      ]),
    );
  });

  it("exports the Form 1120 unclassified establishments code", () => {
    expect(NO_ACTIVITY_CODE).toBe("999000");
    expect(describePbaCode(NO_ACTIVITY_CODE, 2025)).toBe("Unclassified Establishments (unable to classify)");
  });
});
