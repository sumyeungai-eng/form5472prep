import fs from "node:fs/promises";
import { PDFCheckBox, PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { defaultSs4Options, type Ss4Options, type Ss4Source } from "./ss4Options";
import { generateSs4Pdf, ss4FieldValues } from "./ss4";
import { entityOtherFontSize, fitsCell, formTextWidth, SS4_CELL_WIDTHS, ss4FitWarnings, type Ss4TextFieldKey } from "./ss4Fit";

const source: Ss4Source = {
  fullName: "Alex Rivera",
  phone: "+1 307 555 0100",
  llcName: "Blue Harbor Trading LLC",
  llcState: "Wyoming",
  llcFormedDate: "2026-03-14",
  businessMailingAddress: "30 N Gould St, Ste R\nSheridan, WY 82801",
  businessType: "Online retail",
  businessPurpose: "Sell household goods online",
  principalProducts: "Online retail of household goods",
  ownerName: "Maria Alvarez",
  ownerResidence: "Spain",
  ownerCitizenship: "Spain",
};

const baseOptions = {
  ...defaultSs4Options(source),
  responsiblePartyTin: "000-00-0000",
};

describe("ss4FieldValues", () => {
  it("maps known text fields to exact AcroForm field names", () => {
    const values = ss4FieldValues({ llcName: source.llcName, options: baseOptions });
    expect(values.text["topmostSubform[0].Page1[0].f1_11[0]"]).toBe("Maria Alvarez");
    expect(values.text["topmostSubform[0].Page1[0].f1_38[0]"]).toBe("Online retail of household goods");
    expect(values.text["topmostSubform[0].Page1[0].Line4ReadOrder[0].f1_5[0]"]).toBe("30 N Gould St, Ste R");
    expect(values.text["topmostSubform[0].Page1[0].Line4ReadOrder[0].f1_6[0]"]).toBe("Sheridan, WY 82801");
  });

  it("routes started-new-business specify text to the continuation field when needed", () => {
    const longValues = ss4FieldValues({
      llcName: source.llcName,
      options: { ...baseOptions, reason: "started_new_business", reasonSpecify: "x".repeat(50) },
    });
    expect(longValues.text["topmostSubform[0].Page1[0].f1_24[0]"]).toBe("");
    expect(longValues.text["topmostSubform[0].Page1[0].f1_25[0]"]).toBe("x".repeat(50));

    const shortValues = ss4FieldValues({
      llcName: source.llcName,
      options: { ...baseOptions, reason: "started_new_business", reasonSpecify: "RetailCo" },
    });
    expect(shortValues.text["topmostSubform[0].Page1[0].f1_24[0]"]).toBe("RetailCo");
    expect(shortValues.text["topmostSubform[0].Page1[0].f1_25[0]"]).toBe("");
  });

  it("checks at most one box in each exclusive group", () => {
    const scenarios = [
      baseOptions,
      { ...baseOptions, isLlc: false },
      { ...baseOptions, organizedInUs: false },
      { ...baseOptions, entityType: "partnership" as const },
      { ...baseOptions, entityType: "corporation" as const, entityOtherText: "1120" },
      { ...baseOptions, reason: "banking_purpose" as const },
      { ...baseOptions, reason: "hired_employees" as const },
      { ...baseOptions, reason: "compliance_withholding" as const },
      { ...baseOptions, reason: "other" as const, reasonSpecify: "Compliance review" },
      { ...baseOptions, activity: "retail" as const },
      { ...baseOptions, activity: "finance_insurance" as const },
      { ...baseOptions, priorEin: true, priorEinNumber: "12-3456789" },
    ];
    for (const options of scenarios) {
      const checked = ss4FieldValues({ llcName: source.llcName, options }).check;
      expect(countMatches(checked, /^topmostSubform\[0\]\.Page1\[0\]\.c1_2\[/)).toBeLessThanOrEqual(1);
      expect(countMatches(checked, /^topmostSubform\[0\]\.Page1\[0\]\.c1_3\[/)).toBeLessThanOrEqual(1);
      expect(countMatches(checked, /^topmostSubform\[0\]\.Page1\[0\]\.c1_4\[/)).toBeLessThanOrEqual(1);
      expect(countMatches(checked, /^topmostSubform\[0\]\.Page1\[0\]\.c1_5\[/)).toBeLessThanOrEqual(1);
      expect(countMatches(checked, /^topmostSubform\[0\]\.Page1\[0\]\.c1_7\[/)).toBeLessThanOrEqual(1);
      expect(countMatches(checked, /^topmostSubform\[0\]\.Page1\[0\]\.c1_8\[/)).toBeLessThanOrEqual(1);
    }
  });
});

describe("generateSs4Pdf", () => {
  it("returns a readable 2-page PDF", async () => {
    const bytes = await generateSs4Pdf({ llcName: source.llcName, options: baseOptions });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
  });

  it("does not throw on text the form font cannot encode", async () => {
    const options = {
      ...defaultSs4Options({ ...source, ownerName: "Nguyễn Văn A" }),
      responsiblePartyTin: "000-00-0000",
    };
    const bytes = await generateSs4Pdf({ llcName: "Łódź Trading 李明 LLC", options });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
  });
});

describe("line 15", () => {
  const line15 = (options: Partial<Ss4Options>) =>
    ss4FieldValues({ llcName: "", options: { ...baseOptions, ...options } }).text["topmostSubform[0].Page1[0].f1_36[0]"];

  it("prints N/A only when no employees are planned and no date is entered", () => {
    expect(line15({})).toBe("N/A");
    expect(line15({ firstWagesDate: "02/01/2027" })).toBe("02/01/2027");
    expect(line15({ employeesOther: "3" })).toBe("");
    // A withholding agent must enter a date, so N/A would be wrong.
    expect(line15({ reason: "compliance_withholding" })).toBe("");
  });
});

describe("ss4FitWarnings", () => {
  it("measures text with pdf-lib's Helvetica glyph widths", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    for (let code = 32; code < 127; code++) {
      const char = String.fromCharCode(code);
      // Bracketed because form text is trimmed.
      expect(formTextWidth(`|${char}|`), char).toBeCloseTo(font.widthOfTextAtSize(char, 9) + 2 * font.widthOfTextAtSize("|", 9), 3);
    }
  });

  it("warns when a long ALL-CAPS name would clip on line 7c", () => {
    const name = "MARIA FERNANDA DE LOS ANGELES GONZALEZ-MARTINEZ";
    const warnings = (responsibleParty: string) =>
      ss4FitWarnings({ llcName: "", options: { ...baseOptions, responsibleParty } }).filter((w) => w.startsWith("Line 7c"));
    expect(warnings(name)).toHaveLength(1);
    expect(warnings("Maria Fernanda de los Angeles Gonzalez-Martinez")).toEqual([]);
  });

  it("fits the exact IRS wording on line 9a and line 10 Other", () => {
    const options = { ...baseOptions, reason: "other" as const, reasonSpecify: "Foreign-owned U.S. disregarded entity filing Form 5472" };
    expect(ss4FitWarnings({ llcName: "", options })).toEqual([]);
    const size = entityOtherFontSize(options.entityOtherText);
    expect(size).toBeGreaterThanOrEqual(7.5);
    expect(fitsCell(options.entityOtherText, SS4_CELL_WIDTHS.entityOtherText, size)).toBe(true);
    expect(entityOtherFontSize("Trust")).toBe(9);
  });

  it("warns when a long LLC name may not fit line 1", () => {
    expect(ss4FitWarnings({ llcName: "x".repeat(120), options: baseOptions })).toContain(
      "Line 1 may be cut off on the form (about 116 characters fit). Shorten it.",
    );
  });
});

// The IRS renumbered most fields in the December 2026 revision, so names alone prove nothing. These
// tests tie every mapped field to the printed label next to it.
describe("template positions (Rev. December 2026)", { timeout: 60_000 }, () => {
  type Rect = { x: number; y: number; width: number; height: number };
  type Item = { text: string; x: number; y: number; end: number };
  const P = "topmostSubform[0].Page1[0].";

  async function template() {
    const bytes = await fs.readFile("public/forms/fss4.pdf");
    const form = (await PDFDocument.load(bytes)).getForm();
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
    const content = await (await doc.getPage(1)).getTextContent();
    const items: Item[] = content.items.flatMap((item) =>
      "str" in item && item.str.trim().length > 1
        ? [{ text: item.str.trim(), x: item.transform[4], y: item.transform[5], end: item.transform[4] + item.width }]
        : [],
    );
    const rect = (name: string): Rect => form.getField(name).acroField.getWidgets()[0].getRectangle();
    // Line number printed at the left margin at or above the field.
    const line = (r: Rect) =>
      items.filter((i) => Math.abs(i.x - 36) < 1 && /^\d+[a-d]?$/.test(i.text) && i.y > r.y - 4).sort((a, b) => a.y - b.y)[0]?.text;
    const above = (r: Rect) =>
      items.filter((i) => i.y - r.y > 8 && i.y - r.y < 24 && i.x >= r.x && i.x < r.x + r.width && !/^\d+[a-d]?$/.test(i.text))[0]?.text;
    const left = (r: Rect) =>
      items.filter((i) => Math.abs(i.y - r.y) < 5 && i.end <= r.x + 1).sort((a, b) => b.end - a.end)[0]?.text;
    const right = (r: Rect) =>
      items.filter((i) => Math.abs(i.y - r.y) < 2 && i.x > r.x + r.width && i.x < r.x + r.width + 8)[0]?.text;
    return { form, items, rect, line, above, left, right };
  }

  it("pins the revision and the field count", async () => {
    const { form, items } = await template();
    expect(items.map((i) => i.text)).toContain("(Rev. December 2026)");
    expect(form.getFields()).toHaveLength(91);
  });

  it("puts every text value in the cell with the right label, and knows the cell width", async () => {
    const { rect, line, above, left } = await template();
    const X = "Xq9"; // fits the smallest cell, so line 10 uses its first blank
    const cases: [Ss4TextFieldKey, "above" | "left", string, Partial<Ss4Options>, string?][] = [
      ["tradeName", "above", "Trade name of business", { tradeName: X }],
      ["careOf", "above", "Executor, administrator", { careOf: X }],
      ["mailingAddressLine", "above", "Mailing address", { mailingAddressLine: X }],
      ["mailingCityStateZip", "above", "City, state, and ZIP", { mailingCityStateZip: X }],
      ["streetAddressLine", "above", "Street address", { streetAddressLine: X }],
      ["streetCityStateZip", "above", "City, state, and ZIP", { streetCityStateZip: X }],
      ["countyAndState", "above", "County and state", { countyAndState: X }],
      ["responsibleParty", "above", "Name of responsible party", { responsibleParty: X }],
      ["responsiblePartyTin", "above", "SSN, ITIN, or EIN", { responsiblePartyTin: X }],
      ["llcMembers", "left", "LLC members", { llcMembers: X }],
      ["corporationForm", "left", "Corporation (enter form number", { entityType: "corporation", entityOtherText: X }, "9a"],
      ["entityOtherText", "left", "Other (specify)", { entityType: "other", entityOtherText: X }, "9a"],
      ["incorporationState", "above", "State", { incorporationState: X }],
      ["incorporationCountry", "above", "Foreign country", { incorporationCountry: X }],
      ["bankingSpecify", "left", "Banking purpose", { reason: "banking_purpose", reasonSpecify: X }, "10"],
      ["startedSpecify", "left", "Started new business", { reason: "started_new_business", reasonSpecify: X }, "10"],
      ["startedSpecifyContinuation", "above", "Started new business", { reason: "started_new_business", reasonSpecify: X.repeat(8) }, "10"],
      ["reasonOtherSpecify", "left", "Other (specify)", { reason: "other", reasonSpecify: X }, "10"],
      ["businessStartDate", "above", "Date business started", { businessStartDate: X }],
      ["closingMonth", "above", "Closing month", { closingMonth: X }],
      ["employeesAgricultural", "above", "Agricultural", { employeesAgricultural: X }],
      ["employeesHousehold", "above", "Household", { employeesHousehold: X }],
      ["employeesOther", "above", "Other", { employeesOther: X }],
      ["firstWagesDate", "left", "nonresident alien (month, day, year)", { firstWagesDate: X }, "15"],
      ["activityOtherText", "left", "Other (specify)", { activity: "other", activityOtherText: X }, "16"],
      ["principalProducts", "above", "Indicate principal line of merchandise", { principalProducts: X }],
      ["priorEinNumber", "left", "If “Yes,” write previous EIN", { priorEin: true, priorEinNumber: X }, "18"],
      ["designeeName", "above", "Designee’s name", { designeeEnabled: true, designeeName: X }],
      ["designeePhone", "above", "Designee’s telephone", { designeeEnabled: true, designeePhone: X }],
      ["designeeAddress", "above", "Address and ZIP", { designeeEnabled: true, designeeAddress: X }],
      ["designeeFax", "above", "Designee’s fax", { designeeEnabled: true, designeeFax: X }],
      ["applicantNameAndTitle", "left", "Name and title", { applicantNameAndTitle: X }],
      ["applicantPhone", "above", "Applicant’s telephone", { applicantPhone: X }],
      ["applicantFax", "above", "Applicant’s fax", { applicantFax: X }],
    ];
    const line1 = ss4FieldValues({ llcName: X, options: baseOptions });
    const checkCell = (key: Ss4TextFieldKey, text: Record<string, string>, side: "above" | "left", label: string, lineNo?: string) => {
      const names = Object.keys(text).filter((name) => text[name].startsWith(X));
      expect(names, key).toHaveLength(1);
      const r = rect(names[0]);
      expect((side === "above" ? above : left)(r), key).toMatch(new RegExp(`^${label.replace(/[()]/g, "\\$&")}`));
      if (lineNo) expect(line(r), key).toBe(lineNo);
      expect(Math.abs(r.width - SS4_CELL_WIDTHS[key]), `${key} width`).toBeLessThan(0.2);
    };
    checkCell("line1", line1.text, "above", "Legal name of entity");
    for (const [key, side, label, options, lineNo] of cases) {
      checkCell(key, ss4FieldValues({ llcName: "", options: { ...baseOptions, ...options } }).text, side, label, lineNo);
    }
    expect(Object.keys(SS4_CELL_WIDTHS)).toHaveLength(cases.length + 1);
  });

  it("ticks only the box with the right label on the right line", async () => {
    const { rect, line, right } = await template();
    const ticks = (options: Partial<Ss4Options>) =>
      ss4FieldValues({ llcName: "", options: { ...baseOptions, ...options } }).check.map((name) => {
        const r = rect(name);
        return `${line(r)} ${right(r)}`;
      });
    expect(ticks({})).toEqual(["8a Yes", "8c Yes", "9a Other (specify)", "10 Other (specify)", "16 Other (specify)", "18 No"]);
    expect(ticks({ isLlc: false })).toContain("8a No");
    expect(ticks({ organizedInUs: false })).toContain("8c No");
    expect(ticks({ priorEin: true })).toContain("18 Yes");
    expect(ticks({ entityType: "sole_proprietor" })).toContain("9a Sole proprietor (SSN)");
    expect(ticks({ entityType: "partnership" })).toContain("9a Partnership");
    expect(ticks({ entityType: "corporation" })).toContain("9a Corporation (enter form number to be filed)");
    expect(ticks({ reason: "banking_purpose" })).toContain("10 Banking purpose (specify purpose)");
    expect(ticks({ reason: "hired_employees" })).toContain("10 Hired employees (Check the box and see line 13.)");
    expect(ticks({ reason: "compliance_withholding" })).toContain("10 Compliance with IRS withholding regulations");
    expect(ticks({ reason: "started_new_business" })).toContain("10 Started new business (specify type)");
    const activities: [Ss4Options["activity"], string][] = [
      ["health_care", "Health care & social assistance"],
      ["wholesale_agent", "Wholesale—agent/broker"],
      ["construction", "Construction"],
      ["rental_leasing", "Rental & leasing"],
      ["transportation", "Transportation & warehousing"],
      ["accommodation_food", "Accommodation & food service"],
      ["wholesale_other", "Wholesale—other"],
      ["retail", "Retail"],
      ["real_estate", "Real estate"],
      ["manufacturing", "Manufacturing"],
      ["finance_insurance", "Finance & insurance"],
    ];
    for (const [activity, label] of activities) expect(ticks({ activity })).toContain(`16 ${label}`);
    // Line 14 has its box at the end of the paragraph, so pin it by position.
    const form944 = ss4FieldValues({ llcName: "", options: { ...baseOptions, form944: true } }).check.find((name) => name.includes("c1_6"));
    expect(rect(form944!)).toMatchObject({ x: expect.closeTo(563.6, 0), y: expect.closeTo(254, 0) });
  });

  it("never fills the minor lines 7a and 7b", async () => {
    const { form, rect, left, above } = await template();
    const minorBox = `${P}Line7aReadOrder[0].c1_1[0]`;
    const minorTin = `${P}f1_10[0]`;
    expect(left(rect(minorBox))).toBe("and enter minor’s SSN or ITIN");
    expect(above(rect(minorTin))).toBe("Minor’s SSN or ITIN");
    expect((form.getField(minorBox) as PDFCheckBox).isChecked()).toBe(false);
    const values = ss4FieldValues({ llcName: source.llcName, options: { ...baseOptions, designeeEnabled: true, form944: true, priorEin: true } });
    expect(values.check).not.toContain(minorBox);
    expect(values.text).not.toHaveProperty([minorTin]);
  });
});

function countMatches(values: string[], pattern: RegExp): number {
  return values.filter((value) => pattern.test(value)).length;
}
