import { describe, expect, it } from "vitest";
import {
  SS4_LINE_7D_BLANK_WARNING,
  SS4_LINE_9B_BLANK_WARNING,
  SS4_APPLICANT_FAX_BLANK_WARNING,
  defaultSs4Options,
  normalizeUsDate,
  parseSs4Options,
  splitAddress,
  ss4Warnings,
  toFormText,
  unencodableChars,
  type Ss4Source,
} from "./ss4Options";

const source: Ss4Source = {
  fullName: "Alex Rivera",
  phone: "+1 307 555 0100",
  llcName: "Blue Harbor Trading LLC",
  llcState: "Wyoming",
  llcFormedDate: "2026-03-14",
  llcCounty: null,
  llcMembers: null,
  businessMailingAddress: "30 N Gould St, Ste R\nSheridan, WY 82801",
  businessType: "Online retail",
  businessPurpose: "Sell household goods online",
  principalProducts: "Household goods",
  ownerName: "Maria Alvarez",
  ownerResidence: "Spain",
  ownerCitizenship: "Spain",
  responsiblePartyTin: null,
};

describe("splitAddress", () => {
  it("splits a multi-line US address", () => {
    expect(splitAddress("30 N Gould St, Ste R\nSheridan, WY 82801")).toEqual({
      line: "30 N Gould St, Ste R",
      cityStateZip: "Sheridan, WY 82801",
    });
  });

  it("splits a single-line US address at the city, state and ZIP", () => {
    expect(splitAddress("30 N Gould St, Ste R, Sheridan, WY 82801")).toEqual({
      line: "30 N Gould St, Ste R",
      cityStateZip: "Sheridan, WY 82801",
    });
    expect(splitAddress("1209 Mountain Road Pl NE, Ste N, Albuquerque, NM 87110-1234, USA")).toEqual({
      line: "1209 Mountain Road Pl NE, Ste N",
      cityStateZip: "Albuquerque, NM 87110-1234, USA",
    });
  });

  it("splits a foreign single-line address at the last two comma parts", () => {
    expect(splitAddress("Calle Serrano 1, 28001 Madrid, Spain")).toEqual({
      line: "Calle Serrano 1",
      cityStateZip: "28001 Madrid, Spain",
    });
  });

  it("keeps a two-part single-line address whole", () => {
    expect(splitAddress("1209 Mountain Road Pl NE, Ste N")).toEqual({
      line: "1209 Mountain Road Pl NE, Ste N",
      cityStateZip: "",
    });
  });

  it("handles a foreign address with a country line", () => {
    expect(splitAddress("Calle Serrano 1\n28001 Madrid\nSpain")).toEqual({
      line: "Calle Serrano 1",
      cityStateZip: "28001 Madrid, Spain",
    });
  });
});

describe("normalizeUsDate", () => {
  it("formats a valid date", () => {
    expect(normalizeUsDate("2026-03-14")).toBe("03/14/2026");
  });

  it("returns blank for unparseable input", () => {
    expect(normalizeUsDate("not a date")).toBe("");
  });
});

describe("defaultSs4Options", () => {
  it("defaults a single-member LLC to other entity type", () => {
    const options = defaultSs4Options(source);
    expect(options.llcMembers).toBe("1");
    expect(options.entityType).toBe("other");
    expect(options.entityOtherText).toBe("Foreign-owned U.S. disregarded entity-Form 5472");
    expect(options.reason).toBe("other");
    expect(options.reasonSpecify).toBe("Foreign-owned U.S. disregarded entity filing Form 5472");
  });

  it("defaults a 3-member LLC source to partnership", () => {
    const options = defaultSs4Options({ ...source, businessType: "3-member LLC" });
    expect(options.llcMembers).toBe("3");
    expect(options.entityType).toBe("partnership");
    expect(options.entityOtherText).toBe("");
    expect(options.reason).toBe("started_new_business");
  });

  it("does not infer member count or partnership entity type from business purpose prose", () => {
    const options = defaultSs4Options({ ...source, businessPurpose: "strategic partnership with suppliers" });
    expect(options.llcMembers).toBe("1");
    expect(options.entityType).toBe("other");
  });

  it("combines county and state when county does not include county", () => {
    const options = defaultSs4Options({ ...source, llcCounty: "Sheridan", llcState: "Wyoming" });
    expect(options.countyAndState).toBe("Sheridan County, Wyoming");
  });

  it("does not double county when county already includes county", () => {
    const options = defaultSs4Options({ ...source, llcCounty: "Sheridan County", llcState: "Wyoming" });
    expect(options.countyAndState).toBe("Sheridan County, Wyoming");
  });

  it("uses state alone when county is blank", () => {
    const options = defaultSs4Options({ ...source, llcCounty: null, llcState: "Wyoming" });
    expect(options.countyAndState).toBe("Wyoming");
  });

  it("leaves county and state blank when both are blank", () => {
    const options = defaultSs4Options({ ...source, llcCounty: null, llcState: null });
    expect(options.countyAndState).toBe("");
  });

  it("prefers explicit LLC member count from the source", () => {
    const options = defaultSs4Options({ ...source, llcMembers: 3 });
    expect(options.llcMembers).toBe("3");
    expect(options.entityType).toBe("partnership");
  });

  it("falls back to business type text when explicit LLC member count is blank", () => {
    const baseOptions = defaultSs4Options({ ...source, llcMembers: null });
    expect(baseOptions.llcMembers).toBe("1");
    expect(baseOptions.entityType).toBe("other");

    const inferredOptions = defaultSs4Options({ ...source, llcMembers: null, businessType: "3-member LLC" });
    expect(inferredOptions.llcMembers).toBe("3");
    expect(inferredOptions.entityType).toBe("partnership");
  });

  it("prefills line 9b only from a recognised formation state", () => {
    const state = (llcState: string | null) => defaultSs4Options({ ...source, llcState }).incorporationState;
    expect(state("Wyoming")).toBe("Wyoming");
    expect(state("nm")).toBe("New Mexico");
    expect(state("Ontario")).toBe("");
    expect(state(null)).toBe(""); // the mailing address is in Wyoming and must not be used
  });

  it("carries responsible party TIN through", () => {
    const options = defaultSs4Options({ ...source, responsiblePartyTin: "123-45-6789" });
    expect(options.responsiblePartyTin).toBe("123-45-6789");
  });
});

