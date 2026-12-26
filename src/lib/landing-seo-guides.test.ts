import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LANDING_PAGES } from "./landing-pages";

describe("Form 5472 example and instructions discovery", () => {
  it("distinguishes official blank forms, the filled sample and actual preparation", () => {
    const example = LANDING_PAGES.find(({ slug }) => slug === "form-5472-example")!;
    const sections = example.sections.filter(({ heading }) => heading === "Is there a Form 5472 template I can use?");
    expect(sections).toHaveLength(1);
    const answer = sections[0].body;
    const words = answer.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").split(/\s+/).length;
    expect(words).toBeGreaterThanOrEqual(40);
    expect(words).toBeLessThanOrEqual(60);
    expect(answer).toContain("official blank Form 5472 and Form 1120 as fillable PDFs");
    expect(answer).toContain("](https://www.irs.gov/forms-pubs/about-form-5472)");
    expect(answer).toContain("filled sample to compare against");
    expect(answer).toContain("prepares the actual forms from your facts");
    expect(example.sections.some(({ body }) => body.includes("](/samples/form-5472-example-sample.pdf)"))).toBe(true);
  });

  it("keeps the instructions linked to the example and filing service", () => {
    const instructions = LANDING_PAGES.find(({ slug }) => slug === "form-5472-instructions")!;
    const body = instructions.sections.map(({ body }) => body).join("\n");
    expect(body).toContain("](/form-5472-example)");
    expect(body).toContain("](/services/form-5472-filing-service)");
  });
});

