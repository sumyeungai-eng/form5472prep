import { describe, expect, it } from "vitest";
import { adminNarrative, F10NoExtension, reviewFinalisedAt } from "./__fixtures__/filings";
import { selectForm5472Template } from "./fieldMaps";
import { form1120MapForRevision, generatePackage } from "./generatePackage";
import { runPreflight } from "./preflight";
import { readPrintedFields } from "./validatePackage";

// IRS instructions for Form 5472, line 1j: "Check the box if this is the first
// year the U.S. reporting corporation is filing a Form 5472."
const EARLIER = "An earlier year may not have been filed.";
const FORMATION = "Formation-year prior Form 5472 answer needs reviewer confirmation.";
const UNANSWERED = "Prior-filing question not answered.";

describe("Form 5472 line 1j, read back from the generated PDF", () => {
  it.each([
    // formed, answer, tax years, year ticked, reviewer warning
    [2022, "no", [2024], 2024, EARLIER],
    [2020, "no", [2024, 2022, 2023], 2022, EARLIER],
    [null, "no", [2024], 2024, EARLIER],
    [2022, "no", [2022, 2023], 2022, null],
    [2022, "yes", [2022, 2023], null, FORMATION],
    [2022, "yes", [2024], null, null],
    [2022, null, [2023, 2022], 2022, UNANSWERED],
    [2022, undefined, [2024], null, UNANSWERED],
    [2022, "not_sure", [2022, 2023], null, FORMATION],
    [2022, "not_sure", [2024], null, EARLIER],
  ] as const)("formed %s, answer %s, years %j: ticks %s", async (formed, prior, taxYears, ticked, warning) => {
    const { bytes, record } = await generatePackage({
      ...F10NoExtension,
      llcDateIncorporated: formed === null ? null : new Date(`${formed}-03-10T00:00:00.000Z`),
      priorForm5472Filed: prior,
      taxYears: [...taxYears],
      yearData: taxYears.map((taxYear) => ({
        ...F10NoExtension.yearData[0], taxYear, rcsAdminNarrative: adminNarrative(taxYear),
      })),
    }, reviewFinalisedAt);

    for (const year of record.taxYears) {
      const line1j = selectForm5472Template(year.taxYear).fieldMap["1j_initialYear"];
      const itemE = form1120MapForRevision(Number(year.revisionUsed)).E_initialReturn;
      const printed = await readPrintedFields(bytes, record, year.taxYear, { form5472: [line1j], form1120: [itemE] });
      expect(printed[line1j]?.checked, `${year.taxYear} line 1j`).toBe(year.taxYear === ticked);
      // Item E "Initial return" stays tied to the formation year.
      expect(printed[itemE]?.checked, `${year.taxYear} item E`).toBe(year.taxYear === formed);
      expect(year.rcs?.firstTaxYearSentence).toBe(year.taxYear === formed);
    }

    const { failures, warnings } = await runPreflight(record, bytes);
    expect(failures.filter((issue) => issue.id === "A15")).toEqual([]);
    expect(warnings.filter((issue) => issue.id.startsWith("W15")).map((issue) => issue.message)).toEqual(
      warning === null ? [] : [expect.stringContaining(warning)],
    );
  }, 60_000);

  it.each([
    ["blank", "no", "yes", "not ticked"],
    ["ticked", "yes", "no", "ticked"],
  ] as const)("fails when the record is right but the printed box is wrongly %s", async (_box, recorded, printed, wording) => {
    const build = (priorForm5472Filed: string) => generatePackage({
      ...F10NoExtension,
      llcDateIncorporated: new Date("2022-03-10T00:00:00.000Z"),
      priorForm5472Filed,
      taxYears: [2024],
      yearData: [{ ...F10NoExtension.yearData[0], taxYear: 2024, rcsAdminNarrative: adminNarrative(2024) }],
    }, reviewFinalisedAt);
    // Same package except for the answer, so only the line 1j box differs.
    const { record } = await build(recorded);
    const other = await build(printed);
    // A30 compares the build timestamp, which is not what this test is about.
    const { failures } = await runPreflight({ ...record, generatedAt: other.record.generatedAt }, other.bytes);
    expect(failures).toEqual([{ id: "A43", message: expect.stringContaining(`line 1j is ${wording} on the printed page`) }]);
  }, 60_000);
});
