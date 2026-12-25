import { createElement, createRef, type ChangeEvent, type ComponentProps, type ComponentType, type FormEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { jsx, jsxs } from "react/jsx-runtime";
import { jsxDEV } from "react/jsx-dev-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  push: vi.fn(),
  stripeCreate: vi.fn(),
  owned: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  transaction: vi.fn(),
  bind: vi.fn(),
  userUpsert: vi.fn(),
  filingAccess: vi.fn(),
  currentUser: vi.fn(),
  yearUpsert: vi.fn(),
  openAnonymousPanel: false,
  followPageNavigation: false,
  pageStep: null as string | null,
  typeReviewEmail: null as string | null,
  changeInput: null as { from: string | number; to: string } | null,
  renderActions: [] as Array<(props: Record<string, unknown>) => boolean>,
}));

function runRenderAction(props: unknown) {
  const action = harness.renderActions[0];
  if (!action || !props) return;
  // Remove it first so any JSX produced during the action cannot replay it.
  harness.renderActions.shift();
  if (!action(props as Record<string, unknown>)) harness.renderActions.unshift(action);
}

// Dispatch a controlled input's change while its owning function renders.
// React's server renderer applies that render-phase update to the same mount.
function typeControlledInput(props: unknown) {
  const input = props as { type?: string; value?: string | number; onChange?: (e: ChangeEvent<HTMLInputElement>) => void };
  if (harness.changeInput && input?.value === harness.changeInput.from && input.onChange) {
    const value = harness.changeInput.to;
    harness.changeInput = null;
    input.onChange({ target: { value } } as ChangeEvent<HTMLInputElement>);
  }
  if (harness.typeReviewEmail === null || input?.type !== "email" || !input.onChange) return;
  const value = harness.typeReviewEmail;
  harness.typeReviewEmail = null;
  input.onChange({ target: { value } } as ChangeEvent<HTMLInputElement>);
}

// Capture real form event handlers and the wizard's imperative Save for later
// handle without requiring a browser package in the test environment.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      if (harness.followPageNavigation && typeof initial === "function") {
        // The edit page's v3 wizard initializes its current step in its first lazy hook.
        harness.followPageNavigation = false;
        const [step] = react.useState(() => harness.pageStep ?? initial());
        harness.pageStep = step;
        return [step, (next: string) => { harness.pageStep = next; }];
      }
      if (initial === false && harness.openAnonymousPanel) {
        harness.openAnonymousPanel = false;
        return react.useState(true);
      }
      return react.useState(initial);
    },
    useEffect: (effect: () => void | (() => void)) => { harness.effects.push(effect); },
    useImperativeHandle: (ref: { current: unknown } | null, init: () => unknown) => {
      if (ref) ref.current = init();
    },
  };
});
vi.mock("react/jsx-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-runtime")>();
  return { ...runtime, jsx: vi.fn((...args: Parameters<typeof runtime.jsx>) => {
    runRenderAction(args[1]);
    typeControlledInput(args[1]);
    return runtime.jsx(...args);
  }), jsxs: vi.fn((...args: Parameters<typeof runtime.jsxs>) => {
    runRenderAction(args[1]);
    return runtime.jsxs(...args);
  }) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  return { ...runtime, jsxDEV: vi.fn((...args: Parameters<typeof runtime.jsxDEV>) => {
    runRenderAction(args[1]);
    typeControlledInput(args[1]);
    return runtime.jsxDEV(...args);
  }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: harness.push }) }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: async () => null }));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  getOwnedFiling: harness.owned,
  getSessionId: () => "browser_1",
  bindFilingToEmail: harness.bind,
  getFilingAccess: harness.filingAccess,
  getCurrentUser: harness.currentUser,
  partnerOwnsFiling: async () => null,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findUnique: harness.find, update: harness.update, updateMany: harness.updateMany },
    user: { upsert: harness.userUpsert },
    $transaction: harness.transaction,
  },
}));
vi.mock("@/lib/stripe", () => ({
  stripe: () => ({ checkout: { sessions: { create: harness.stripeCreate } } }),
}));

import { FilingWizard, type FilingWizardHandle, type StepKey } from "./FilingWizard";
import { GET, PATCH } from "@/app/api/filings/[id]/route";
import { POST as checkout } from "@/app/api/checkout/route";
import EditFilingPage from "@/app/(app)/filings/[id]/edit/page";
import { FilingWizardV3, initialPreflightAnswers } from "@/components/wizard-v3/FilingWizardV3";
import { Sidebar } from "@/components/wizard-v3/Sidebar";
import { PreflightStep } from "@/components/wizard-v3/PreflightStep";
import { SaveForLater } from "@/components/wizard-v3/SaveForLater";
import {
  ANNUAL_AMOUNT_RANGE_MESSAGE, BULK_PASTE_MAX, BULK_TRANSACTION_LIMIT_MESSAGE, BULK_TRANSACTION_REMAINDER_MESSAGE, draftIntakeFrom,
  INTAKE_AMOUNT_FORMAT_MESSAGE, INTAKE_AMOUNT_TRUNCATED_MESSAGE, INTAKE_TEXT_TRUNCATED_MESSAGE,
  MAX_ANNUAL_AMOUNT, MAX_INTAKE_PATCH_BYTES, NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE, RCS_TEXT_MAX, TRANSACTION_DRAFT_TRUNCATED_MESSAGE,
} from "@/lib/schemas";
import { MAX_USD_CENTS } from "@/lib/partV";
import { filingCompletionIssues } from "@/lib/completeness";
import { generatePackage } from "@/lib/pdf/generatePackage";
import { filingToPackageInput } from "@/lib/pdf/packageInput";
import { runPreflight } from "@/lib/pdf/preflight";

type Draft = ComponentProps<typeof FilingWizard>["filing"];
const initial: Draft = {
  id: "filing_1", email: "missing-domain", llcName: "Intake Test LLC", llcEin: "12-3456789",
  llcAddress: "1 Main Street", llcCity: "Cheyenne", llcState: "WY", llcZip: "82x",
  llcCountryBusiness: "United States", llcMemberCount: null,
  llcAddressIsRegisteredAgentOnly: false, priorForm5472Filed: "no", hasUsSourceIncome: null, usTaxWithheld: null,
  llcDateIncorporated: "2024-01-01", llcBusinessActivity: "Software", llcBusinessCode: "bad code",
  ownerName: "Test Owner", ownerAddress: "2 Main Street, Berlin", ownerAddressStreet: "2 Main Street",
  ownerAddressCity: "Berlin", ownerAddressState: "Berlin", ownerAddressPostal: "",
  ownerAddressCountry: "Germany", ownerCountryCitizenship: "Germany", ownerCountryTaxResidence: "Germany",
  ownerCountryBusiness: "Germany", ownerHasFtin: true, ownerNoPostalCode: false, ownerFtin: "DE12345",
  ownerItin: "", ownerReferenceId: "TEST1", taxYears: [2025], isDiirsp: true, isFinalReturn: false,
  dissolvedAt: null, dissolutionCertKey: null, extensionFiled: null, extensionTransmittedAt: null,
  extensionMethod: null, extensionDestination: null, extensionProofKey: null,
  reasonableCauseNarrative: null, faxService: true, tier: "standard", funnelSource: null, yearData: [],
};
const params = { params: { id: initial.id } };
const responseUrl = "https://stripe.example.test/session";
let row: Omit<Draft, "llcDateIncorporated"> & {
  llcDateIncorporated: Date;
  status: string;
  sessionId: string;
  stripeSessionId: string | null;
  userId: string | null;
  user?: { email: string };
};

function mount(node: ReactNode) {
  vi.mocked(jsx).mockClear();
  vi.mocked(jsxs).mockClear();
  vi.mocked(jsxDEV).mockClear();
  harness.effects = [];
  const html = renderToStaticMarkup(node);
  for (const effect of harness.effects) effect();
  return html;
}

function renderStep(step: StepKey, filing: Draft = initial) {
  const ref = createRef<FilingWizardHandle>();
  const onStepChange = vi.fn();
  const html = mount(<FilingWizard ref={ref} step={step} filing={filing} onStepChange={onStepChange} />);
  return { ref, onStepChange, html };
}

function capturedElements() {
  return [...vi.mocked(jsx).mock.calls, ...vi.mocked(jsxs).mock.calls, ...vi.mocked(jsxDEV).mock.calls];
}

async function loadDraft(): Promise<Draft> {
  const page = await EditFilingPage(params);
  const wizard: ReactElement<ComponentProps<typeof FilingWizardV3>> = page.props.children[1];
  return wizard.props.filing;
}

function hostProps<Tag extends keyof React.JSX.IntrinsicElements>(tag: Tag) {
  return capturedElements()
    .filter(([type]) => type === tag)
    .map(([, props]) => props as React.JSX.IntrinsicElements[Tag]);
}

async function typeInField(name: string, value: string) {
  const input = hostProps("input").find((props) => props.name === name);
  expect(input?.onChange).toBeDefined();
  await input!.onChange!({ type: "change", target: { name, value } } as ChangeEvent<HTMLInputElement>);
}

async function submitForm() {
  const handler = hostProps("form").find((props) => props.onSubmit)?.onSubmit;
  expect(handler).toBeDefined();
  await handler!({ preventDefault() {} } as FormEvent<HTMLFormElement>);
}

function clickDuringRender(
  match: (props: Record<string, unknown>) => boolean,
  event: "onClick" | "onChange" | "onToggle" = "onClick",
) {
  harness.renderActions.push((props) => {
    if (!match(props) || typeof props[event] !== "function") return false;
    props[event]();
    return true;
  });
}

function typeDuringRender(match: (props: Record<string, unknown>) => boolean, value: string) {
  harness.renderActions.push((props) => {
    if (!match(props) || typeof props.onChange !== "function") return false;
    props.onChange({ target: { value } });
    return true;
  });
}