describe("main Form 5472 guide", () => {
  const guide = LANDING_PAGES.find(({ slug }) => slug === "irs-form-5472")!;
  const section = (heading: string) => guide.sections.find((item) => item.heading === heading)!;
  const blog = readFileSync(join(process.cwd(), "content/blog/what-is-form-5472.md"), "utf8");

  it("preserves the established search title, description, H1 and opening answer", () => {
    expect(guide.title).toBe("IRS Form 5472: What It Is, Who Files, and How (2026)");
    expect(guide.metaDescription).toBe("IRS Form 5472 rules for foreign-owned US LLCs cover who must file, reportable transactions, the deadline, the $25,000 penalty, and submission methods.");
    expect(guide.h1).toBe("IRS Form 5472 — the complete guide for foreign-owned LLCs");
    expect(guide.intro).toBe("Foreign-owned US single-member LLCs treated as disregarded entities generally file Form 5472 with a pro forma Form 1120 for each tax year with a reportable related-party transaction. A missed filing can trigger a $25,000 penalty per form, per year. A tax accountant who holds an IRS PTIN reviews every package we prepare.");
    expect(section("What is IRS Form 5472?").body.split("\n\n")[0]).toBe("A foreign-owned U.S. disregarded LLC with reportable transactions attaches Form 5472 to a pro forma Form 1120 and files both forms as a single package. Sign the [pro forma Form 1120](/blog/form-5472-pro-forma-1120-signature) before filing the package. The IRS fax number for this package is +1-855-887-7737.");
    expect(guide.published).toBe("2026-05-22");
    expect(guide.updated).toBe("2026-12-26");
    expect(LANDING_PAGES.find(({ slug }) => slug === "file-form-5472")!.updated).toBe("2026-12-22");
  });

  it("keeps loan balances separate from capital and unrelated revenue in the fictional ledger", () => {
    const ledger = section("How would a fictional ledger appear on Form 5472?");
    expect(ledger.body).toContain("calendar-year US disregarded LLC with one foreign owner");
    expect(ledger.body).toContain("no opening loan balance");
    expect(ledger.body).toContain("$2,000 on March 1 under a written, interest-free loan; nothing is repaid by year-end");
    expect(ledger.table?.rows).toEqual([
      ["$5,000 capital contribution", "Part V statement"],
      ["$1,200 distribution", "Part V statement"],
      ["$2,000 borrowing", "Part IV 17a $0, 17b $2,000, outstanding-balance method"],
      ["$12,000 unrelated customer revenue", "Excluded from these related-party entries"],
    ]);
    expect(ledger.body).toContain("Tick the Part V box and attach a statement");
    expect(ledger.body).toContain("The owner contributes $5,000 and later withdraws $1,200; unrelated customers pay the LLC $12,000.");
    expect(ledger.body).toContain("Lines 42a and 42b ask whether a related-party loan under the IRS safe-haven rules charged interest inside or outside the set range. An interest-free loan does not mean both answers are automatically No, so ask a tax professional to check them.");
    expect(ledger.body).toContain("second foreign related party");
    expect(ledger.body).toContain("separate reportable transaction requires its own Form 5472");
  });

  it("covers the three filing checks and all nine parts without replacing specialist guides", () => {
    const requirement = section("Who is required to file Form 5472?");
    expect(requirement.body.split("\n\n")[1]).toBe("This route applies when three things are true: one foreign person owns the whole LLC, the LLC has not elected to be taxed as a corporation, and it had at least one reportable transaction in the year. You are generally not a foreign person if you are a US citizen, green card holder or other US tax resident, even if you live abroad. If any point is unclear, use the [filing requirement checker](/do-i-need-to-file-form-5472).");
    expect(requirement.table?.rows).toEqual([
      ["Ownership", "One foreign person owns the entire US LLC", "US citizens, green card holders and other US tax residents are generally not foreign persons, even if they live abroad"],
      ["Classification", "Single member; disregarded for federal income tax", "A corporate election changes the return used"],
      ["Transactions", "Reportable dealings with the owner or another related party", "Contributions, distributions, loans, interest, rent, royalties, goods, services and property can all count; unrelated customer sales generally do not"],
    ]);
    expect(section("What does each part of Form 5472 cover?").body).toContain("A foreign-owned US disregarded entity that files always completes Parts I, II, III and VII. Parts IV, V and VI depend on the year's transactions.");
    expect(section("What does each part of Form 5472 cover?").body).toContain("A foreign-owned US disregarded entity does not complete lines 43a and 43b in Part VII.");
    const parts = section("What does each part of Form 5472 cover?").table!;
    expect(parts.rows.flatMap(([part]) => part.split(" and "))).toEqual([
      "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX",
    ]);
    expect(parts.rows.find(([part]) => part === "VII")?.[2]).toBe("Every filer completes this part. A foreign-owned US DE skips only lines 43a and 43b");
    expect(parts.rows.find(([part]) => part === "VIII")?.[1]).toBe("Cost Sharing Arrangement (CSA)");
    expect(parts.rows.find(([part]) => part === "IX")?.[1]).toBe("Base erosion payments under section 59A");
    const body = guide.sections.map(({ body }) => body).join("\n");
    for (const path of ["/form-5472-instructions", "/file-form-5472", "/form-5472-example", "/form-5472-fax-number", "/form-5472-deadline", "/form-5472-deadline-calculator", "/form-5472-reasonable-cause-statement", "/do-i-need-to-file-form-5472"]) {
      expect(body, path).toContain(`](${path})`);
    }
    expect(body).not.toContain("Its purpose: transparency.");
    expect(section("How do you file IRS Form 5472?").body).toMatch(/^A foreign-owned US disregarded entity sends Form 5472 with a pro forma Form 1120 by fax or mail to the IRS Ogden PIN Unit\./);
  });

  it("distinguishes quiet-year loan balances and late returns from an IRS notice", () => {
    expect(section("Does a quiet year still need Form 5472?").body).toContain("unpaid owner loan from an earlier year");
    expect(section("Does a quiet year still need Form 5472?").body).toContain("no reportable transactions of the types in Parts IV, V or VI");
    const late = section("How do you catch up with DIIRSP after missed years?").body;
    expect(late).toContain("not under IRS civil examination or criminal investigation");
    expect(late).toContain("IRS has already contacted you about those returns");
    expect(late).toContain("to each return for which you claim reasonable cause");
    expect(late).toContain("normal fax or mail route");
    expect(late).toContain("If a notice has arrived, follow its instructions and response deadline");
    expect(late).toContain("without considering an attached statement");
  });

  it("preserves the original form comparison and useful package, deadline and catch-up details", () => {
    const comparison = section("What is the difference between Form 5472 and Form 1120?");
    expect(comparison.body).toBe("Form 5472 reports related-party transactions; Form 1120 is the corporate income tax return. For a foreign-owned single-member LLC, the 1120 is only a pro forma procedural envelope with most fields blank, because Form 5472 must be attached to a tax return and filed as one package.\n\nFor a real US C-corporation, Form 1120 is a substantive tax filing — income, deductions, tax computation. For a foreign-owned single-member LLC, Form 1120 is pro forma — most fields blank, used only as a procedural envelope for Form 5472.\n\nForm 5472 by itself is not a valid IRS submission. The IRS requires it to be attached to a tax return. For foreign-owned disregarded entities, the IRS chose Form 1120 as that attachment.\n\nSo you file both, together, as one package: pro forma 1120 in front, Form 5472 and any supporting statements attached behind, faxed as one document. The 1120 is the envelope, the 5472 is the letter. Our [pro forma 1120 filing service](/services/pro-forma-1120-filing-service) prepares the two together.");
    expect(comparison.table).toEqual({
      caption: "Form 1120 versus Form 5472 on this page",
      columns: ["Item", "Pro forma Form 1120", "Form 5472"],
      rows: [
        ["Purpose", "Corporate income tax return", "Reports related-party transactions"],
        ["LLC role", "Pro forma procedural envelope", "Attached information return"],
        ["Placement", "Filed in front", "Attached behind with statement"],
        ["Fields", "Most fields blank", "Parts and transactions completed"],
      ],
    });
    const pack = section("What is in the Form 5472 filing package?").body;
    for (const detail of ["cover letter", "LLC name, EIN, tax year and forms included", "1–2 pages", "income, deductions and tax sections blank", "Form 5472 is 3 pages", "1 or more pages", "6–9 pages"]) {
      expect(pack).toContain(detail);
    }
    const deadline = section("When is Form 5472 due?").body;
    expect(deadline).toContain("15th day of the 4th month after fiscal year-end");
    expect(deadline).toContain("extension covers both Form 5472 and its pro forma Form 1120");
    expect(deadline).toContain("not an IRS acceptance notice or a statutory postmark");
    expect(deadline).toContain("a deadline-day attempt alone does not establish timely filing");
    const late = section("How do you catch up with DIIRSP after missed years?").body;
    for (const detail of ["IRS does not publish DIIRSP outcome data", "CP 215", "one cover letter and the eligible years together", "We write the Reasonable Cause Statement from the facts you give us", "you check it before you sign"]) {
      expect(late).toContain(detail);
    }
  });

  it("keeps the introductory blog live with the exact guide link and approved corrections", () => {
    expect(blog).toContain("draft: false");
    expect(blog).toContain("updated: 2026-12-26");
    expect(blog).toContain("For the full rules and a worked example, see the [complete Form 5472 guide](/irs-form-5472).");
    expect(blog).toContain("Use the [filing requirement checker](/do-i-need-to-file-form-5472) and ask a tax professional if your circumstances are unclear.");
    expect(blog).toContain("File the late returns through the normal fax or mail route. You may attach a **[reasonable cause statement](/form-5472-reasonable-cause-statement)** to each return for which you claim reasonable cause.");
    // Useful material moves in fresh wording, while the introductory article stays live.
    const guideBody = guide.sections.map(({ body }) => body).join("\n\n");
    for (const paragraph of blog.split(/\n\n/).filter((text) => text.split(/\s+/).length >= 30)) {
      expect(guideBody).not.toContain(paragraph);
    }
  });
});
