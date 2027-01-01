import { describe, expect, it } from "vitest";
import { ADMIN_NAV } from "@/app/admin/_components/adminNavConfig";
import { filingSection, isPreorderRow, SECTION_WHERE } from "./filingSections";

describe("filingSection", () => {
  it("gives pre-orders priority over every other filter", () => {
    expect(filingSection({ preorder: "1", status: "DRAFT", paid: "1", hidden: "1", queue: "1" })).toBe("preorders");
  });

  it.each(["DRAFT", "draft", "DrAfT"])("recognises %s as unfinished drafts", (status) => {
    expect(filingSection({ status, preorder: "0", paid: "0", hidden: "0", queue: "0" })).toBe("drafts");
  });

  it.each(["paid", "hidden", "queue"])("keeps %s=1 outside unfinished drafts", (key) => {
    expect(filingSection({ status: "DRAFT", [key]: "1" })).toBeNull();
  });

  it("leaves the default list and other statuses outside both sections", () => {
    expect(filingSection({})).toBeNull();
    expect(filingSection({ status: "PAID" })).toBeNull();
  });
});

describe("isPreorderRow", () => {
  const draft = { status: "DRAFT", prepaidPaymentRef: "prepaid", stripePaymentId: null };

  it("includes a prepaid draft awaiting submission", () => {
    expect(isPreorderRow(draft)).toBe(true);
  });

  it("excludes unpaid drafts, submitted orders and drafts with a Stripe payment", () => {
    expect(isPreorderRow({ ...draft, prepaidPaymentRef: null })).toBe(false);
    expect(isPreorderRow({ ...draft, status: "PAID" })).toBe(false);
    expect(isPreorderRow({ ...draft, stripePaymentId: "paid" })).toBe(false);
  });
});

it("matches exactly one Filings child for ?preorder=1", () => {
  const filings = ADMIN_NAV.flatMap((group) => group.items).find((item) => item.href === "/admin/filings");
  const params = new URLSearchParams("preorder=1");
  const matches = filings?.children?.filter(({ param }) => param && params.get(param.key) === param.value);
  expect(matches).toEqual([{
    label: "Pre-orders",
    href: "/admin/filings?preorder=1",
    badge: "preorders",
    param: { key: "preorder", value: "1" },
  }]);
});

describe("SECTION_WHERE", () => {
  it("separates paid, unsubmitted orders from drafts nobody paid for", () => {
    expect(SECTION_WHERE).toEqual({
      preorders: { status: "DRAFT", prepaidPaymentRef: { not: null }, stripePaymentId: null },
      drafts: { status: "DRAFT", prepaidPaymentRef: null, stripePaymentId: null },
    });
  });
});