describe("parseSs4Options", () => {
  it("loads options saved for the December 2025 form and never prefills line 7d", () => {
    const saved = { ...defaultSs4Options(source), responsibleParty: "Ana Test", responsiblePartyTin: "Foreign" };
    expect(parseSs4Options(JSON.parse(JSON.stringify(saved)), source)).toEqual(saved);
    expect(defaultSs4Options(source).responsiblePartyTin).toBe("");
  });

  it("upgrades only the old default line 9a text", () => {
    const load = (entityOtherText: string) => parseSs4Options({ entityOtherText }, source).entityOtherText;
    expect(load("Foreign-owned U.S. disregarded entity")).toBe("Foreign-owned U.S. disregarded entity-Form 5472");
    expect(load("Foreign-owned U.S. disregarded entity (test)")).toBe("Foreign-owned U.S. disregarded entity (test)");
    expect(load("")).toBe("");
  });

  it("survives garbage input", () => {
    expect(parseSs4Options("oops", source)).toEqual(defaultSs4Options(source));
    expect(parseSs4Options(null, source)).toEqual(defaultSs4Options(source));
  });

  it("merges a partial object", () => {
    const parsed = parseSs4Options({ tradeName: "Blue Harbor", form944: true }, source);
    expect(parsed.tradeName).toBe("Blue Harbor");
    expect(parsed.form944).toBe(true);
    expect(parsed.responsibleParty).toBe("Maria Alvarez");
  });

  it("drops unknown keys", () => {
    const parsed = parseSs4Options({ tradeName: "Blue Harbor", surprise: "nope" }, source);
    expect("surprise" in parsed).toBe(false);
  });

  it("bounds strings, closing month, and numeric inputs", () => {
    const parsed = parseSs4Options(
      {
        tradeName: "x".repeat(5000),
        principalProducts: "y".repeat(5000),
        reasonSpecify: "z".repeat(5000),
        careOf: "Line one\n\tLine two",
        closingMonth: "Smarch",
        llcMembers: "abc",
        employeesAgricultural: "too many",
      },
      source,
    );
    expect(parsed.tradeName).toHaveLength(200);
    expect(parsed.principalProducts).toHaveLength(300);
    expect(parsed.reasonSpecify).toHaveLength(90);
    expect(parsed.careOf).toBe("Line one Line two");
    expect(parsed.closingMonth).toBe("December");
    expect(parsed.llcMembers).toBe("1");
    expect(parsed.employeesAgricultural).toBe("0");
  });
});

describe("form text encoding helpers", () => {
  it("normalizes common Latin characters and whitespace", () => {
    expect(toFormText("José Łódź")).toBe("Jose Lodz");
    expect(toFormText("“Quoted” – dash — more\n\ttext   here")).toBe('"Quoted" - dash - more text here');
  });

  it("reports distinct remaining unencodable characters", () => {
    expect(unencodableChars("李 明")).toBe("李明");
    expect(unencodableChars("Jose")).toBe("");
  });
});

describe("ss4Warnings", () => {
  it("returns warnings when review fields are blank", () => {
    const options = {
      ...defaultSs4Options(source),
      countyAndState: "",
      incorporationState: "",
      responsiblePartyTin: "",
      businessStartDate: "",
      reason: "other" as const,
      reasonSpecify: "",
      activity: "other" as const,
      activityOtherText: "",
    };
    expect(ss4Warnings(options)).toEqual([
      "County and state is blank.",
      SS4_LINE_7D_BLANK_WARNING,
      SS4_LINE_9B_BLANK_WARNING,
      "Business start date is blank.",
      SS4_APPLICANT_FAX_BLANK_WARNING,
      "Reason is Other, but the specify field is blank.",
      "Activity is Other, but the specify field is blank.",
    ]);
  });

  it("returns no warnings for a complete review draft", () => {
    const options = {
      ...defaultSs4Options(source),
      responsiblePartyTin: "000-00-0000",
      activityOtherText: "Retail",
      applicantFax: "+1 307 555 0101",
    };
    expect(ss4Warnings(options)).toEqual([]);
  });
});
