import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { DraftActions } from "@/app/admin/filings/DraftActions";
import { AdminActions, ClearInheritedSsnButton, ConfirmInheritedSsnButton } from "@/app/admin/filings/[id]/AdminActions";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// The web admin route hands every workflow action a blanket
// { force: true, reason: "legacy admin override" } for its legacy gates. These
// tests pin that retryFax's re-fax confirmation is NOT that blanket flag but
// only what the admin sent with this request, and that refusals reach the UI
// with their code.

const auth = vi.hoisted(() => ({
  getAdminPrincipal: vi.fn(async (_req?: Request): Promise<unknown> => ({ adminId: "admin_1", email: "a@x.test", via: "cookie" })),
  isAdmin: vi.fn(async () => true),
}));
const actions = vi.hoisted(() => {
  class FilingActionError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { FilingActionError, runFilingAction: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ ok: true })) };
});

vi.mock("@/lib/admin/auth", () => ({
  SHARED_ADMIN_LABEL: "Form5472 Prep team (shared admin login)",
  getAdminPrincipal: auth.getAdminPrincipal,
  isAdmin: auth.isAdmin,
}));
vi.mock("@/lib/admin/filingActions", () => ({
  FilingActionError: actions.FilingActionError,
  runFilingAction: actions.runFilingAction,
  // Same list as WEB_ADMIN_ONLY_FILING_ACTIONS (pinned in filingActions.test.ts).
  isWebAdminOnlyFilingAction: (action: string) => ["setOwnerSsn", "revealOwnerSsn", "revokePrepaid", "clearInheritedSsn", "confirmInheritedSsn"].includes(action),
}));
const db = vi.hoisted(() => ({ findUnique: vi.fn(), findMany: vi.fn(), queryRaw: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: db, $queryRaw: db.queryRaw, $transaction: db.transaction } }));
vi.mock("@/lib/email", () => ({ sendAbandonedDraftReminderEmail: vi.fn() }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://x.test/magic" }));
vi.mock("@/lib/unsubscribeToken", () => ({ makeUnsubscribeLink: () => "https://x.test/unsub" }));

import { POST } from "./route";
import { sendAbandonedDraftReminderEmail } from "@/lib/email";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/filings/filing_1", { method: "POST", body: JSON.stringify(body) }), {
    params: { id: "filing_1" },
  });
const ctxOfLastCall = () => actions.runFilingAction.mock.calls.at(-1)?.[3] as Record<string, unknown>;

