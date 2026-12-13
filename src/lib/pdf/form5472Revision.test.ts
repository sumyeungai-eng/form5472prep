import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { F1, finalisedAt } from "./__fixtures__/filings";
import legacyBaseline from "./__fixtures__/ty2025-f1-baseline.json";
import { form5472FieldMap, selectForm5472Template } from "./fieldMaps";
import { check, flatten, setText } from "./fillForm";
import { generatePackage } from "./generatePackage";
import { filingToPackageInput } from "./packageInput";
import { runPreflight } from "./preflight";
import { readPrintedFields, validatePackage } from "./validatePackage";

const filing2026 = {
  ...F1,
  taxYears: [2026],
  llcDateIncorporated: new Date("2026-01-03T00:00:00Z"),
  // The existing Form 1120 short-year exception uses the prior-year blank
  // until a TY2026 Form 1120 template and map are available.
  isFinalReturn: true,
  dissolvedAt: new Date("2026-11-30T00:00:00Z"),
  priorForm5472Filed: "no",
  extensionFiled: "no",
  extensionTransmittedAt: null,
  ownerItin: "912-70-1234",
  yearData: [{
    ...F1.yearData[0],
    taxYear: 2026,
    reportableTransactions: (F1.yearData[0].reportableTransactions ?? []).map((row) => ({
      ...row,
      date: row.date.replace("2025-", "2026-"),
    })),
    nonCashTransfers: [{
      date: "2026-03-01",
      direction: "in" as const,
      description: "Equipment contributed by owner",
      fairMarketValueCents: 50_000,
      valuationMethod: "Supplier invoice",
      alsoInPartV: false,
    }],
  }],
};
const finalised2026 = new Date("2027-02-01T12:00:00Z");
const field = (name: string) => `topmostSubform[0].${name}`;
const addressField = (index: number) => field(`Page1[0].Line1a[0].f1_${index}[0]`);
const partVIIBox = (row: number, column: number) => field(`Page3[0].c3_${row}[${column}]`);
const debtAmounts = ["Page3[0].f3_5[0]", "Page3[0].f3_6[0]"].map(field);