function renderV3(step: StepKey, filing: Draft) {
  harness.pageStep = step;
  harness.followPageNavigation = true;
  return mount(<FilingWizardV3 filing={filing} saveForLater={{ kind: "user", href: "/dashboard", label: "Save and exit" }} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-21T12:00:00Z"));
  harness.pageStep = null;
  harness.renderActions = [];
  harness.currentUser.mockResolvedValue(null);
  row = { ...initial, yearData: [], llcDateIncorporated: new Date("2024-01-01"), status: "DRAFT", sessionId: "browser_1", stripeSessionId: null, userId: null };
  harness.owned.mockImplementation(async () => ({ ...row }));
  harness.find.mockImplementation(async () => ({ ...row }));
  harness.filingAccess.mockImplementation(async () => ({ kind: "owned", filing: { id: row.id, status: row.status } }));
  harness.update.mockImplementation(async ({ data }) => Object.assign(row, data));
  harness.updateMany.mockImplementation(async ({ where, data }) => {
    const hasScope = where.OR
      ? where.OR.some(({ sessionId }: { sessionId: string }) => sessionId === row.sessionId)
      : where.id === row.id && (!("sessionId" in where) || where.sessionId === row.sessionId) && (!("userId" in where) || where.userId === row.userId);
    if (where.status !== row.status || !hasScope) {
      return { count: 0 };
    }
    Object.assign(row, data);
    return { count: 1 };
  });
  harness.transaction.mockImplementation(async (fn) => fn({
    filing: { updateMany: harness.updateMany, findUnique: harness.find },
    filingYearData: { upsert: harness.yearUpsert },
  }));
  harness.yearUpsert.mockImplementation(async ({ where, create, update }) => {
    const previous = row.yearData.find((year) => year.taxYear === where.filingId_taxYear.taxYear);
    if (previous) Object.assign(previous, Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)));
    else row.yearData.push({ totalAssetsYearEnd: 0, contributions: 0, distributions: 0, ...create });
  });
  harness.bind.mockResolvedValue({ id: "user_1" });
  harness.userUpsert.mockResolvedValue({ id: "user_1" });
  harness.stripeCreate.mockResolvedValue({ id: "cs_draft", url: responseUrl });
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
    const req = new Request(new URL(url, "https://example.test"), init);
    if (url.endsWith("/documents")) return Promise.resolve(Response.json({ documents: [] }));
    return url === "/api/checkout" ? checkout(req) : PATCH(req, params);
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("permissive intake", () => {
  const savedLoanYear: Draft["yearData"][number] = {
    taxYear: 2025,
    totalAssetsYearEnd: "1800.25",
    contributions: "0",
    distributions: "0",
    otherTransactionsNote: null,
    noReportableTransactions: false,
    reportableTransactions: [{
      date: "2025-07-08", description: "Loan from owner to LLC", category: "loan_from_owner",
      amountCents: 55000, amountInput: "550", originalAmount: 500, currency: "EUR",
      counterparty: "Test Owner", paidVia: "TRANSFER", rule: "Loan question",
    }],
    zeroConfirmations: { loansFromOwner: false, loansToOwner: false },
  };

  it("updates only year-end assets when a resumed year contains a detailed loan", async () => {
    row.yearData = [structuredClone(savedLoanYear)];
    const resumed = await loadDraft();
    harness.changeInput = { from: 1800.25, to: "2550.42" };
    const step = renderStep("transactions", resumed);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    const submitted = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(submitted).toEqual({ yearData: [{ taxYear: 2025, annualAmountInputs: { totalAssetsYearEnd: "2550.42" } }] });
    expect(row.yearData).toEqual([{ ...savedLoanYear, totalAssetsYearEnd: 2550.42 }]);
  });

  it.each(["1e3", "10000000000000.00", "90071992547409.92"])("saves the transfer amount %j as text and still advances", async (amount) => {
    row.yearData = [{
      ...savedLoanYear,
      nonCashTransfers: [{
        date: "2025-05-01", direction: "in", description: "Shares",
        fairMarketValueCents: 111_00, valuationMethod: "Broker statement",
      }],
    }];
    const resumed = await loadDraft();
    harness.changeInput = { from: "111.00", to: amount };
    const step = renderStep("transactions", resumed);
    expect(step.html).toContain("Check the fair market value in USD.");
    const proceed = hostProps("button").find(({ children }) => children === "Continue");
    expect(proceed?.onClick).toBeDefined();
    proceed!.onClick!({} as MouseEvent<HTMLButtonElement>);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(step.onStepChange).toHaveBeenCalledWith("review");
    expect(row.yearData[0].nonCashTransfers).toEqual([
      expect.objectContaining({ fairMarketValueInput: amount, fairMarketValueCents: null }),
    ]);
  });

  it("resumes a shortened fair market value only when its flag was saved", async () => {
    const raw = "x".repeat(64);
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [{
      date: "2025-05-01", direction: "in", description: "Shares", valuationMethod: "Broker statement",
      fairMarketValueCents: null, fairMarketValueInput: raw,
    }] }];
    const reload = loadDraft;
    const complete = renderStep("transactions", await reload());
    expect(complete.html).toContain("Check the fair market value in USD.");
    expect(complete.html).not.toContain(INTAKE_AMOUNT_TRUNCATED_MESSAGE);

    typeDuringRender((props) => props.value === raw, raw + "9");
    const shortened = renderStep("transactions", await reload());
    expect(await shortened.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].nonCashTransfers).toMatchObject([
      { fairMarketValueInput: raw, fairMarketValueCents: null, fairMarketValueTruncated: true },
    ]);
    expect(renderStep("transactions", await reload()).html).toContain(INTAKE_AMOUNT_TRUNCATED_MESSAGE);
  });

  it.each(["", " \t "])("keeps transfer cents with whitespace amount placeholder #%#", async (placeholder) => {
    const transfer = {
      date: "2025-05-01", direction: "in", description: "Shares", valuationMethod: "Broker statement",
      fairMarketValueCents: 111_00, fairMarketValueInput: placeholder,
    };
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [transfer] }];
    expect(filingToPackageInput(row).yearData[0].nonCashTransfers).toMatchObject([{ fairMarketValueCents: 111_00 }]);

    const resumed = await loadDraft();
    typeDuringRender((props) => props.value === "Shares", "Company shares");
    const step = renderStep("transactions", resumed);
    expect(hostProps("input").some(({ value }) => value === "111.00")).toBe(true);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].nonCashTransfers).toMatchObject([{ description: "Company shares", fairMarketValueCents: 111_00 }]);
    expect(filingToPackageInput(row).yearData[0].nonCashTransfers).toMatchObject([
      { description: "Company shares", fairMarketValueCents: 111_00 },
    ]);

    const directPatch = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, nonCashTransfers: [transfer] }] }),
    }), params);
    expect(directPatch.status).toBe(200);
    expect((await directPatch.json()).warnings ?? []).toEqual([]);
    expect(row.yearData[0].nonCashTransfers).toMatchObject([{ fairMarketValueCents: 111_00 }]);
  });

  it("keeps amount-specific W48s when the clipped row inputs are all spaces", async () => {
    const input = " ".repeat(66) + "20";
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025,
        nonCashTransfers: [{ fairMarketValueInput: input, fairMarketValueCents: 2000 }],
        reportableTransactions: [{ amountInput: input, amountCents: 2000 }],
      }] }),
    }), params);
    expect(res.status).toBe(200);
    const prefix = " ".repeat(64);
    expect(row.yearData[0]).toMatchObject({
      nonCashTransfers: [{ fairMarketValueInput: prefix, fairMarketValueCents: null, fairMarketValueTruncated: true }],
      reportableTransactions: [{ amountInput: prefix, amountCents: null, amountInputTruncated: true }],
    });
    vi.useRealTimers();
    const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
    const { warnings } = await runPreflight(pkg.record, pkg.bytes);
    expect(warnings).toEqual(expect.arrayContaining([
      { id: "W48", message: expect.stringContaining("Tax year 2025: Confirm the fair market value in USD.") },
      { id: "W48", message: "Tax year 2025: A transaction amount was shortened. Confirm the amount in USD." },
    ]));
  }, 20_000);

  it("assigns fresh IDs to unusable IDs on both customer row types", async () => {
    const ids = [null, 23, "", "x".repeat(101), "bad\0id", "bad\nid", "bad\u0085id"];
    const rows = ids.map((id) => ({ id, description: "Shares" }));
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, nonCashTransfers: rows, reportableTransactions: rows }] }),
    }), params);
    expect(res.status).toBe(200);
    const year = row.yearData[0];
    const savedIds = [year.nonCashTransfers, year.reportableTransactions].flatMap((value) =>
      (value as { id: string }[]).map(({ id }) => id));
    expect(new Set(savedIds).size).toBe(ids.length * 2);
    for (const id of savedIds) expect(id).toMatch(/^[a-f0-9-]{36}$/);
  });

  it("saves 500 transfers with maximum-length Chinese text under 1.6 MB in one PATCH", async () => {
    const transfers = Array.from({ length: 500 }, (_, index) => ({
      date: "2025-05-01", direction: "in", alsoInPartV: false, fairMarketValueCents: 111_00,
      description: String.fromCodePoint(0x4e00 + index).repeat(333) + "A", valuationMethod: "估".repeat(333) + "B",
    }));
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: transfers }];
    const resumed = await loadDraft();
    const description = "資".repeat(333) + "C";
    typeDuringRender((props) => props.value === transfers[0].description, description);
    const step = renderStep("transactions", resumed);
    const add = hostProps("button").find(({ children }) => children === "Add another non-cash transfer");
    expect(add?.disabled).toBe(true);
    expect(step.html).toContain("You can add up to 500 non-cash transfers per year.");
    expect(step.html).not.toContain(NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe("PATCH");
    const body = String(vi.mocked(fetch).mock.calls[0][1]?.body);
    expect(Buffer.byteLength(body)).toBeLessThan(1_600_000);
    const expected = transfers.map((row, index) => ({
      ...row, id: `legacy:2025:nonCashTransfers:${index}`, ...(index === 0 ? { description } : {}),
    }));
    expect(JSON.parse(body).yearData[0].nonCashTransfers).toEqual(expected);
    expect(row.yearData[0].nonCashTransfers).toEqual(expected);
  });

  it("preserves legacy transfer text on load and when another row is edited", async () => {
    const transfer = {
      date: "2025-05-01", direction: "in", alsoInPartV: false, fairMarketValueCents: 111_00,
      description: "設".repeat(25_000), valuationMethod: "Broker statement".repeat(300),
    };
    const other = { ...transfer, description: "Other shares", valuationMethod: "Market quote" };
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [transfer, other] }];
    const resumed = await loadDraft();
    typeDuringRender((props) => props.value === other.description, "Other assets");
    const step = renderStep("transactions", resumed);
    expect(hostProps("input").find(({ value }) => value === transfer.description)?.value).toBe(transfer.description);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].nonCashTransfers).toEqual([
      { ...transfer, id: "legacy:2025:nonCashTransfers:0" },
      { ...other, id: "legacy:2025:nonCashTransfers:1", description: "Other assets" },
    ]);
  });

  it("clips newly submitted long transfer text in PATCH and flags both fields", async () => {
    const description = "設".repeat(333);
    const valuationMethod = "a".repeat(997);
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, nonCashTransfers: [{
        description: description + "😀".repeat(25_000), valuationMethod: valuationMethod + "😀",
      }] }] }),
    }), params);
    expect(res.status).toBe(200);
    expect((await res.json()).warnings).toContainEqual({
      field: "yearData.2025.nonCashTransfers", message: NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE,
    });
    expect(row.yearData[0].nonCashTransfers).toEqual([{
      id: expect.any(String), description, valuationMethod, textTruncated: true, textTruncatedFields: ["description", "valuationMethod"],
    }]);
  });

  it("derives flags on new rows from clipping and ignores posted truncation flags alone", async () => {
    const description = "設".repeat(333);
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, nonCashTransfers: [
        { description: description + "😀", textTruncatedFields: ["valuationMethod"] },
        { description: "Other", textTruncated: true, textTruncatedFields: [], fairMarketValueTruncated: true },
        { description: "Equipment", textTruncated: false, textTruncatedFields: ["description"] },
      ], reportableTransactions: [{ amountInput: "20", amountCents: 2000, amountInputTruncated: true, originalAmountInputTruncated: true }] }] }),
    }), params);
    expect(res.status).toBe(200);
    expect(row.yearData[0].nonCashTransfers).toEqual([
      { id: expect.any(String), description, textTruncated: true, textTruncatedFields: ["description"] },
      { id: expect.any(String), description: "Other" },
      { id: expect.any(String), description: "Equipment" },
    ]);
    expect(row.yearData[0].reportableTransactions).toEqual([
      { id: expect.any(String), date: "", description: "", category: "other", amountInput: "20", amountCents: 2000 },
    ]);
    vi.useRealTimers();
    const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
    const { warnings } = await runPreflight(pkg.record, pkg.bytes);
    expect(warnings).toContainEqual({ id: "W48", message: "Tax year 2025, non-cash transfer row 1: Transfer text was shortened." });
  }, 20_000);

  it.each(["onPaste", "onDrop", "onChange"] as const)("keeps the staff warning for transfer text clipped by %s until that field is edited", async (event) => {
    const transfer = {
      date: "2025-05-01", direction: "in", alsoInPartV: false, fairMarketValueCents: 111_00,
      description: "Shares", valuationMethod: "Broker statement",
    };
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [
      { ...transfer, description: "Other", valuationMethod: "Other valuation" }, transfer,
    ] }];
    const reload = loadDraft;
    const clipped = "設".repeat(333);
    const oversized = clipped + "😀";
    const preventDefault = vi.fn();
    harness.renderActions.push((props) => {
      if (props.value !== transfer.description || typeof props[event] !== "function") return false;
      expect(props.maxLength).toBeUndefined();
      props[event]({
        target: { value: oversized },
        currentTarget: { value: transfer.description, selectionStart: 0, selectionEnd: transfer.description.length },
        clipboardData: { getData: () => oversized },
        dataTransfer: { getData: () => oversized },
        preventDefault,
      });
      return true;
    });
    const step = renderStep("transactions", await reload());
    expect(step.html).toContain(NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE);
    if (event !== "onChange") expect(preventDefault).toHaveBeenCalledOnce();
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].nonCashTransfers).toMatchObject([
      { description: "Other" }, { description: clipped, textTruncated: true },
    ]);
    const message = "Tax year 2025, non-cash transfer row 2: Transfer text was shortened.";
    typeDuringRender((props) => props.value === transfer.valuationMethod, "Market quote");
    expect(await renderStep("transactions", await reload()).ref.current!.saveCurrentStep()).toBe(true);
    expect(filingToPackageInput(row).intakeWarnings).toContain(message);
    if (event === "onPaste") {
      vi.useRealTimers();
      const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
      expect((await runPreflight(pkg.record, pkg.bytes)).warnings).toContainEqual({ id: "W48", message });
    }
    typeDuringRender((props) => props.value === clipped, "Edited description");
    expect(await renderStep("transactions", await reload()).ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].nonCashTransfers).toEqual([
      { ...transfer, id: "legacy:2025:nonCashTransfers:0", description: "Other", valuationMethod: "Other valuation" },
      { ...transfer, id: "legacy:2025:nonCashTransfers:1", description: "Edited description", valuationMethod: "Market quote" },
    ]);
    expect(filingToPackageInput(row).intakeWarnings).not.toContain(message);
  });

  it("preselects and saves the last completed year on a new draft", async () => {
    row.taxYears = [];
    const years = renderStep("years", { ...initial, taxYears: [] });
    expect(hostProps("input").filter((input) => input.type === "checkbox" && input.checked)).toHaveLength(1);
    await submitForm();
    expect(row.taxYears).toEqual([2025]);
    expect(years.onStepChange).toHaveBeenCalled();
  });

  it.each([
    ["ordered together while a closing LLC has no date", true, [2025, 2026]],
    ["replaced by the pre-order for an open LLC", false, [2026]],
  ])("keeps finished years %s", async (_label, isFinalReturn, saved) => {
    const years = renderStep("years", { ...initial, taxYears: [2025], llcDateIncorporated: "2025-02-01T00:00:00.000Z", isFinalReturn, dissolvedAt: null });
    const unticked = hostProps("input").filter((input) => input.type === "checkbox" && input.className === "sr-only" && !input.checked);
    expect(unticked).toHaveLength(1); // 2026
    expect(years.html.includes("separate pre-order")).toBe(!isFinalReturn);
    unticked[0].onChange!({ target: { checked: true } } as ChangeEvent<HTMLInputElement>);
    await submitForm();
    expect(row.taxYears).toEqual(saved);
  });

  it("does not say a pre-order is prepared right after payment", () => {
    const sidebarText = "We prepare your package after you submit your final figures.";
    const html = renderV3("review", { ...initial, taxYears: [2026] });
    expect(html).toContain(sidebarText);
    expect(html).toContain("Confirm details. We prepare the forms after you submit your final figures.");
    expect(html).not.toMatch(/After payment, we prepare|we generate the forms/);
    const normal = renderV3("review", { ...initial, taxYears: [2025] });
    expect(normal).toContain("After payment, we prepare your package.");
    expect(normal).not.toContain(sidebarText);
  });

  it.each([
    ["held pre-order", { taxYears: [2026], prepaidTaxYear: 2026 }],
    ["open pre-order", { taxYears: [2025], prepaidTaxYear: 2025 }],
    ["$99 draft", { taxYears: [2025], prepaidTaxYear: 2025, prepaidSourceFilingId: "source1" }],
  ])("never asks for payment on a paid draft: %s", (_label, change) => {
    const html = renderV3("review", { ...initial, ...change, prepaidPaymentRef: "pi_1", prepaidAmountCents: 9900 });
    expect(html).toContain("Review &amp; submit");
    expect(html).toContain("You have already paid. Confirm details and submit.");
    expect(html).toContain("You have already paid. After you submit, we prepare your package.");
    expect(html).not.toMatch(/Review &amp; pay|Confirm details, pay|After payment|before payment|This is a pre-order|Pay \$/);
  });

  it("remembers when the customer clears the initial year before the first save", async () => {
    row.taxYears = [];
    renderStep("years", { ...initial, taxYears: [] });
    const checked = hostProps("input").find((input) => input.type === "checkbox" && input.checked);
    checked!.onChange!({ target: { checked: false } } as ChangeEvent<HTMLInputElement>);
    await submitForm();
    expect(row.validationIssuesJson).toMatchObject({ customerDraft: { taxYearsCleared: true } });
  });

  it("flushes edits made during a pending save before Next advances", async () => {
    const { ref, onStepChange } = renderStep("entity");
    const fetchDraft = vi.mocked(fetch).getMockImplementation()!;
    let finishFirstSave!: () => void;
    const pending = new Promise<void>((resolve) => { finishFirstSave = resolve; });
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      await pending;
      return fetchDraft(url, init);
    });
    await typeInField("llcZip", "82x-first");
    const saving = ref.current!.saveCurrentStep();
    await typeInField("llcZip", "82x-latest");
    const next = submitForm();
    expect(onStepChange).not.toHaveBeenCalled();
    finishFirstSave();
    await next;
    expect(await saving).toBe(true);
    expect(row.llcZip).toBe("82x-latest");
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)).llcZip))
      .toEqual(["82x-first", "82x-latest"]);
    expect(onStepChange).toHaveBeenCalledWith("owner");
  });

  it("saves the exact current Review email before Stripe even when it is invalid", async () => {
    harness.typeReviewEmail = " typed@ ";
    renderStep("review");
    const pay = hostProps("button").find((props) => props["aria-busy"] === false);
    await pay!.onClick!({} as MouseEvent<HTMLButtonElement>);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url).filter((url) => !String(url).endsWith("/documents")))
      .toEqual(["/api/filings/filing_1", "/api/checkout"]);
    expect(row.validationIssuesJson).toMatchObject({ customerDraft: { reviewEmail: " typed@ " } });
    expect(harness.stripeCreate).toHaveBeenCalledOnce();
    expect(harness.stripeCreate.mock.calls[0][0]).not.toHaveProperty("customer_email");
    expect(harness.bind).not.toHaveBeenCalled();
  });

  it("shows saved problems on Review and marks filled steps for checking on the sidebar", async () => {
    row.yearData = [structuredClone(savedLoanYear)];
    const longNote = "x".repeat(RCS_TEXT_MAX + 5);
    const response = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, otherTransactionsNote: longNote }] }),
    }), params);
    expect(response.status).toBe(200);
    expect(row.yearData[0].otherTransactionsNote).toHaveLength(RCS_TEXT_MAX);
    const review = { ...await response.json(), email: initial.email } as Draft;
    harness.pageStep = "review";
    harness.followPageNavigation = true;
    const html = mount(<FilingWizardV3 filing={review} saveForLater={{ kind: "anonymous", label: "Save for later" }} />);
    const sidebar = capturedElements().find(([type]) => type === Sidebar)?.[1] as ComponentProps<typeof Sidebar>;
    expect(sidebar.statuses).toMatchObject({ entity: "check", transactions: "check" });
    expect(html).toContain("Please check these answers");
    expect(html).toContain("ZIP code");
    expect(html).toContain("This answer was shortened to 20,000 characters.");
  });

  it("opens the edit page and preserves every stored year answer through every step and Save and exit", async () => {
    const savedYear = {
      taxYear: 2025,
      totalAssetsYearEnd: "1800.25",
      contributions: "700",
      distributions: "250",
      otherTransactionsNote: "Consulting billed to the LLC",
      noReportableTransactions: false,
      reportableTransactions: [{ date: "2025-07-08", description: "Owner wire", category: "contribution", amountCents: 70000 }],
      nonCashTransfers: [{ date: "2025-05-01", direction: "in", description: "Office monitor", fairMarketValueCents: 10000, valuationMethod: "Receipt", alsoInPartV: false }],
      ownerPaidCosts: [{ category: "registered_agent", date: "2025-08-15", amountCents: 6000, note: "Annual renewal" }],
      zeroConfirmations: { loansFromOwner: true, loansToOwner: false },
      rcsWhyMissed: "I received incorrect advice from my former accountant.",
      rcsWhyMissedRaw: "I received incorrect advice.\n\nI corrected the error immediately.",
      rcsWhenLearned: "In July 2026",
      rcsNoIrsNoticeConfirmed: true,
    };
    row.yearData = [structuredClone(savedYear)];
    row.extensionFiled = "no";
    row.userId = "user_1";
    row.user = { email: "account@example.test" };
    harness.currentUser.mockResolvedValue({ id: row.userId });

    const page = await EditFilingPage(params);
    const wizard = capturedElements().find(([type]) => type === FilingWizardV3)?.[1] as ComponentProps<typeof FilingWizardV3>;
    expect(wizard.filing.yearData).toEqual([{
      ...savedYear,
      reportableTransactions: [{ ...savedYear.reportableTransactions[0], id: "legacy:2025:reportableTransactions:0" }],
      nonCashTransfers: [{ ...savedYear.nonCashTransfers[0], id: "legacy:2025:nonCashTransfers:0" }],
    }]);
    function renderPage() {
      harness.followPageNavigation = true;
      return mount(page);
    }
    renderPage();
    for (const next of ["preflight", "entity", "owner", "years", "rcs", "transactions", "review"] as const) {
      const sidebar = capturedElements().find(([type]) => type === Sidebar)?.[1] as ComponentProps<typeof Sidebar>;
      expect(sidebar.steps.some((step) => step.key === next)).toBe(true);
      expect(sidebar.statuses["preflight" as StepKey]).toBe("complete");
      await sidebar.onJump(next as StepKey);
      expect(harness.pageStep).toBe(next);
      renderPage();
    }
    const save = hostProps("button").find((props) => Array.isArray(props.children) && props.children.includes("Save and exit"));
    expect(save?.onClick).toBeDefined();
    await save!.onClick!({} as MouseEvent<HTMLButtonElement>);
    expect(harness.push).toHaveBeenCalledWith("/dashboard");
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toEqual([]);
    expect(harness.yearUpsert).not.toHaveBeenCalled();
    expect(row.yearData).toEqual([savedYear]);
  });

  it("omits reopened row flags on consecutive PATCHes while the server retains them by row ID", async () => {
    const unusableId = "x".repeat(101);
    const transfer = {
      id: unusableId, date: "2025-05-01", direction: "in", description: "Equipment",
      fairMarketValueCents: null, fairMarketValueInput: "20 ", fairMarketValueTruncated: true,
      valuationMethod: "Broker statement", alsoInPartV: false,
      textTruncated: true, textTruncatedFields: ["valuationMethod"],
    };
    const txn = {
      id: unusableId, date: "2025-05-02", description: "Capital", category: "contribution",
      amountCents: null, amountInput: "20 ", amountInputTruncated: true,
      originalAmountInput: "100 ", originalAmountInputTruncated: true,
      textTruncated: true, textTruncatedFields: ["description"],
    };
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [transfer], reportableTransactions: [txn] }];
    const step = renderStep("transactions", await loadDraft());
    const edit = (from: string, value: string) => hostProps("input").find((input) => input.value === from)!
      .onChange!({ target: { value } } as ChangeEvent<HTMLInputElement>);
    edit(transfer.description, "Office equipment");
    edit(txn.date, "2025-05-03");
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    const [savedTransfer] = row.yearData[0].nonCashTransfers as (typeof transfer)[];
    const [savedTxn] = row.yearData[0].reportableTransactions as (typeof txn)[];
    expect(savedTransfer.id).not.toBe(unusableId);
    expect(savedTxn.id).not.toBe(unusableId);

    edit(transfer.description, "Office and computer equipment");
    edit(txn.date, "2025-05-04");
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, request] of vi.mocked(fetch).mock.calls) {
      expect(request?.method).toBe("PATCH");
      const [{ reportableTransactions, nonCashTransfers }] = JSON.parse(String(request?.body)).yearData;
      expect(reportableTransactions).toHaveLength(1);
      expect(nonCashTransfers).toHaveLength(1);
      for (const outgoingRow of [...reportableTransactions, ...nonCashTransfers]) {
        for (const flag of ["textTruncated", "textTruncatedFields", "amountInputTruncated", "originalAmountInputTruncated", "fairMarketValueTruncated"]) {
          expect(outgoingRow).not.toHaveProperty(flag);
        }
      }
    }
    expect(row.yearData[0].nonCashTransfers).toMatchObject([{
      ...transfer, id: savedTransfer.id, description: "Office and computer equipment",
    }]);
    expect(row.yearData[0].reportableTransactions).toEqual([{
      ...txn, id: savedTxn.id, date: "2025-05-04", rule: "Saved transaction",
    }]);
    expect(step.onStepChange).not.toHaveBeenCalled();

    vi.useRealTimers();
    const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
    expect((await runPreflight(pkg.record, pkg.bytes)).warnings).toEqual(expect.arrayContaining([
      { id: "W48", message: "Tax year 2025: A transaction amount was shortened. Confirm the amount in USD." },
      { id: "W48", message: expect.stringContaining("Confirm the fair market value in USD.") },
    ]));
  });

  it("keeps a Part V PATCH just under 2 MiB within the limit after reopening", async () => {
    const reportableTransactions = Array.from({ length: 350 }, (_, index) => ({
      id: `txn-${String(index).padStart(3, "0")}`, date: "2025-05-02", category: "contribution",
      description: "x".repeat(2001), counterparty: "", amountCents: null, amountMissing: true, rule: "Saved transaction",
    }));
    const body = () => JSON.stringify({ yearData: [{ taxYear: 2025, replaceReportableTransactions: true, reportableTransactions }] });
    // Each replacement of an ASCII character with 資 adds two UTF-8 bytes.
    const room = MAX_INTAKE_PATCH_BYTES - 1024 - Buffer.byteLength(body());
    const wideCharacters = Math.floor(room / (2 * reportableTransactions.length));
    for (const transaction of reportableTransactions) {
      transaction.description = "資".repeat(wideCharacters).padEnd(2001, "x");
    }
    const firstBody = body();
    expect(Buffer.byteLength(firstBody)).toBeGreaterThan(MAX_INTAKE_PATCH_BYTES - 2048);
    expect(Buffer.byteLength(firstBody)).toBeLessThan(MAX_INTAKE_PATCH_BYTES);
    expect((await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: firstBody,
    }), params)).status).toBe(200);
    expect((row.yearData[0].reportableTransactions as unknown[])[0]).toMatchObject({
      textTruncated: true, textTruncatedFields: ["description"],
    });

    typeDuringRender((props) => props.type === "date" && props.value === "2025-05-02", "2025-05-03");
    const reopened = renderStep("transactions", await loadDraft());
    expect(harness.renderActions).toEqual([]);
    expect(await reopened.ref.current!.saveCurrentStep()).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    const reopenedBody = String(vi.mocked(fetch).mock.calls[0][1]?.body);
    expect(Buffer.byteLength(reopenedBody)).toBeLessThan(MAX_INTAKE_PATCH_BYTES);
    expect(JSON.parse(reopenedBody).yearData[0].reportableTransactions).toHaveLength(reportableTransactions.length);
    expect(row.yearData[0].reportableTransactions).toHaveLength(reportableTransactions.length);
  });

  it("adopts the saved IDs while keeping an in-flight description edit and the shortened amount warning", async () => {
    const transfer = {
      id: "x".repeat(101), date: "2025-05-01", direction: "in", description: "Equipment",
      fairMarketValueCents: 2000, valuationMethod: "Broker statement", alsoInPartV: false,
    };
    const other = {
      ...transfer, id: "y".repeat(101), description: "Shares",
      fairMarketValueCents: null, fairMarketValueInput: "20 ", fairMarketValueTruncated: true,
    };
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [transfer, other] }];
    expect(filingCompletionIssues(row, [{ ...savedLoanYear, nonCashTransfers: [transfer] }]))
      .not.toContain("yearData.2025.nonCashTransfers");
    const step = renderStep("transactions", await loadDraft());
    const fetchDraft = vi.mocked(fetch).getMockImplementation()!;
    let finishFirstSave!: () => void;
    const pending = new Promise<void>((resolve) => { finishFirstSave = resolve; });
    let firstSavedRows: { id: string }[] = [];
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      await pending;
      const response = await fetchDraft(url, init);
      firstSavedRows = row.yearData[0].nonCashTransfers as { id: string }[];
      return response;
    });
    const edit = (from: string, value: string) => hostProps("input").find((input) => input.value === from)!
      .onChange!({ target: { value } } as ChangeEvent<HTMLInputElement>);
    edit(transfer.description, "Office equipment");
    const saving = step.ref.current!.saveCurrentStep();
    edit(other.description, "Company shares");
    finishFirstSave();
    expect(await saving).toBe(true);

    expect(fetch).toHaveBeenCalledTimes(2);
    const secondPatch = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)).yearData[0];
    expect(secondPatch.nonCashTransfers).toMatchObject([
      { id: firstSavedRows[0].id, description: "Office equipment" },
      { id: firstSavedRows[1].id, description: "Company shares" },
    ]);
    expect(firstSavedRows[1].id).not.toBe(other.id);
    expect(row.yearData[0].nonCashTransfers).toMatchObject([
      { description: "Office equipment" }, { ...other, id: firstSavedRows[1].id, description: "Company shares" },
    ]);
    vi.useRealTimers();
    const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
    expect((await runPreflight(pkg.record, pkg.bytes)).warnings).toContainEqual({
      id: "W48", message: expect.stringContaining("Confirm the fair market value in USD."),
    });
  });

  it("round-trips legacy row IDs, text, flags and W48 through the customer edit loader and PATCH", async () => {
    const transfer = {
      date: "2025-05-01", direction: "in", description: "Shares", valuationMethod: "Broker statement",
      fairMarketValueCents: null, fairMarketValueInput: "20 ", fairMarketValueTruncated: true, textTruncated: true,
    };
    const txn = {
      date: "2025-05-02", description: "Equipment", category: "contribution", amountCents: null,
      amountInput: "20 ", amountInputTruncated: true, originalAmountInput: "100 ", originalAmountInputTruncated: true,
    };
    row.yearData = [{ ...savedLoanYear, nonCashTransfers: [transfer], reportableTransactions: [txn] }];
    vi.useRealTimers();
    const w48s = async () => {
      const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
      return (await runPreflight(pkg.record, pkg.bytes)).warnings.filter(({ id }) => id === "W48");
    };
    const legacyW48 = await w48s();
    const shortenedText = { id: "W48", message: "Tax year 2025, non-cash transfer row 1: Transfer text was shortened." };
    expect(legacyW48).toContainEqual(shortenedText);
    expect(legacyW48).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.stringContaining("A transaction amount was shortened") }),
      expect.objectContaining({ message: expect.stringContaining("Confirm the fair market value in USD.") }),
    ]));

    await EditFilingPage(params);
    const { filing } = capturedElements().find(([type]) => type === FilingWizardV3)?.[1] as ComponentProps<typeof FilingWizardV3>;
    const loaded = filing.yearData![0];
    const savedTransfer = { ...transfer, id: "legacy:2025:nonCashTransfers:0" };
    const savedTxn = { ...txn, id: "legacy:2025:reportableTransactions:0" };
    expect(loaded.nonCashTransfers).toEqual([savedTransfer]);
    expect(loaded.reportableTransactions).toEqual([savedTxn]);
    const save = (nonCashTransfers: unknown, reportableTransactions?: unknown) => PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, nonCashTransfers, reportableTransactions }] }),
    }), params);
    expect((await save(loaded.nonCashTransfers, loaded.reportableTransactions)).status).toBe(200);
    expect(row.yearData[0].nonCashTransfers).toEqual([savedTransfer]);
    expect(row.yearData[0].reportableTransactions).toEqual([savedTxn]);
    expect(await w48s()).toEqual(legacyW48);

    const spaced = { ...savedTransfer, valuationMethod: "Broker statement " };
    expect((await save([spaced])).status).toBe(200);
    expect(row.yearData[0].nonCashTransfers).toEqual([spaced]);
    expect(filingToPackageInput(row).intakeWarnings).toContain(shortenedText.message);

    expect((await save([{ ...spaced, valuationMethod: "Market quote" }])).status).toBe(200);
    const { textTruncated: _legacyFlag, ...corrected } = savedTransfer;
    expect(row.yearData[0].nonCashTransfers).toEqual([{ ...corrected, valuationMethod: "Market quote" }]);
    expect(await w48s()).toEqual(legacyW48.filter(({ message }) => message !== shortenedText.message));
  }, 25_000);

  it.each([" typed@ ", "typed@example.test", ""])("saves Review email %j and prefills the account email on resume", async (email) => {
    const bound = { ...initial, email: "account@example.test" };
    row.email = bound.email;
    row.userId = "user_1";
    row.user = { email: bound.email };
    harness.typeReviewEmail = email;
    const review = renderStep("review", bound);
    expect(await review.ref.current!.saveCurrentStep()).toBe(true);
    expect(row).toMatchObject({
      userId: "user_1",
      validationIssuesJson: { customerDraft: { reviewEmail: email } },
    });
    expect(harness.bind).not.toHaveBeenCalled();
    expect(await review.ref.current!.saveCurrentStep()).toBe(true);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);

    harness.pageStep = "review";
    harness.followPageNavigation = true;
    mount(await EditFilingPage(params));
    expect(hostProps("input").find((props) => props.type === "email")?.value).toBe(bound.email);
  });

  it("advances with a bad ZIP, bad NAICS and missing 7004, then resumes and opens Stripe with an invalid email", async () => {
    const entity = renderStep("entity", { ...initial, llcZip: "", llcBusinessCode: "" });
    await typeInField("llcZip", "82x");
    const naics = hostProps("input").find((props) => props.role === "combobox")!;
    naics.onChange!({ target: { value: "bad code" } } as ChangeEvent<HTMLInputElement>);
    await submitForm();
    expect(entity.onStepChange).toHaveBeenCalledWith("owner");
    expect(row).toMatchObject({ llcZip: "82x", llcBusinessCode: "bad code" });

    const owner = renderStep("owner");
    expect(await owner.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.ownerAddressPostal).toBe("");

    const years = renderStep("years");
    expect(years.html).toContain("Did you file Form 7004");
    await submitForm();
    expect(years.onStepChange).toHaveBeenCalledWith("rcs");
    expect(row.extensionFiled).toBeNull();

    const saved = await GET(new Request("https://example.test/api/filings/filing_1"), params);
    const resumed = (await saved.json()) as Draft;
    expect(resumed).toMatchObject({ llcZip: "82x", llcBusinessCode: "bad code" });
    expect(await renderStep("entity", resumed).ref.current!.saveCurrentStep()).toBe(true);
    expect(row.llcZip).toBe("82x");
    expect(renderStep("entity", resumed).html).toContain('value="bad code"');
    renderStep("review", resumed);
    const pay = hostProps("button").find((props) => props["aria-busy"] === false);
    expect(pay?.onClick).toBeDefined();
    await pay!.onClick!({} as MouseEvent<HTMLButtonElement>);
    expect(harness.stripeCreate).toHaveBeenCalledOnce();
    expect(harness.stripeCreate.mock.calls[0][0]).not.toHaveProperty("customer_email");
    expect(harness.bind).not.toHaveBeenCalled();
    expect(harness.push).toHaveBeenCalledWith(responseUrl);
  });

  it("creates a Stripe session without binding an email that is missing its domain", async () => {
    const response = await checkout(new Request("https://example.test/api/checkout", {
      method: "POST", body: JSON.stringify({ filingId: initial.id, email: " Missing-Domain@ " }),
    }));
    expect(response.status).toBe(200);
    expect(harness.userUpsert).not.toHaveBeenCalled();
    expect(harness.stripeCreate).toHaveBeenCalledWith(expect.objectContaining({
      metadata: { filingId: initial.id },
    }), expect.anything());
    expect(harness.stripeCreate.mock.calls[0][0]).not.toHaveProperty("customer_email");
  });

  it("prefills a valid normalized email in Stripe and binds an unbound filing", async () => {
    const response = await checkout(new Request("https://example.test/api/checkout", {
      method: "POST", body: JSON.stringify({ filingId: initial.id, email: " Owner@Example.com " }),
    }));
    expect(response.status).toBe(200);
    expect(harness.userUpsert).toHaveBeenCalledWith({
      where: { email: "owner@example.com" }, update: {}, create: { email: "owner@example.com" },
    });
    expect(row.userId).toBe("user_1");
    expect(harness.stripeCreate.mock.calls[0][0]).toMatchObject({
      customer_email: "owner@example.com", metadata: { userId: "user_1" },
    });
  });

  it.each([false, true])("uses the Review email in Stripe while keeping the owner (concurrent binding: %s)", async (concurrent) => {
    if (concurrent) {
      harness.userUpsert.mockImplementationOnce(async () => {
        row.userId = "saved_owner";
        return { id: "receipt_user" };
      });
    } else {
      row.userId = "saved_owner";
    }
    const response = await checkout(new Request("https://example.test/api/checkout", {
      method: "POST", body: JSON.stringify({ filingId: initial.id, email: "receipt@example.com" }),
    }));
    expect(response.status).toBe(200);
    expect(row.userId).toBe("saved_owner");
    expect(harness.userUpsert).toHaveBeenCalledTimes(concurrent ? 1 : 0);
    expect(harness.stripeCreate.mock.calls[0][0]).toMatchObject({
      customer_email: "receipt@example.com", metadata: { userId: "saved_owner" },
    });
  });

  it.each(["a".repeat(255) + "@example.test", "owner\0@example.test"])("leaves unsafe receipt addresses for Stripe to collect", async (email) => {
    const response = await checkout(new Request("https://example.test/api/checkout", {
      method: "POST", body: JSON.stringify({ filingId: initial.id, email }),
    }));
    expect(response.status).toBe(200);
    expect(harness.userUpsert).not.toHaveBeenCalled();
    expect(harness.stripeCreate.mock.calls[0][0]).not.toHaveProperty("customer_email");
  });

  it("saves a cleared year selection, keeps it empty on resume and reaches Stripe with a warning", async () => {
    const cleared = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ taxYears: [] }),
    }), params);
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({ warnings: [{ field: "taxYears", message: "Select at least one year" }] });
    const resumed = await loadDraft();
    const years = renderStep("years", resumed);
    expect(await years.ref.current!.saveCurrentStep()).toBe(true);
    await submitForm();
    expect(years.onStepChange).toHaveBeenCalledWith("transactions");
    expect(row.taxYears).toEqual([]);
    const response = await checkout(new Request("https://example.test/api/checkout", {
      method: "POST", body: JSON.stringify({ filingId: initial.id, email: "" }),
    }));
    expect(await response.json()).toMatchObject({ url: responseUrl, warnings: expect.arrayContaining(["taxYears"]) });
    expect(harness.stripeCreate).toHaveBeenCalledOnce();
  });

  it.each([2025, 2024])("keeps the Form 7004 through a cleared selection and checks its year when selecting %i", async (selectedYear) => {
    const extension = {
      extensionFiled: "yes", extensionTransmittedAt: "2026-04-10",
      extensionMethod: "fax", extensionDestination: "ogden", extensionProofKey: "extension-proof.pdf",
    };
    Object.assign(row, extension);
    renderStep("years", await loadDraft());
    const checked = hostProps("input").find((input) => input.type === "checkbox" && input.checked);
    checked!.onChange!({ target: { checked: false } } as ChangeEvent<HTMLInputElement>);
    await submitForm();
    expect(row).toMatchObject({ ...extension, taxYears: [] });

    const resumed = await loadDraft();
    renderStep("years", resumed);
    const label = hostProps("label").find(({ children }) => Array.isArray(children) && children.includes(selectedYear));
    const year = (label!.children as React.JSX.Element[])[0];
    year.props.onChange({ target: { checked: true } });
    await submitForm();
    expect(row.taxYears).toEqual([selectedYear]);
    if (selectedYear === 2025) {
      expect(row).toMatchObject(extension);
      renderStep("years", await loadDraft());
      expect(hostProps("input")).toContainEqual(expect.objectContaining({ name: "extensionFiled", value: "yes", checked: true }));
    } else {
      expect(row).toMatchObject({
        extensionFiled: null, extensionTransmittedAt: null, extensionMethod: null,
        extensionDestination: null, extensionProofKey: null,
      });
    }
  });

  it("saves pending Form 7004 edits before suspending the answer for a cleared selection", async () => {
    Object.assign(row, {
      extensionFiled: "yes", extensionTransmittedAt: "2026-04-10",
      extensionMethod: "fax", extensionDestination: "ogden",
    });
    typeDuringRender((props) => props.type === "date" && props.value === "2026-04-10", "2026-04-11");
    renderStep("years", await loadDraft());
    expect(harness.renderActions).toEqual([]);
    const checked = hostProps("input").find((input) => input.type === "checkbox" && input.checked);
    checked!.onChange!({ target: { checked: false } } as ChangeEvent<HTMLInputElement>);
    await submitForm();
    expect(row.taxYears).toEqual([]);
    expect(draftIntakeFrom(row.validationIssuesJson).extensionAnswerYear).toBe(2025);

    renderStep("years", await loadDraft());
    const label = hostProps("label").find(({ children }) => Array.isArray(children) && children.includes(2025));
    (label!.children as React.JSX.Element[])[0].props.onChange({ target: { checked: true } });
    await submitForm();
    const resumed = await loadDraft();
    renderStep("years", resumed);
    expect(resumed.taxYears).toEqual([2025]);
    expect(hostProps("input")).toContainEqual(expect.objectContaining({ type: "date", value: "2026-04-11" }));
  });

  it.each([["Canadian", false], ["American", true]])("checks ZIPs using the normalized mailing country %s", async (llcCountry, warn) => {
    const response = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ llcCountry, llcZip: "K1A 0B1" }),
    }), params);
    expect(response.status).toBe(200);
    const stored = await response.json();
    expect(stored.llcZip).toBe("K1A 0B1");
    expect(stored.warnings.some(({ field }: { field: string }) => field === "llcZip")).toBe(warn);
    expect(filingCompletionIssues(stored, []).includes("llcZip")).toBe(warn);
    const zipOnly = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ llcZip: "M5H 2N2" }),
    }), params);
    expect((await zipOnly.json()).warnings.some(({ field }: { field: string }) => field === "llcZip")).toBe(warn);
  });

  it.each(["v1", "v3"])("%s can continue a zero-year draft from Transactions through Review to Stripe", async (version) => {
    row.taxYears = [];
    row.validationIssuesJson = { customerDraft: { taxYearsCleared: true } };
    const resumed = await loadDraft();
    const onStepChange = vi.fn();
    const transactions = version === "v3" ? renderV3("transactions", resumed) :
      mount(<FilingWizard step="transactions" filing={resumed} onStepChange={onStepChange} />);
    expect(transactions).toContain("You haven&#x27;t selected any tax years yet.");
    const proceed = hostProps("button").find(({ children }) => children === "Continue to Review");
    expect(proceed?.disabled).toBe(false);
    proceed!.onClick!({} as MouseEvent<HTMLButtonElement>);
    await vi.waitFor(() => {
      if (version === "v3") expect(harness.pageStep).toBe("review");
      else expect(onStepChange).toHaveBeenCalledWith("review");
    });
    if (version === "v3") renderV3("review", resumed);
    else renderStep("review", resumed);
    const pay = hostProps("button").find((props) => props["aria-busy"] === false);
    await pay!.onClick!({} as MouseEvent<HTMLButtonElement>);
    expect(harness.stripeCreate).toHaveBeenCalledOnce();
    expect(row.taxYears).toEqual([]);
  });

  it.each([
    { action: "Continue", complete: true },
    { action: "sidebar jump", complete: false },
    { action: "Save for later", complete: false },
  ])("persists a pending row and paste through $action, then resumes them", async ({ action, complete }) => {
    const pasted = "Owner wire\t250.00\n".padEnd(250_000, "x");
    const storedPaste = pasted.slice(0, BULK_PASTE_MAX);
    clickDuringRender((props) => props.name === "money-moved-2025", "onChange");
    clickDuringRender((props) => String(props.children).startsWith("Line items: add each payment"), "onToggle");
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Add transaction manually"));
    typeDuringRender((props) => props.placeholder === "e.g., Owner capital injection", "Owner wire draft");
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00" && props.onKeyDown !== undefined, complete ? "$1,500" : "100-200");
    if (complete) typeDuringRender((props) => props.type === "date", "2025-05-03");
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Paste from spreadsheet"));
    typeDuringRender((props) => String(props.placeholder).startsWith("Owner capital injection, 5000"), pasted);
    harness.pageStep = "transactions";
    harness.followPageNavigation = true;
    const html = mount(<FilingWizardV3 filing={initial} saveForLater={{ kind: "anonymous", label: "Save for later" }} />);
    expect(harness.renderActions).toEqual([]);
    expect(html).toContain(BULK_TRANSACTION_REMAINDER_MESSAGE);
    if (!complete) expect(html).toContain("Complete the unfinished manual transaction when you can.");

    if (action === "sidebar jump") {
      const sidebar = capturedElements().find(([type]) => type === Sidebar)?.[1] as ComponentProps<typeof Sidebar>;
      await sidebar.onJump("owner");
      expect(harness.pageStep).toBe("owner");
    } else if (action === "Continue") {
      const button = hostProps("button").find(({ children }) => children === action);
      await button!.onClick!({} as MouseEvent<HTMLButtonElement>);
      await vi.waitFor(() => expect(harness.pageStep).toBe("review"));
    } else {
      const [panel, props] = capturedElements().find(([type]) =>
        typeof type === "function" && type.name === "AnonymousSaveForLater",
      )!;
      harness.openAnonymousPanel = true;
      const saveDraft = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation((url, init) =>
        String(url).endsWith("/save-for-later") ? Promise.resolve(Response.json({ ok: true })) : saveDraft(url, init));
      const panelProps = { ...(props as object), defaultEmail: "owner@example.test" };
      mount(createElement(panel as ComponentType<typeof panelProps>, panelProps));
      await submitForm();
      expect(fetch).toHaveBeenCalledWith("/api/filings/filing_1/save-for-later", expect.objectContaining({ method: "POST" }));
    }

    const resumed = await loadDraft();
    const stored = resumed.validationIssuesJson as {
      customerDraft: { transactionDrafts: Record<"2025", unknown>; truncatedTextFields: string[] };
    };
    expect(stored.customerDraft.truncatedTextFields).toContain("yearData.2025.transactionDraft");
    expect(stored.customerDraft.transactionDrafts["2025"]).toEqual({
      moneyMoved: "yes",
      bulkPaste: storedPaste,
      bulkPasteTruncated: true,
      manualTotals: { contributions: false, distributions: false },
      ...(complete ? {} : { manualEntry: { date: "", description: "Owner wire draft", category: "contribution", amountUsd: "100-200" } }),
    });
    expect(resumed.yearData[0].reportableTransactions).toEqual(complete
      ? [expect.objectContaining({ id: expect.stringMatching(/^[a-f0-9-]{36}$/), description: "Owner wire draft", date: "2025-05-03", amountCents: 150000 })] : []);
    const restored = renderStep("transactions", resumed);
    expect(hostProps("textarea").some(({ value }) => value === storedPaste)).toBe(true);
    if (complete) expect(restored.html).toContain("Owner wire draft");
    else expect(hostProps("input").some(({ value }) => value === "100-200")).toBe(true);
    expect(await restored.ref.current!.saveCurrentStep()).toBe(true);
    expect(harness.yearUpsert).toHaveBeenCalledOnce();
  });

  it("promotes the open row without randomUUID and keeps the saved $5,000 annual total", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    row.yearData = [{ ...savedLoanYear, contributions: "5000", reportableTransactions: [] }];
    const resumed = await loadDraft();
    clickDuringRender((props) => String(props.children).startsWith("Line items: add each payment"), "onToggle");
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Add transaction manually"));
    typeDuringRender((props) => props.placeholder === "e.g., Owner capital injection", "Owner wire");
    typeDuringRender((props) => props.inputMode === "decimal" && props.onKeyDown !== undefined, "500");
    typeDuringRender((props) => props.type === "date", "2025-05-03");
    const step = renderStep("transactions", resumed);
    expect(harness.renderActions).toEqual([]);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    const patch = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).yearData[0];
    const id = patch.reportableTransactions[0].id;
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(row.yearData[0]).toMatchObject({
      contributions: 5000,
      reportableTransactions: [{ id, category: "contribution", amountCents: 50_000 }],
    });
    expect(row.validationIssuesJson).toMatchObject({
      customerDraft: { transactionDrafts: { "2025": { manualTotals: { contributions: true } } } },
    });
  });

  it("promotes a reopened complete manual entry in one PATCH and continues after an unrelated edit", async () => {
    const manualEntry = { description: "Owner wire", amountUsd: "500", category: "contribution", date: "2025-05-03" };
    row.yearData = [{ ...savedLoanYear, reportableTransactions: [] }];
    row.validationIssuesJson = { customerDraft: { transactionDrafts: { 2025: { moneyMoved: "yes", manualEntry } } } };
    harness.changeInput = { from: 1800.25, to: "2550.42" };
    const step = renderStep("transactions", await loadDraft());
    const fetchDraft = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce((url, init) => {
      // Fail the request if it omits the row so a save-loop regression ends the test.
      expect(JSON.parse(String(init?.body)).yearData[0]).toMatchObject({
        annualAmountInputs: { totalAssetsYearEnd: "2550.42" },
        reportableTransactions: [{ description: manualEntry.description, amountCents: 50_000 }],
      });
      return fetchDraft(url, init);
    });
    const proceed = hostProps("button").find(({ children }) => children === "Continue");
    proceed!.onClick!({} as MouseEvent<HTMLButtonElement>);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(step.onStepChange).toHaveBeenCalledWith("review");
    expect(row.yearData[0].reportableTransactions).toMatchObject([{ description: manualEntry.description, amountCents: 50_000 }]);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]?.manualEntry).toBeUndefined();
  });

  it("warns staff when an unrelated edit promotes a reopened manual entry with shortened text", async () => {
    const description = "Owner wire".padEnd(5000, "x");
    const manualEntry = { description, amountUsd: "500", category: "contribution", date: "2025-05-03" };
    row.yearData = [{ ...savedLoanYear, reportableTransactions: [] }];
    row.validationIssuesJson = { customerDraft: { transactionDrafts: { 2025: { moneyMoved: "yes", manualEntry } } } };
    harness.changeInput = { from: 1800.25, to: "2550.42" };
    const step = renderStep("transactions", await loadDraft());
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0]).toMatchObject({
      totalAssetsYearEnd: 2550.42,
      reportableTransactions: [{ description: description.slice(0, 2000), textTruncated: true, textTruncatedFields: ["description"] }],
    });
    vi.useRealTimers();
    const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
    expect((await runPreflight(pkg.record, pkg.bytes)).warnings).toContainEqual({
      id: "W48", message: "Tax year 2025, Part V row 1: Transaction text was shortened.",
    });
  });

  it("assigns IDs before saving a loan, manual transaction and non-cash transfer without randomUUID", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    row.yearData = [{ ...savedLoanYear, reportableTransactions: [] }];
    const resumed = await loadDraft();
    clickDuringRender((props) => props.name === "money-moved-2025", "onChange");
    clickDuringRender((props) => String(props.children).startsWith("Line items: add each payment"), "onToggle");
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Add transaction manually"));
    typeDuringRender((props) => props.placeholder === "e.g., Owner capital injection", "Manual wire");
    clickDuringRender((props) => props.children === "Add to list" && !props.disabled);
    clickDuringRender((props) => props.children === "Any loans between you and the LLC?", "onToggle");
    typeDuringRender((props) => props.placeholder === "0.00" && props.className === "mt-1", "300");
    clickDuringRender((props) => props.name === "non-cash-2025", "onChange");
    const step = renderStep("transactions", resumed);
    expect(harness.renderActions).toEqual([]);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    const { reportableTransactions, nonCashTransfers } = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).yearData[0];
    const [transaction, loan, transfer] = [reportableTransactions[0], reportableTransactions[1], nonCashTransfers[0]];
    expect(transaction.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(transfer.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(loan.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(new Set([transaction.id, loan.id, transfer.id]).size).toBe(3);
    expect(row.yearData[0]).toMatchObject({
      reportableTransactions: [
        { id: transaction.id, description: "Manual wire" },
        { id: loan.id, category: "loan_from_owner", amountCents: 30_000 },
      ],
      nonCashTransfers: [{ id: transfer.id }],
    });
  });

  it("keeps the cut final line as draft text and retains the staff truncation warning until the paste is edited", async () => {
    const cutLine = "Partial wire\t2";
    const prefix = "Complete wire\t100\n".padEnd(BULK_PASTE_MAX - cutLine.length - 1, " ") + "\n";
    const response = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{
        taxYear: 2025, transactionDraft: { moneyMoved: "yes", bulkPaste: prefix + cutLine + "500" },
      }] }),
    }), params);
    expect(response.status).toBe(200);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]?.bulkPasteTruncated).toBe(true);
    clickDuringRender((props) => props.children === "Add all rows");
    const step = renderStep("transactions", await response.json());
    expect(harness.renderActions).toEqual([]);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].reportableTransactions).toEqual([
      expect.objectContaining({ id: expect.stringMatching(/^[a-f0-9-]{36}$/), description: "Complete wire", amountCents: 10_000 }),
    ]);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]?.bulkPaste).toBe(cutLine);
    const warning = `Tax year 2025, transactionDraft: ${TRANSACTION_DRAFT_TRUNCATED_MESSAGE}`;
    expect(filingToPackageInput(row).intakeWarnings).toContain(warning);

    typeDuringRender((props) => props.value === cutLine, "Partial wire\t2500");
    const edited = renderStep("transactions", await loadDraft());
    expect(harness.renderActions).toEqual([]);
    expect(await edited.ref.current!.saveCurrentStep()).toBe(true);
    expect(filingToPackageInput(row).intakeWarnings).not.toContain(warning);
    clickDuringRender((props) => props.children === "Add all rows");
    const reimport = renderStep("transactions", await loadDraft());
    expect(await reimport.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].reportableTransactions).toContainEqual(expect.objectContaining({ description: "Partial wire", amountCents: 250_000 }));
    expect(row.yearData[0].contributions).toBe(2600);
  });

  it("caps the year's bulk import at 2,000 rows and keeps the remainder with customer and staff warnings", async () => {
    const line = "Owner wire\t15";
    const overflow = "Overflow one\t50\nOverflow two\t60";
    row.validationIssuesJson = { customerDraft: { transactionDrafts: { 2025: {
      moneyMoved: "yes", bulkPaste: `${line}\n`.repeat(2_000) + overflow,
    } } } };
    clickDuringRender((props) => props.children === "Add all rows");
    clickDuringRender((props) => props.children === "Add all rows");
    const step = renderStep("transactions", await loadDraft());
    expect(harness.renderActions).toEqual([]);
    expect(step.html).toContain(BULK_TRANSACTION_LIMIT_MESSAGE);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].reportableTransactions).toHaveLength(2_000);
    const body = String(vi.mocked(fetch).mock.calls[0][1]?.body);
    const ids = (JSON.parse(body).yearData[0].reportableTransactions as { id: string }[]).map(({ id }) => id);
    expect(ids.every((id) => /^[a-f0-9-]{36}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(2_000);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]?.bulkPaste).toBe(overflow);
    expect(filingToPackageInput(row).intakeWarnings).toContain(`Tax year 2025: ${BULK_TRANSACTION_LIMIT_MESSAGE}`);
    expect(Buffer.byteLength(body)).toBeLessThan(1024 * 1024);
  });

  it("points out money typed as a repayment that is also listed, and asks for an opening balance after an unanswered year", async () => {
    row.taxYears = [2024, 2025];
    row.llcDateIncorporated = new Date("2020-01-01");
    row.yearData = [
      { ...savedLoanYear, taxYear: 2024, noReportableTransactions: false, reportableTransactions: [], zeroConfirmations: {} },
      { ...savedLoanYear, reportableTransactions: [
        { category: "loan_from_owner_repaid", description: "Total repaid during the year", date: "", amountCents: -200000, amountInput: "2000", rule: "Loan question" },
        { date: "2025-06-01", description: "Transfer to owner", category: "distribution", amountCents: -200000, amountInput: "2000" },
      ] },
    ];
    const { html } = renderStep("transactions", await loadDraft());
    expect(html).toMatch(/may be the same money as this loan: Transfer to owner \$2,000\.00/);
    expect(html).toContain("Still owed at the start of 2025");
  });

  it("preserves legacy totals with unknown provenance and warns when their detailed rows disagree, including zero", async () => {
    row.yearData = [{
      ...savedLoanYear, contributions: "0", distributions: "500",
      reportableTransactions: [
        { date: "2025-05-01", description: "Owner wire", category: "contribution", amountCents: 10_000 },
        { date: "2025-05-02", description: "Owner draw", category: "distribution", amountCents: -50_000 },
      ],
    }];
    row.validationIssuesJson = { customerDraft: { transactionDrafts: { 2025: {
      moneyMoved: "yes", bulkPaste: "Second wire\t200\nSecond draw\t100\tdistribution",
    } } } };
    const zeroMismatch = "Tax year 2025: Saved annual contributions total $0.00 differs from the detailed rows totaling $100.00.";
    expect(filingToPackageInput(row).intakeWarnings).toContain(zeroMismatch);
    clickDuringRender((props) => props.children === "Add all rows");
    const step = renderStep("transactions", await loadDraft());
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0]).toMatchObject({ contributions: 0, distributions: 500 });
    expect(row.yearData[0].reportableTransactions).toHaveLength(4);
    expect(filingToPackageInput(row).intakeWarnings).toEqual(expect.arrayContaining([
      zeroMismatch.replace("$100.00", "$300.00"),
      "Tax year 2025: Saved annual distributions total $500.00 differs from the detailed rows totaling $600.00.",
    ]));
  });

  it("reopens an explicit Yes without figures and keeps all zero confirmations unset", async () => {
    clickDuringRender((props) => props.name === "money-moved-2025", "onChange");
    const step = renderStep("transactions");
    hostProps("button").find(({ children }) => children === "Continue")!.onClick!({} as MouseEvent<HTMLButtonElement>);
    await vi.waitFor(() => expect(step.onStepChange).toHaveBeenCalledWith("review"));
    const resumed = await loadDraft();
    expect(resumed.yearData[0]).toMatchObject({ noReportableTransactions: false, zeroConfirmations: {} });
    renderStep("transactions", resumed);
    expect(hostProps("input").filter(({ name }) => name === "money-moved-2025").map(({ checked }) => checked))
      .toEqual([true, false]);
  });

  it("saves comma-formatted contributions, distributions and assets as USD amounts", async () => {
    clickDuringRender((props) => props.name === "money-moved-2025", "onChange");
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00", "1,500");
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00" && props.value === "", "2,500");
    typeDuringRender((props) => props.inputMode === "decimal" && props.value === 0, "3,500");
    const step = renderStep("transactions");
    expect(harness.renderActions).toEqual([]);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0]).toMatchObject({ contributions: 1500, distributions: 2500, totalAssetsYearEnd: 3500 });
  });

  it("caps every amount input at 64 and sends shortened values with their warnings", async () => {
    const prefix = "42".padEnd(64, " ");
    const longAmount = prefix + "9".repeat(2 * 1024 * 1024);
    row.yearData = [{
      ...savedLoanYear,
      nonCashTransfers: [{ date: "2025-05-01", direction: "in", description: "Shares", fairMarketValueCents: 11100 }],
    }];
    const resumed = await loadDraft();
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00", longAmount);
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00" && props.value === "", longAmount);
    clickDuringRender((props) => props.children === "Any loans between you and the LLC?", "onToggle");
    typeDuringRender((props) => props.inputMode === "decimal" && props.type === "text" && props.placeholder === "0.00", longAmount);
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Add transaction manually"));
    typeDuringRender((props) => props.inputMode === "decimal" && props.onKeyDown !== undefined, longAmount);
    typeDuringRender((props) => props["aria-label"] === "Amount in US dollars", longAmount);
    typeDuringRender((props) => props["aria-label"] === "Original amount", longAmount);
    const preventDefault = vi.fn();
    harness.renderActions.push((props) => {
      if (props.value !== 1800.25 || typeof props.onPaste !== "function") return false;
      props.onPaste({
        currentTarget: { value: "1800.25", selectionStart: 0, selectionEnd: 7 },
        clipboardData: { getData: () => longAmount },
        preventDefault,
      });
      return true;
    });
    const preventDrop = vi.fn();
    harness.renderActions.push((props) => {
      if (props.value !== "111.00" || typeof props.onDrop !== "function") return false;
      props.onDrop({
        currentTarget: { value: "111.00", selectionStart: 0, selectionEnd: 6 },
        dataTransfer: { getData: () => longAmount },
        preventDefault: preventDrop,
      });
      return true;
    });
    const step = renderStep("transactions", resumed);
    expect(harness.renderActions).toEqual([]);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(preventDrop).toHaveBeenCalledOnce();
    const amounts = hostProps("input").filter((props) => props.inputMode === "decimal");
    expect(amounts.length).toBeGreaterThanOrEqual(9);
    expect(amounts.every((props) => props.maxLength === undefined)).toBe(true);
    expect(step.html).toContain(INTAKE_AMOUNT_TRUNCATED_MESSAGE);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    const patch = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).yearData[0];
    expect(patch).toMatchObject({
      annualAmountInputs: { totalAssetsYearEnd: prefix, contributions: prefix, distributions: prefix },
      truncatedAmountFields: ["totalAssetsYearEnd", "contributions", "distributions"],
      nonCashTransfers: [{ fairMarketValueInput: prefix + "99" }],
      transactionDraft: { manualEntry: { amountUsd: prefix + "99", amountInputTruncated: true } },
    });
    expect(row.yearData[0]).toMatchObject({
      nonCashTransfers: [{ fairMarketValueInput: prefix, fairMarketValueCents: null, fairMarketValueTruncated: true }],
      reportableTransactions: [
        { amountCents: null, amountInput: prefix, amountInputTruncated: true, originalAmountInput: prefix, originalAmountInputTruncated: true },
        { amountCents: null, amountInput: prefix, amountInputTruncated: true },
      ],
    });
    expect(patch).not.toHaveProperty("totalAssetsYearEnd");
    expect(draftIntakeFrom(row.validationIssuesJson).truncatedTextFields).toContain("yearData.2025.totalAssetsYearEnd");
  });

  it("derives an omitted numeric total from replacement rows and keeps the draft for W48", async () => {
    row.yearData = [{ ...savedLoanYear, contributions: "100", reportableTransactions: [] }];
    row.validationIssuesJson = { customerDraft: { transactionDrafts: { 2025: {
      moneyMoved: "yes", bulkPaste: "Wire\t100",
    } } } };
    const reload = loadDraft;
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00", "00100");
    clickDuringRender((props) => props.children === "Add all rows");
    const step = renderStep("transactions", await reload());
    expect(harness.renderActions).toEqual([]);
    expect(step.html).not.toContain(INTAKE_AMOUNT_FORMAT_MESSAGE);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    const patch = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).yearData[0];
    expect(patch).not.toHaveProperty("contributions");
    expect(row.yearData[0].contributions).toBe(100);
    expect(draftIntakeFrom(row.validationIssuesJson).annualAmounts?.[2025]?.contributions).toBe("00100");
    vi.useRealTimers();
    const pkg = await generatePackage(filingToPackageInput(row), new Date("2026-09-21T12:00:00Z"));
    expect((await runPreflight(pkg.record, pkg.bytes)).warnings).toContainEqual({
      id: "W48",
      message: 'Tax year 2025: Confirm the contributions amount. Entered: "00100". Detailed rows total $100.00.',
    });
  });

  it("derives omitted annual totals from replacement rows without draft text", async () => {
    row.yearData = [{ ...savedLoanYear, contributions: "15", distributions: "25" }];
    const response = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{
        taxYear: 2025, replaceReportableTransactions: true,
        reportableTransactions: [
          { category: "contribution", amountCents: 123_45 },
          { category: "distribution", amountCents: -234_56 },
        ],
      }] }),
    }), params);
    expect(response.status).toBe(200);
    expect(row.yearData[0]).toMatchObject({ contributions: 123.45, distributions: 234.56 });
  });

  it("reports just the range warning when replacement rows exceed the annual maximum", async () => {
    const response = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{
        taxYear: 2025, replaceReportableTransactions: true,
        reportableTransactions: [MAX_USD_CENTS, 1].map((amountCents) => ({ category: "contribution", amountCents })),
        annualAmountInputs: { contributions: "00100" },
      }] }),
    }), params);
    expect(response.status).toBe(200);
    expect((await response.json()).warnings).toEqual([
      { field: "yearData.2025.contributions", message: ANNUAL_AMOUNT_RANGE_MESSAGE },
    ]);
    expect(row.yearData[0].contributions).toBe(0);
    expect(draftIntakeFrom(row.validationIssuesJson).annualAmounts?.[2025]?.contributions).toBe("00100");
  });

  it.each(["before", "after"])("keeps a shortened total when a row is removed %s the first save", async (remove) => {
    const clipped = "42".padEnd(64, " ");
    const field = "yearData.2025.contributions";
    row.yearData = [{
      ...savedLoanYear, contributions: "0", reportableTransactions: [],
    }];
    row.validationIssuesJson = { customerDraft: {
      annualAmounts: { 2025: { contributions: clipped } },
      truncatedTextFields: [field],
      transactionDrafts: { 2025: { moneyMoved: "yes", bulkPaste: "Wire\t100" } },
    } };
    const reload = loadDraft;
    expect(renderStep("transactions", await reload()).html).toContain(INTAKE_AMOUNT_TRUNCATED_MESSAGE);
    const warning = `Tax year 2025, contributions: ${INTAKE_AMOUNT_TRUNCATED_MESSAGE}`;
    clickDuringRender((props) => props.children === "Add all rows");
    if (remove === "after") {
      const step = renderStep("transactions", await reload());
      expect(harness.renderActions).toEqual([]);
      expect(await step.ref.current!.saveCurrentStep()).toBe(true);
      expect(row.yearData[0].contributions).toBe(100);
      expect(draftIntakeFrom(row.validationIssuesJson).annualAmounts?.[2025]?.contributions).toBe(clipped);
      expect(draftIntakeFrom(row.validationIssuesJson).truncatedTextFields).toContain(field);
      expect(filingToPackageInput(row).intakeWarnings).toContain(warning);
    }

    clickDuringRender((props) => props.title === "Remove this row");
    const removed = renderStep("transactions", await reload());
    expect(harness.renderActions).toEqual([]);
    expect(removed.html).toContain(INTAKE_AMOUNT_TRUNCATED_MESSAGE);
    expect(hostProps("input").some(({ value }) => value === clipped)).toBe(true);
    expect(await removed.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].reportableTransactions).toEqual([]);
    expect(Number(row.yearData[0].contributions)).toBe(0);
    expect(draftIntakeFrom(row.validationIssuesJson).annualAmounts?.[2025]?.contributions).toBe(clipped);
    expect(draftIntakeFrom(row.validationIssuesJson).truncatedTextFields).toContain(field);
    expect(filingToPackageInput(row).intakeWarnings).toContain(warning);

    const markerOnly = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{ taxYear: 2025, truncatedAmountFields: ["contributions"] }] }),
    }), params);
    expect(markerOnly.status).toBe(200);
    expect(draftIntakeFrom((await markerOnly.json()).validationIssuesJson).annualAmounts?.[2025]?.contributions).toBe(clipped);

    typeDuringRender((props) => props.value === clipped, "42");
    const edited = renderStep("transactions", await reload());
    expect(await edited.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].contributions).toBe(42);
    expect(draftIntakeFrom(row.validationIssuesJson).annualAmounts?.[2025]?.contributions).toBeUndefined();
    expect(filingToPackageInput(row).intakeWarnings).not.toContain(warning);
  });

  it.each(["add row", "remove row", "edit description", "edit date", "resume", "Save for later"])(
    "preserves annual and fair-market-value drafts and their staff warnings on %s", async (action) => {
      const total = "42".padEnd(64, " ");
      const totalField = "yearData.2025.contributions";
      const transfer = {
        date: "2025-05-01", direction: "in", description: "Shares", valuationMethod: "Broker statement",
        fairMarketValueInput: "300", fairMarketValueCents: null,
      };
      row.yearData = [{
        ...savedLoanYear, contributions: "100", nonCashTransfers: [transfer],
        reportableTransactions: [
          { date: "2025-05-02", description: "Zero wire", category: "contribution", amountCents: 0 },
          { date: "2025-05-03", description: "Owner wire", category: "contribution", amountCents: 10_000 },
        ],
      }];
      row.validationIssuesJson = { customerDraft: {
        annualAmounts: { 2025: { contributions: total, distributions: "00100" } },
        truncatedTextFields: [totalField],
        transactionDrafts: { 2025: {
          moneyMoved: "yes", manualTotals: { contributions: false, distributions: false },
          ...(action === "add row" ? { bulkPaste: "Another wire\t0" } : {}),
        } },
      } };
      const amountWarnings = () => filingToPackageInput(row).intakeWarnings?.filter((message) =>
        /contributions|distributions|fair market value/.test(message));
      const warnings = amountWarnings();
      expect(warnings).toHaveLength(4);
      const reload = loadDraft;
      const resumed = await reload();

      if (action === "add row") clickDuringRender((props) => props.children === "Add all rows");
      if (action === "remove row") clickDuringRender((props) => props.title === "Remove this row");
      if (action === "edit description") typeDuringRender((props) => props.value === transfer.description, "Company shares");
      if (action === "edit date") typeDuringRender((props) => props.value === transfer.date, "2025-05-10");

      if (action === "Save for later") {
        typeDuringRender((props) => props.value === transfer.valuationMethod, "Trade confirmation");
        renderV3("transactions", resumed);
        const save = hostProps("button").find(({ children }) => Array.isArray(children) && children.includes("Save and exit"));
        await save!.onClick!({} as MouseEvent<HTMLButtonElement>);
        expect(harness.push).toHaveBeenCalledWith("/dashboard");
        expect(row.yearData[0].nonCashTransfers).toMatchObject([{ valuationMethod: "Trade confirmation" }]);
      } else {
        const step = renderStep("transactions", resumed);
        expect(await step.ref.current!.saveCurrentStep()).toBe(true);
      }
      expect(harness.renderActions).toEqual([]);
      if (action === "add row") expect(row.yearData[0].reportableTransactions).toHaveLength(3);
      if (action === "remove row") expect(row.yearData[0].reportableTransactions).toHaveLength(1);
      if (action === "edit description") expect(row.yearData[0].nonCashTransfers).toMatchObject([{ description: "Company shares" }]);
      if (action === "edit date") expect(row.yearData[0].nonCashTransfers).toMatchObject([{ date: "2025-05-10" }]);
      if (action === "resume") expect(fetch).not.toHaveBeenCalled();
      expect(draftIntakeFrom((await reload()).validationIssuesJson)).toMatchObject({
        annualAmounts: { 2025: { contributions: total, distributions: "00100" } },
        truncatedTextFields: [totalField],
      });
      expect(row.yearData[0].nonCashTransfers).toMatchObject([{ fairMarketValueInput: "300", fairMarketValueCents: null }]);
      expect(amountWarnings()).toEqual(warnings);

      if (action === "edit description") {
        typeDuringRender((props) => props.value === "300", "350");
        expect(await renderStep("transactions", await reload()).ref.current!.saveCurrentStep()).toBe(true);
        expect(row.yearData[0].nonCashTransfers).toMatchObject([{ fairMarketValueCents: 35_000 }]);
        expect((row.yearData[0].nonCashTransfers as object[])[0]).not.toHaveProperty("fairMarketValueInput");
        expect(amountWarnings()).not.toContain('Tax year 2025: Confirm the fair market value in USD. Entered: "300".');
      }
    },
  );

  it("leaves default annual zeros blank and preserves zero only when the customer enters it", async () => {
    row.yearData = [{ ...savedLoanYear, reportableTransactions: [] }];
    row.validationIssuesJson = { customerDraft: { transactionDrafts: { 2025: {
      moneyMoved: "yes", bulkPaste: "Wire\t100\nDraw\t200\tdistribution",
    } } } };
    const reload = loadDraft;
    renderStep("transactions", await reload());
    const annualInputs = hostProps("input").filter((props) =>
      props.inputMode === "decimal" && props.placeholder === "0.00" && !props.onKeyDown);
    expect(annualInputs.map(({ value }) => value)).toEqual(["", ""]);
    typeDuringRender((props) => props.inputMode === "decimal" && props.placeholder === "0.00", "0");
    clickDuringRender((props) => props.children === "Add all rows");
    expect(await renderStep("transactions", await reload()).ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0]).toMatchObject({ contributions: 0, distributions: 200 });
    const mismatches = filingToPackageInput(row).intakeWarnings?.filter((warning) => warning.includes("differs from the detailed rows"));
    expect(mismatches).toEqual(["Tax year 2025: Saved annual contributions total $0.00 differs from the detailed rows totaling $100.00."]);
  });

  it("cleans NUL from bulk text cells and keeps the amount invalid after reopening the draft", async () => {
    clickDuringRender((props) => props.name === "money-moved-2025", "onChange");
    clickDuringRender((props) => String(props.children).startsWith("Line items: add each payment"), "onToggle");
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Paste from spreadsheet"));
    typeDuringRender((props) => String(props.placeholder).startsWith("Owner capital injection, 5000"), "Wi\0re\t1\0" + "200\tdistri\0bution");
    expect(await renderStep("transactions").ref.current!.saveCurrentStep()).toBe(true);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]?.bulkPaste).toBe("Wi\uFFFDre\t1\uFFFD200\tdistri\uFFFDbution");

    clickDuringRender((props) => props.children === "Add all rows");
    const reopened = renderStep("transactions", await loadDraft());
    expect(reopened.html).toContain("Enter the amount in US dollars.");
    expect(await reopened.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].reportableTransactions).toEqual([
      expect.objectContaining({ description: "Wire", category: "distribution", amountInput: "1\uFFFD200", amountCents: null }),
    ]);
  });

  it.each([199_999, 200_000])("imports the last complete line of a %i-character paste when only the manual entry was shortened", async (length) => {
    const last = "Last wire\t200";
    const paste = "First wire\t100\n".padEnd(length - last.length - 1, " ") + "\n" + last;
    row.validationIssuesJson = { customerDraft: {
      truncatedTextFields: ["yearData.2025.transactionDraft"],
      transactionDrafts: { 2025: {
        moneyMoved: "yes", bulkPaste: paste,
        manualEntry: { amountUsd: "x".repeat(64), amountInputTruncated: true, category: "contribution", date: "", description: "Draft wire" },
      } },
    } };
    const resumed = await loadDraft();
    expect(renderStep("transactions", resumed).html).not.toContain(BULK_TRANSACTION_REMAINDER_MESSAGE);
    clickDuringRender((props) => props.children === "Add all rows");
    const step = renderStep("transactions", resumed);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(row.yearData[0].reportableTransactions).toEqual([
      expect.objectContaining({ description: "First wire", amountCents: 10000 }),
      expect.objectContaining({ description: "Last wire", amountCents: 20000 }),
    ]);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]?.manualEntry?.amountInputTruncated).toBe(true);
  });

  it("asks for rows again when the import remainder cannot fit in the saved paste box", async () => {
    const kept = "Wire\t10\n".repeat(2000);
    const overflow = "Overflow wire\t200\n".repeat(Math.ceil(BULK_PASTE_MAX / 18) + 1);
    clickDuringRender((props) => props.name === "money-moved-2025", "onChange");
    clickDuringRender((props) => String(props.children).startsWith("Line items: add each payment"), "onToggle");
    clickDuringRender((props) => Array.isArray(props.children) && props.children.includes("Paste from spreadsheet"));
    typeDuringRender((props) => String(props.placeholder).startsWith("Owner capital injection, 5000"), kept + overflow);
    clickDuringRender((props) => props.children === "Add all rows" && !props.disabled);
    const step = renderStep("transactions");
    expect(harness.renderActions).toEqual([]);
    expect(step.html).toContain(BULK_TRANSACTION_REMAINDER_MESSAGE);
    expect(step.html).not.toContain(BULK_TRANSACTION_LIMIT_MESSAGE);
    expect(await step.ref.current!.saveCurrentStep()).toBe(true);
    expect(draftIntakeFrom(row.validationIssuesJson).transactionDrafts?.[2025]).toMatchObject({
      bulkPaste: overflow.trimEnd().slice(0, BULK_PASTE_MAX),
      bulkPasteTruncated: true,
      bulkPasteLimitReached: true,
    });
    expect(filingToPackageInput(row).intakeWarnings).toContain(`Tax year 2025, transactionDraft: ${TRANSACTION_DRAFT_TRUNCATED_MESSAGE}`);
  });

  it("stores out-of-range annual amounts as draft text and keeps untouched values through a partial save", async () => {
    const patch = (yearData: unknown[]) => PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData }),
    }), params);
    const response = await patch([{
      taxYear: 2025,
      totalAssetsYearEnd: 10_000_000_000_000,
      contributions: -1e25,
      distributions: MAX_ANNUAL_AMOUNT,
      noReportableTransactions: false,
    }]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      warnings: [
        { field: "yearData.2025.totalAssetsYearEnd", message: ANNUAL_AMOUNT_RANGE_MESSAGE },
        { field: "yearData.2025.contributions", message: ANNUAL_AMOUNT_RANGE_MESSAGE },
      ],
      validationIssuesJson: { customerDraft: { annualAmounts: { "2025": {
        totalAssetsYearEnd: "10000000000000",
        contributions: "-1e+25",
      } } } },
    });
    expect(row.yearData[0]).toMatchObject({ totalAssetsYearEnd: 0, contributions: 0, distributions: MAX_ANNUAL_AMOUNT });
    const resumed = await loadDraft();
    expect(renderStep("transactions", resumed).html).toContain(ANNUAL_AMOUNT_RANGE_MESSAGE);
    expect((await patch([{ taxYear: 2025, rcsNoIrsNoticeConfirmed: true }])).status).toBe(200);
    expect(row.yearData[0]).toMatchObject({ distributions: MAX_ANNUAL_AMOUNT, noReportableTransactions: false });

    expect((await patch([{ taxYear: 2025, totalAssetsYearEnd: 42 }])).status).toBe(200);
    expect(row.yearData[0]).toMatchObject({ totalAssetsYearEnd: 42, distributions: MAX_ANNUAL_AMOUNT });
    expect(row.validationIssuesJson).toEqual({ customerDraft: { annualAmounts: { "2025": { contributions: "-1e+25" } } } });
  });

  it("truncates annual amount drafts, replaces NULs and keeps shortened text out of the numeric total", async () => {
    const prefix = "42".padEnd(RCS_TEXT_MAX, " ");
    const patch = (annualAmountInputs: Record<string, string>) => PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{ taxYear: 2025, annualAmountInputs }] }),
    }), params);
    const response = await patch({ totalAssetsYearEnd: prefix + "\0", contributions: "1\0" + "x".repeat(RCS_TEXT_MAX) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ warnings: expect.arrayContaining([
      { field: "yearData.2025.totalAssetsYearEnd", message: INTAKE_TEXT_TRUNCATED_MESSAGE },
      { field: "yearData.2025.contributions", message: INTAKE_TEXT_TRUNCATED_MESSAGE },
    ]) });
    expect(row.yearData[0]).toMatchObject({ totalAssetsYearEnd: 0, contributions: 0 });
    expect(draftIntakeFrom(row.validationIssuesJson)).toMatchObject({
      annualAmounts: { 2025: { totalAssetsYearEnd: prefix, contributions: `1\uFFFD${"x".repeat(RCS_TEXT_MAX - 2)}` } },
      truncatedTextFields: expect.arrayContaining(["yearData.2025.totalAssetsYearEnd", "yearData.2025.contributions"]),
    });
    expect((await patch({ totalAssetsYearEnd: "42" })).status).toBe(200);
    expect(row.yearData[0].totalAssetsYearEnd).toBe(42);
    expect(draftIntakeFrom(row.validationIssuesJson).truncatedTextFields).toEqual(["yearData.2025.contributions"]);
  });

  it.each(["", "custom draft code"])("saves a picked NAICS code's replacement %j", async (replacement) => {
    const { ref } = renderStep("entity", { ...initial, llcBusinessCode: "541512" });
    await typeInField("llcZip", "82x");
    const naics = hostProps("input").find((props) => props.role === "combobox")!;
    expect(naics.value).toMatch(/^541512 - /);
    naics.onChange!({ target: { value: replacement } } as ChangeEvent<HTMLInputElement>);
    expect(await ref.current!.saveCurrentStep()).toBe(true);
    expect(row.llcBusinessCode).toBe(replacement);
  });

  it("lets a final return advance without a dissolution date and preserves malformed dates in a draft", async () => {
    row.isFinalReturn = true;
    const years = renderStep("years", { ...initial, isFinalReturn: true });
    await submitForm();
    expect(years.onStepChange).toHaveBeenCalled();
    expect(row).toMatchObject({ isFinalReturn: true, dissolvedAt: null });

    const response = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({
        dissolvedAt: "2025-02-31", extensionFiled: "yes", extensionTransmittedAt: "2026-02-31",
      }),
    }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      dissolvedAt: null,
      extensionTransmittedAt: null,
      validationIssuesJson: { customerDraft: { dissolvedAt: "2025-02-31", extensionTransmittedAt: "2026-02-31" } },
      warnings: expect.arrayContaining([
        expect.objectContaining({ field: "dissolvedAt" }),
        expect.objectContaining({ field: "extensionTransmittedAt" }),
      ]),
    });
    const savedAgain = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ taxYears: [2025], isFinalReturn: true }),
    }), params);
    expect(savedAgain.status).toBe(200);
    expect(await savedAgain.json()).toMatchObject({
      dissolvedAt: null,
      validationIssuesJson: { customerDraft: { dissolvedAt: "2025-02-31" } },
    });
  });

  it("saves malformed fields with the Save for later handle and reports a failed request", async () => {
    const { ref } = renderStep("entity");
    await typeInField("llcZip", "?");
    hostProps("input").find((props) => props.role === "combobox")!.onChange!({
      target: { value: "partial" },
    } as ChangeEvent<HTMLInputElement>);
    expect(await ref.current!.saveCurrentStep()).toBe(true);
    expect(row).toMatchObject({ llcZip: "?", llcBusinessCode: "partial" });
    expect(await ref.current!.saveCurrentStep()).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    await typeInField("llcZip", "another draft ZIP");
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await ref.current!.saveCurrentStep()).toBe(false);
  });

  it("saves an anonymous draft before validating the resume-link email", async () => {
    const { ref } = renderStep("entity");
    await typeInField("llcZip", "typed ZIP");
    renderToStaticMarkup(<SaveForLater
      filingId={initial.id}
      defaultEmail="missing-at-sign"
      mode={{ kind: "anonymous", label: "Save for later" }}
      onBeforeLeave={() => ref.current!.saveCurrentStep()}
    />);
    const panel = [...vi.mocked(jsx).mock.calls, ...vi.mocked(jsxDEV).mock.calls]
      .find(([type]) => typeof type === "function" && type.name === "AnonymousSaveForLater");
    expect(panel).toBeDefined();
    vi.mocked(jsx).mockClear();
    vi.mocked(jsxs).mockClear();
    vi.mocked(jsxDEV).mockClear();
    harness.openAnonymousPanel = true;
    renderToStaticMarkup(createElement(panel![0] as ComponentType<object>, panel![1] as object));
    expect(hostProps("form")[0].noValidate).toBe(true);
    await submitForm();
    expect(row.llcZip).toBe("typed ZIP");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(`/api/filings/${initial.id}`, expect.objectContaining({ method: "PATCH" }));
  });

  it("persists explicit uncertainty and renders eligibility findings with Continue enabled", async () => {
    const eligibilityAnswers = { isForeignOwnedSmllc: false, isMultiMember: "not_sure", hasEin: null };
    const update = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ eligibilityAnswers }),
    }), params);
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ llcMemberCount: null, validationIssuesJson: { customerDraft: { eligibilityAnswers } } });
    const resumed = await loadDraft();
    const answers = initialPreflightAnswers(resumed);
    expect(answers).toEqual(eligibilityAnswers);
    mount(<FilingWizardV3 filing={resumed} saveForLater={{ kind: "anonymous", label: "Save for later" }} />);
    const sidebar = capturedElements().find(([type]) => type === Sidebar)?.[1] as ComponentProps<typeof Sidebar>;
    expect(sidebar.statuses["preflight" as StepKey]).toBe("missing");
    const html = renderToStaticMarkup(<PreflightStep answers={answers} onAnswers={vi.fn()} onContinue={vi.fn()} />);
    expect(html).toContain("This workflow may not fit your filing.");
    const button = html.match(/<button[^>]*>Continue to filing/)?.[0];
    expect(button).toBeDefined();
    expect(button).not.toContain("disabled");
  });
});