describe("POST /api/admin/filings/[id] draft actions", () => {
  beforeEach(() => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "admin_1", via: "cookie" });
    db.findUnique.mockResolvedValue({ id: "filing_1", status: "DRAFT" });
  });

  it.each(["hideDraft", "unhideDraft"])("fences %s on the current draft status", async (action) => {
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await post({ action })).status).toBe(409);
    expect(db.updateMany).toHaveBeenLastCalledWith({
      where: { id: "filing_1", status: "DRAFT" }, data: { adminHidden: action === "hideDraft" },
    });
  });

  it.each(["deleteDraft", "sendDraftReminder"])("refuses %s for prepaid drafts", async (action) => {
    db.findUnique.mockResolvedValueOnce({ id: "filing_1", status: "DRAFT", prepaidPaymentRef: "pi_extra", userId: "u1", user: { email: "buyer@example.test" } });
    db.deleteMany.mockClear();
    const res = await post({ action });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This return is already paid for. Contact us if it needs to change." });
    expect(db.deleteMany).not.toHaveBeenCalled();
    expect(sendAbandonedDraftReminderEmail).not.toHaveBeenCalled();
  });

  it("fences draft deletion on the current draft status", async () => {
    db.transaction.mockImplementationOnce((run) => run({ filing: db }));
    db.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect((await post({ action: "deleteDraft" })).status).toBe(409);
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: "filing_1", status: "DRAFT", prepaidPaymentRef: null, chargingAt: null } });
  });

  it("hides prepaid delete and reminder controls, keeping ordinary draft controls", () => {
    const props = { filingId: "draft", hidden: false, hasEmail: true, remindedAt: null };
    const prepaid = renderToStaticMarkup(createElement(DraftActions, { ...props, prepaid: true }));
    expect(prepaid).toContain("Hide");
    expect(prepaid).not.toContain("Delete");
    expect(prepaid).not.toContain("Send reminder");
    const ordinary = renderToStaticMarkup(createElement(DraftActions, props));
    expect(ordinary).toContain("Delete");
    expect(ordinary).toContain("Send reminder");
  });

  it("lists prepaid unsubmitted drafts under Pre-orders, not paid-only, and displays their prepaid amount", () => {
    const list = readFileSync(new URL("../../../../admin/filings/page.tsx", import.meta.url), "utf8");
    expect(list).toContain("if (section) whereParts.push(SECTION_WHERE[section]);");
    const paidOnly = list.match(/if \(paidOnly\) \{[\s\S]*?\n  \}/)?.[0];
    expect(paidOnly).toContain("PAID_FILING_STATUSES");
    expect(paidOnly).not.toContain("prepaidPaymentRef");
    expect(list).toContain("{prepaidLabel(f)} {formatUsd(f.prepaidAmountCents ?? 0)} (unsubmitted)");
    const detail = readFileSync(new URL("../../../../admin/filings/[id]/page.tsx", import.meta.url), "utf8");
    expect(detail).toContain("formatUsd(filing.prepaidAmountCents ?? 0)");
  });

  it("excludes prepaid drafts from both recovery views", () => {
    const list = readFileSync(new URL("../../../../admin/filings/page.tsx", import.meta.url), "utf8");
    expect(list).toContain("if (readyOnly) whereParts.push({ prepaidPaymentRef: null })");
    expect(list).toContain("filings.filter((f) => f.prepaidPaymentRef == null && draftIssues.get(f.id)?.length === 0)");
    expect(list).toMatch(/status: "DRAFT",\s*prepaidPaymentRef: null,\s*userId: \{ not: null \},\s*adminHidden: false,\s*supersededAt: null,\s*updatedAt: \{ gte: since \}/);
  });

  it("sends the displayed status with both web status writes and hides SSN clearing outside ungenerated drafts", () => {
    const actions = readFileSync(new URL("../../../../admin/filings/[id]/AdminActions.tsx", import.meta.url), "utf8");
    expect(actions).toContain('action: "setStatus", status: "PAID", expectedStatus: currentStatus, expectedPrepaidRef');
    expect(actions).toContain('action: "setStatus", status, expectedStatus: currentStatus, expectedPrepaidRef');
    expect(actions).toContain('action: "revokePrepaid", reason, expectedPrepaidRef');
    const page = readFileSync(new URL("../../../../admin/filings/[id]/page.tsx", import.meta.url), "utf8");
    expect(page).toContain('filing.status === "DRAFT" && !filing.generatedPdfKey && !filing.reviewApprovedPdfKey && !filing.signedPdfKey && !filing.faxedPdfKey && hasInheritedSsn(filing) && <ClearInheritedSsnButton');
    expect(page).toContain('{filing.status !== "DRAFT" && hasInheritedSsn(filing) && <ConfirmInheritedSsnButton');
  });

  it("offers mark paid and revoke prepaid only for unsubmitted prepaid drafts", () => {
    const props = {
      filingId: "draft", currentStatus: "DRAFT", userEmail: "buyer@example.test",
      hasFaxService: true, hasSignedPdf: false, hasGeneratedPdf: false, hasCustomerSignature: false,
      hasFaxedPdf: false, hasFaxReceipt: false, canResendFaxConfirmation: false, preflightStatus: null,
      preflightOverrideBy: null, reviewApprovedAt: null, reviewApprovedBy: null, faxedAt: null,
    };
    const prepaid = renderToStaticMarkup(createElement(AdminActions, { ...props, unsubmittedPrepaid: true }));
    expect(prepaid).toContain("Mark paid");
    expect(prepaid).toContain("Revoke prepaid");
    expect(prepaid).toContain("Resend magic link");
    expect(renderToStaticMarkup(createElement(ClearInheritedSsnButton, { filingId: "draft" }))).toContain("Clear inherited SSN");
    expect(renderToStaticMarkup(createElement(ConfirmInheritedSsnButton, { filingId: "draft" }))).toContain("Confirm inherited SSN");
    expect(prepaid).not.toContain("Regenerate PDF");
    expect(renderToStaticMarkup(createElement(AdminActions, props))).not.toContain("Revoke prepaid");
  });
});