describe("Form 5472 template revisions", () => {
  it.each([
    [2024, "f5472.pdf"],
    [2025, "f5472.pdf"],
    [2026, "f5472-rev-2026-12.pdf"],
    [2027, "f5472-rev-2026-12.pdf"],
  ])("selects %i by tax year", (year, fileName) => {
    expect(selectForm5472Template(year).fileName).toBe(fileName);
  });

  it("preserves the TY2025 Form 1120 and Form 5472 field writes byte for byte", async () => {
    const { bytes, record } = await generatePackage(filingToPackageInput(F1), finalisedAt);
    expect(record.taxYears.map((year) => year.taxYear)).toEqual([2025]);
    const { form1120, form5472 } = record.taxYears[0];
    const { failures } = await runPreflight(record, bytes);
    expect(JSON.stringify({ form1120: form1120.fields, form5472: form5472.fields, failures }))
      .toBe(JSON.stringify(legacyBaseline));
  }, 20_000);

  it.each([
    ["U.S.", false, ["123 Market Street Suite 400", "", "Miami", "FL", "United States", "33101"]],
    ["foreign", true, ["10 Example Avenue, Suite 302", "", "Ottawa", "Ontario", "Canada", "K1A 0B1"]],
  ] as const)("prints every TY2026 write with a %s address and passes preflight", async (_country, agentOnly, address) => {
    // Exercise the registered-agent intake option with a structured owner address.
    const { bytes, record } = await generatePackage(filingToPackageInput({
      ...filing2026,
      llcAddressIsRegisteredAgentOnly: agentOnly,
      ...(agentOnly ? {
        ownerAddressStreet: address[0],
        ownerAddressCity: address[2],
        ownerAddressState: address[3],
        ownerAddressCountry: address[4],
        ownerAddressPostal: address[5],
      } : {}),
    }), finalised2026);
    const ownerNameAddress = agentOnly
      ? "Example Owner, 10 Example Avenue, Suite 302, Ottawa, Ontario, K1A 0B1, Canada"
      : "Example Owner, 88 Queen Road Central, Suite 1200, Central, 999077, Hong Kong";
    const expected: Record<string, string | true> = {
      [field("Page1[0].Pg1Header[0].f1_1[0]")]: "01/03",
      [field("Page1[0].Pg1Header[0].f1_2[0]")]: "2026",
      [field("Page1[0].Pg1Header[0].f1_3[0]")]: "11/30",
      [field("Page1[0].Pg1Header[0].f1_4[0]")]: "2026",
      [addressField(5)]: "Example Holdings LLC",
      [addressField(6)]: address[0],
      [addressField(8)]: address[2],
      [addressField(9)]: address[3],
      [addressField(10)]: address[4],
      [addressField(11)]: address[5],
      [field("Page1[0].f1_12[0]")]: "12-3456789",
      [field("Page1[0].f1_13[0]")]: "1000",
      [field("Page1[0].f1_14[0]")]: "Investment holding",
      [field("Page1[0].f1_15[0]")]: "523900",
      [field("Page1[0].Line1f_ReadOrder[0].f1_16[0]")]: "13000",
      [field("Page1[0].f1_17[0]")]: "1",
      [field("Page1[0].f1_18[0]")]: "13000",
      [field("Page1[0].f1_19[0]")]: "0",
      [field("Page1[0].f1_20[0]")]: "United States",
      [field("Page1[0].f1_21[0]")]: "01/03/2026",
      [field("Page1[0].f1_22[0]")]: "United States",
      [field("Page1[0].f1_23[0]")]: "United States",
      [field("Page1[0].c1_3[0]")]: true,
      [field("Page1[0].c1_4[0]")]: true,
      [field("Page1[0].Line1j_ReadOrder[0].c1_2[0]")]: true,
      [field("Page1[0].f1_24[0]")]: ownerNameAddress,
      [field("Page1[0].f1_25[0]")]: "912-70-1234",
      [field("Page1[0].f1_26[0]")]: "EXAMPLEOWNER1",
      [field("Page1[0].f1_27[0]")]: "HK1234567",
      [field("Page1[0].f1_28[0]")]: "Hong Kong",
      [field("Page1[0].f1_29[0]")]: "Hong Kong",
      [field("Page1[0].f1_30[0]")]: "Hong Kong",
      [field("Page2[0].c2_1[0]")]: true,
      [field("Page2[0].c2_4[0]")]: true,
      [field("Page2[0].f2_1[0]")]: ownerNameAddress,
      [field("Page2[0].f2_2[0]")]: "912-70-1234",
      [field("Page2[0].f2_3[0]")]: "EXAMPLEOWNER1",
      [field("Page2[0].f2_4[0]")]: "HK1234567",
      [field("Page2[0].f2_5[0]")]: "Investment holding",
      [field("Page2[0].f2_6[0]")]: "523900",
      [field("Page2[0].f2_7[0]")]: "Hong Kong",
      [field("Page2[0].f2_8[0]")]: "Hong Kong",
      [field("Page2[0].f2_24[0]")]: "0",
      [field("Page2[0].f2_40[0]")]: "0",
      [field("Page2[0].PartV[0].c2_6[0]")]: true,
      [field("Page2[0].PartVI[0].c2_7[0]")]: true,
    };
    const partVII = [
      [1, "37", true],
      [2, "38a", false],
      [3, "38b", false],
      [4, "38c", false],
      [5, "39", true],
      [6, "40a", true],
      [7, "41a", true],
      [8, "42a", true],
      [9, "42b", true],
      [10, "43a", false],
    ] as const;
    for (const [row, , no] of partVII) {
      if (no) expected[partVIIBox(row, 1)] = true;
    }

    const writes = record.taxYears[0].form5472.fields;
    expect(writes.map((write) => write.form)).toEqual(Array(writes.length).fill("5472-2026"));
    expect(writes).toHaveLength(Object.keys(expected).length);
    expect(Object.fromEntries(writes.map((write) => [write.field, write.value]))).toEqual(expected);
    const printed = await readPrintedFields(bytes, record, 2026, {
      form5472: [
        ...Object.keys(expected), addressField(7), ...debtAmounts,
        ...partVII.flatMap(([row]) => [partVIIBox(row, 0), partVIIBox(row, 1)]),
      ],
    });
    for (const [name, value] of Object.entries(expected)) {
      expect(printed[name], name).toEqual(value === true ? { text: "", checked: true } : { text: value, checked: false });
    }
    for (const [row, line, no] of partVII) {
      expect(printed[partVIIBox(row, 0)]?.checked, `line ${line} Yes`).toBe(false);
      expect(printed[partVIIBox(row, 1)]?.checked, `line ${line} No`).toBe(no);
    }
    for (const name of [addressField(7), ...debtAmounts]) {
      expect(printed[name], name).toEqual({ text: "", checked: false });
    }
    expect((await validatePackage(bytes, record)).failures).toEqual([]);
    expect((await runPreflight(record, bytes)).failures).toEqual([]);
  }, 20_000);

  it("fits the full LLC name, city, and United Kingdom on Rev. 2026", async () => {
    const llcName = "International Maritime Renewable Energy Infrastructure and Commercial Development Holdings Group LLC";
    const llcCity = "Newcastle upon Tyne Metropolitan Borough";
    const { bytes, record } = await generatePackage(filingToPackageInput({
      ...filing2026, llcName, llcCity, llcState: "Tyne and Wear", llcCountry: "United Kingdom", llcZip: "NE1 1AA",
    }), finalised2026);
    const printed = await readPrintedFields(bytes, record, 2026, {
      form5472: [addressField(5), addressField(8), addressField(10)],
    });
    expect(printed[addressField(5)]?.text).toBe(llcName);
    expect(printed[addressField(8)]?.text).toBe(llcCity);
    expect(printed[addressField(10)]?.text).toBe("United Kingdom");
    expect((await validatePackage(bytes, record)).failures).toEqual([]);
  }, 20_000);

  it.each(["USA", "US", "", "  "])("prints %j as United States on Rev. 2026", async (llcCountry) => {
    const { bytes, record } = await generatePackage(filingToPackageInput({ ...filing2026, llcCountry }), finalised2026);
    const printed = await readPrintedFields(bytes, record, 2026, { form5472: [addressField(10)] });
    expect(printed[addressField(10)]?.text).toBe("United States");
  }, 20_000);

  it.each([["UK", "United Kingdom"], ["GB", "United Kingdom"], ["ca", "Canada"], ["HK", "Hong Kong"], ["Canada", "Canada"]])(
    "prints a foreign country %j in full on Rev. 2026", async (code, full) => {
      const { bytes, record } = await generatePackage(filingToPackageInput({
        ...filing2026, llcAddressIsRegisteredAgentOnly: true,
        ownerAddressStreet: "10 Example Avenue", ownerAddressCity: "Ottawa", ownerAddressState: "Ontario",
        ownerAddressCountry: code, ownerAddressPostal: "K1A 0B1",
      }), finalised2026);
      const printed = await readPrintedFields(bytes, record, 2026, { form5472: [addressField(10)] });
      expect(printed[addressField(10)]?.text).toBe(full);
    }, 20_000);

  it("rejects the Rev. 2026 template filled with the legacy map, even with a correct record", async () => {
    const { bytes, record } = await generatePackage(filingToPackageInput(filing2026), finalised2026);
    const wrongForm = await PDFDocument.load(await readFile("public/forms/f5472-rev-2026-12.pdf"));
    const form = wrongForm.getForm();
    for (const { field: name, value } of legacyBaseline.form5472) {
      if (!form.getFieldMaybe(name)) continue;
      if (value === true) check(form, name);
      else if (typeof value === "string") {
        setText(form, name, value === "2025" ? "2026" : value, undefined, { singleLine: true });
      }
    }
    flatten(form);
    const pkg = await PDFDocument.load(bytes);
    const { startPage } = record.pageOrder.find((page) => page.label === "Form 5472")!;
    const replacement = await pkg.copyPages(wrongForm, wrongForm.getPageIndices());
    replacement.forEach((page, index) => {
      const position = startPage - 1 + index;
      pkg.removePage(position);
      pkg.insertPage(position, page);
    });
    const { failures } = await validatePackage(await pkg.save(), record);
    expect(failures).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "A40", message: expect.stringContaining("Form 5472 line 1b") }),
      expect.objectContaining({ id: "A43", message: expect.stringContaining("line 38c must be blank") }),
      expect.objectContaining({ id: "A43", message: expect.stringContaining("line 42b must print only No") }),
    ]));
  }, 20_000);

  it("uses both revisions in a mixed-year package and flags horizontal overflow only on Rev. 2026", async () => {
    const { bytes, record } = await generatePackage(filingToPackageInput({
      ...filing2026,
      llcDateIncorporated: F1.llcDateIncorporated,
      priorForm5472Filed: F1.priorForm5472Filed,
      extensionFiled: F1.extensionFiled,
      extensionTransmittedAt: F1.extensionTransmittedAt,
      taxYears: [2025, 2026],
      yearData: [
        { ...F1.yearData[0], rcsAdminNarrative: "I did not know about the filing requirement." },
        ...filing2026.yearData,
      ],
    }), finalised2026);
    const legacyEin = form5472FieldMap["1b_ein"];
    const currentEin = field("Page1[0].f1_12[0]");
    const legacy = await readPrintedFields(bytes, record, 2025, { form5472: [legacyEin] });
    const current = await readPrintedFields(bytes, record, 2026, { form5472: [currentEin] });
    expect(legacy[legacyEin]?.text).toBe(F1.llcEin);
    expect(current[currentEin]?.text).toBe(F1.llcEin);
    expect((await validatePackage(bytes, record)).failures).toEqual([]);

    const pkg = await PDFDocument.load(bytes);
    const form = pkg.getForm();
    const formStarts = record.pageOrder.filter((page) => page.label === "Form 5472");
    for (const { taxYear, startPage } of formStarts) {
      const overflow = form.createTextField(`overflow-${taxYear}`);
      // 64.03pt of text fits the outer box but exceeds the 63pt printable clip.
      overflow.addToPage(pkg.getPage(startPage - 1), { x: 36, y: 30, width: 66, height: 12, borderWidth: 1 });
      overflow.setText("United Kingdom");
      overflow.setFontSize(9);
    }
    form.flatten();
    const rev2026Page = formStarts.find((page) => page.taxYear === 2026)!.startPage;
    const { failures } = await validatePackage(await pkg.save(), record);
    expect(failures).toEqual([{
      id: "A39",
      message: expect.stringMatching(new RegExp(`^Page ${rev2026Page}:.*United Kingdom.*63\\.00pt printable width`)),
    }]);
  }, 20_000);
});