describe("POST /api/admin/filings/[id] — retryFax confirmation plumbing", () => {
  beforeEach(() => {
    actions.runFilingAction.mockReset();
    actions.runFilingAction.mockResolvedValue({ ok: true });
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "admin_1", email: "a@x.test", via: "cookie" });
    auth.isAdmin.mockResolvedValue(true);
  });

  it("a plain retryFax carries no re-fax confirmation, even though the legacy force stays on", async () => {
    const res = await post({ action: "retryFax" });
    expect(res.status).toBe(200);
    expect(ctxOfLastCall()).toMatchObject({
      force: true,
      reason: "legacy admin override",
      refax: { force: false, reason: null },
    });
  });

  it("passes the admin's force + reason from the request body as the re-fax confirmation", async () => {
    await post({ action: "retryFax", force: true, reason: "IRS asked for a second copy" });
    expect(ctxOfLastCall()).toMatchObject({ refax: { force: true, reason: "IRS asked for a second copy" } });
  });

  it("only a literal boolean true counts as force", async () => {
    await post({ action: "retryFax", force: "true", reason: "IRS asked for a second copy" });
    expect(ctxOfLastCall()).toMatchObject({ refax: { force: false } });
  });

  it("other actions get no refax field", async () => {
    await post({ action: "setStatus", status: "PAID" });
    expect(ctxOfLastCall()).not.toHaveProperty("refax");
  });

  it("records shared-password actions as the team, never the sign-in email", async () => {
    auth.getAdminPrincipal.mockResolvedValue(null);
    await post({ action: "retryFax", force: true, reason: "IRS asked for a second copy" });
    expect(ctxOfLastCall()).toMatchObject({ adminId: null, approver: "Form5472 Prep team (shared admin login)" });
  });

  it("returns a refusal as { error, code } with its HTTP status", async () => {
    actions.runFilingAction.mockRejectedValue(
      new actions.FilingActionError(409, "refax_reason_required", "This filing was already delivered to the IRS."),
    );
    const res = await post({ action: "retryFax" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This filing was already delivered to the IRS.",
      code: "refax_reason_required",
    });
  });

  it("rejects callers that are not admins", async () => {
    auth.getAdminPrincipal.mockResolvedValue(null);
    auth.isAdmin.mockResolvedValue(false);
    const res = await post({ action: "retryFax", force: true, reason: "IRS asked for a second copy" });
    expect(res.status).toBe(401);
    expect(actions.runFilingAction).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/filings/[id] — SSN actions are admin-website only (SSN capture S3)", () => {
  beforeEach(() => {
    actions.runFilingAction.mockReset();
    actions.runFilingAction.mockResolvedValue({ ok: true, ssn: "123-45-6789", revealedAt: "2026-10-15T00:00:00.000Z" });
    auth.isAdmin.mockResolvedValue(true);
  });

  it.each(["revealOwnerSsn", "setOwnerSsn", "revokePrepaid", "clearInheritedSsn", "confirmInheritedSsn"])("refuses %s for a device (iOS) bearer token", async (action) => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "admin_1", email: "a@x.test", via: "bearer" });
    const res = await post({ action, ssn: "123-45-6789", confirm: "123-45-6789" });
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ code: "web_admin_only" });
    expect(actions.runFilingAction).not.toHaveBeenCalled();
  });

  it("serves Reveal to an admin website session with Cache-Control: no-store", async () => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "admin_1", email: "a@x.test", via: "cookie" });
    const res = await post({ action: "revealOwnerSsn" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(actions.runFilingAction.mock.calls.at(-1)?.[1]).toBe("revealOwnerSsn");
  });

  it("allows SSN confirmation from the admin website and passes the reason and admin identity", async () => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "admin_1", email: "a@x.test", via: "cookie" });
    actions.runFilingAction.mockResolvedValue({ ok: true });
    const body = { action: "confirmInheritedSsn", reason: "Verified with client" };
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(actions.runFilingAction).toHaveBeenCalledWith("filing_1", body.action, body, expect.objectContaining({ adminId: "admin_1", approver: "admin_1" }));
  });

  it("serves Reveal to the shared password login too, attributed to the team", async () => {
    auth.getAdminPrincipal.mockResolvedValue(null);
    const res = await post({ action: "revealOwnerSsn" });
    expect(res.status).toBe(200);
    expect(ctxOfLastCall()).toMatchObject({ adminId: null, approver: "Form5472 Prep team (shared admin login)" });
  });

  it("leaves requestOwnerSsn available to bearer callers (it never carries the number)", async () => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "admin_1", email: "a@x.test", via: "bearer" });
    actions.runFilingAction.mockResolvedValue({ ok: true });
    const res = await post({ action: "requestOwnerSsn" });
    expect(res.status).toBe(200);
  });
});

it("admin filings search matches an exact prepaid payment reference at the query boundary", async () => {
  const { default: AdminFilingsPage } = await import("@/app/admin/filings/page");
  const stop = new Error("query boundary");
  db.findMany.mockRejectedValueOnce(stop);
  await expect(AdminFilingsPage({ searchParams: { q: " pi_extra " } })).rejects.toThrow(stop);
  expect(db.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { AND: expect.arrayContaining([{ OR: expect.arrayContaining([{ prepaidPaymentRef: { equals: "pi_extra" } }]) }]) },
  }));
});

it("resolves an exact prepaid payment reference to the filing ID for review queue search", async () => {
  const { default: AdminFilingsPage } = await import("@/app/admin/filings/page");
  db.findUnique.mockResolvedValueOnce({ id: "filing_1" });
  const stop = new Error("queue boundary");
  db.queryRaw.mockRejectedValueOnce(stop);
  await expect(AdminFilingsPage({ searchParams: { q: "pi_extra", queue: "1" } })).rejects.toThrow(stop);
  expect(db.findUnique).toHaveBeenCalledWith({ where: { prepaidPaymentRef: "pi_extra" }, select: { id: true } });
  expect(db.queryRaw.mock.lastCall?.[0].values).toContain("filing_1");
});
