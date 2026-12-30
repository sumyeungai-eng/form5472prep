import crypto from "node:crypto";
import { Prisma, type Partner } from "@prisma/client";
import { NextResponse } from "next/server";
import { filingCompletionIssues } from "@/lib/completeness";
import { env } from "@/lib/env";
import { clientFaxStatus } from "@/lib/fax/clientStatus";
import { releasedPdfKey } from "@/lib/pdf/packageKeys";
import { isTier, partnerChargeCents } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";
import { checkoutEmailSchema } from "@/lib/schemas";
import { asPartner } from "./auth";

// The partner API (/api/partner/v1). Contract: docs/partners-api.md.
// A key stands in for the partner's portal session and the calls run the
// dashboard's own routes, so there is one set of rules for both.

const REQUESTS_PER_MINUTE = 60;

export const hashApiKey = (key: string) => crypto.createHash("sha256").update(key).digest("hex");
export const newApiKey = (test = false) => (test ? "f5p_test_" : "f5p_live_") + crypto.randomBytes(32).toString("base64url");

const CODES: Record<number, string> = {
  400: "invalid_request", 401: "unauthorized", 402: "payment_failed", 403: "forbidden", 404: "not_found",
  409: "conflict", 413: "too_large", 429: "rate_limited",
};

/** Throw to answer with the API's error shape. */
export class ApiProblem extends Error {
  constructor(readonly status: number, message: string, readonly field?: string) {
    super(message);
  }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function problem(status: number, message: string, field?: string, headers?: Record<string, string>) {
  const code = CODES[status] ?? (status >= 500 ? "internal_error" : "invalid_request");
  return json({ error: { code, message, ...(field ? { field } : {}) } }, status, headers);
}

/** `test`: called with a test key, which makes and sees only test filings (lib/partner/testMode.ts). */
export type ApiContext = { req: Request; partner: Partner; test: boolean; params: Record<string, string> };

/** Wraps a v1 handler: checks the key, limits, runs as the partner, logs the call. */
export function partnerApi(route: string, handler: (ctx: ApiContext) => Promise<Response | object>) {
  return async (req: Request, { params }: { params: Record<string, string> }): Promise<Response> => {
    const started = Date.now();
    const secret = /^Bearer (f5p_(?:live|test)_[A-Za-z0-9_-]{43})$/.exec(req.headers.get("authorization") ?? "")?.[1];
    let key;
    try {
      key = secret
        ? await prisma.partnerApiKey.findUnique({ where: { hash: hashApiKey(secret) }, include: { partner: true } })
        : null;
    } catch {
      console.error(`[partner-api] ${route}: key lookup failed`);
      return problem(500, "Something went wrong on our side. Try again.");
    }
    if (!key || key.revokedAt || !key.partner.active) {
      return problem(401, "Missing, wrong or revoked API key. Send it as: Authorization: Bearer f5p_live_...");
    }

    let res: Response;
    const limit = await rateLimit("partner-api", key.id, REQUESTS_PER_MINUTE, 60);
    if (!limit.ok) {
      res = problem(429, "Too many requests. Wait, then try again.", undefined, { "Retry-After": String(limit.retryAfterSec) });
    } else {
      try {
        const out = await asPartner(key.partner, () => handler({ req, partner: key.partner, test: key.test, params }));
        res = out instanceof Response ? out : json(out);
      } catch (err) {
        if (err instanceof ApiProblem) {
          res = problem(err.status, err.message, err.field);
        } else {
          // The name only: a database error can repeat the client's details.
          console.error(`[partner-api] ${route} failed (${err instanceof Error ? err.name : "unknown"})`);
          res = problem(500, "Something went wrong on our side. Try again.");
        }
      }
    }
    // shortcut: rows are never pruned; add a cleanup when partners make many calls a day.
    await prisma.partnerApiRequest
      .create({ data: { keyId: key.id, route, status: res.status, ms: Date.now() - started } })
      .catch(() => console.error("[partner-api] could not log the call"));
    return res;
  };
}

type DashboardRoute = (req: Request, ctx: { params: { id: string } }) => Promise<Response>;

/** Run a dashboard route for this partner. Its error becomes the API's error. */
export async function callRoute(ctx: ApiContext, id: string, method: string, handler: DashboardRoute, body?: unknown) {
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const name of ["x-forwarded-for", "x-real-ip", "user-agent"]) {
    const value = ctx.req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const run = () => handler(
    new Request(ctx.req.url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    { params: { id } },
  );
  // Two calls adding the same new client at once: the loser's save is undone, and
  // finds the client the second time.
  const res = await run().catch((err) => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return run();
    throw err;
  });
  if (res.ok) return res;
  const data = (await res.json().catch(() => null)) as { error?: string; issues?: { field?: string; message?: string }[] } | null;
  const issue = data?.issues?.[0];
  throw new ApiProblem(res.status, issue?.message ?? data?.error ?? "The request could not be completed.", issue?.field || undefined);
}

export async function readObject(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiProblem(400, "Send a JSON object.");
  return body as Record<string, unknown>;
}

const TRANSACTION_FIELDS = new Set(["date", "description", "amountCents", "category"]);

// The dashboard saves transactions step by step: an empty list keeps the old
// one, and a field it doesn't know is dropped. From the API the list is the whole
// list, its totals follow it unless they are sent too, and a typo is an error.
function wholeTransactionList(year: unknown): unknown {
  if (!year || typeof year !== "object") return year;
  const rows = (year as Record<string, unknown>).reportableTransactions;
  if (!Array.isArray(rows)) return year;
  for (const row of rows) {
    const unknown = Object.keys(Object(row)).find((field) => !TRANSACTION_FIELDS.has(field));
    if (unknown) throw new ApiProblem(400, "This field is not part of a transaction.", `yearData.reportableTransactions.${unknown}`);
  }
  const none = (category: string) => !rows.some((row) => row?.category === category);
  return {
    ...(none("contribution") ? { contributions: 0 } : {}),
    ...(none("distribution") ? { distributions: 0 } : {}),
    ...(rows.length ? { noReportableTransactions: false } : {}),
    ...year,
    replaceReportableTransactions: true,
  };
}

/** Draft fields for the dashboard's save route, which checks all the others itself. */
export async function readDraftFields(req: Request) {
  const { clientEmail, ...fields } = await readObject(req);
  if ("email" in fields) throw new ApiProblem(400, "Use clientEmail.", "email");
  // The save route ignores an unknown tier; an API caller would be charged for the wrong one.
  if ("tier" in fields && !isTier(fields.tier as string)) throw new ApiProblem(400, "Use standard or express.", "tier");
  if (Array.isArray(fields.yearData)) fields.yearData = fields.yearData.map(wholeTransactionList);
  return { clientEmail, fields };
}

// A test filing's client gets an address no mail can reach, so it never touches a real person's account.
const TEST_EMAIL_END = ".test.invalid";

/** The client's email, never the partner's own: the client is the one who signs. */
export function clientEmailFrom(value: unknown, { partner, test }: Pick<ApiContext, "partner" | "test">): string {
  const email = checkoutEmailSchema.safeParse(value);
  if (!email.success) throw new ApiProblem(400, "Enter your client's email address.", "clientEmail");
  if (email.data.toLowerCase() === partner.email.toLowerCase()) {
    throw new ApiProblem(400, "Use your client's email, not your partner account's.", "clientEmail");
  }
  if (!test) return email.data;
  const address = checkoutEmailSchema.safeParse(email.data + TEST_EMAIL_END);
  if (!address.success) throw new ApiProblem(400, "Use a shorter email address with a test key.", "clientEmail");
  return address.data;
}

const withDetails = { user: { select: { email: true } }, partner: { select: { email: true } }, yearData: true } satisfies Prisma.FilingInclude;
type ApiFiling = Prisma.FilingGetPayload<{ include: typeof withDetails }>;

export function findApiFilings(args: Omit<Prisma.FilingFindManyArgs, "include" | "select">): Promise<ApiFiling[]> {
  return prisma.filing.findMany({ ...args, include: withDetails });
}

/** What this key may see. A live key never sees test filings, nor a test key live ones. */
export const visibleTo = ({ partner, test }: Pick<ApiContext, "partner" | "test">) =>
  ({ partnerId: partner.id, testStatus: test ? { not: null } : null }) satisfies Prisma.FilingWhereInput;

/** This partner's filing, or 404: another partner's filing looks like none at all. */
export async function ownFiling(ctx: ApiContext): Promise<ApiFiling> {
  const [filing] = await findApiFilings({ where: { id: ctx.params.id, ...visibleTo(ctx) }, take: 1 });
  if (!filing) throw new ApiProblem(404, "No filing with this id.");
  return filing;
}

export type ApiFilingStatus = "draft" | "in_review" | "ready_to_sign" | "signed" | "faxed" | "confirmed";

export function apiStatus(f: Pick<ApiFiling,
  "testStatus" | "status" | "signaturePngKey" | "signedPdfKey" | "generatedPdfKey" | "reviewApprovedAt" | "reviewApprovedPdfKey">,
): ApiFilingStatus {
  if (f.testStatus) return f.testStatus as ApiFilingStatus;
  if (f.status === "DRAFT") return "draft";
  const fax = clientFaxStatus(f.status);
  if (fax) return fax === "delivered" ? "confirmed" : "faxed";
  if (f.signaturePngKey || f.signedPdfKey) return "signed";
  return releasedPdfKey(f) ? "ready_to_sign" : "in_review";
}

/** Where every link of a test filing goes: the part of the guide that explains test mode. */
export const testPageUrl = () => `${env.appUrl}/partner/api#test-mode`;

/** What the API shows. An explicit list, so new columns stay private. */
export function apiFiling(f: ApiFiling) {
  const status = apiStatus(f);
  // Paying for a draft with no client yet attaches the partner; that is not the client.
  const clientEmail = f.user?.email === f.partner?.email.toLowerCase() ? null : f.user?.email ?? null;
  const test = !!f.testStatus;
  return {
    id: f.id,
    test,
    status,
    clientEmail: test ? clientEmail?.replace(TEST_EMAIL_END, "") ?? null : clientEmail,
    llcName: f.llcName,
    llcEin: f.llcEin,
    ownerName: f.ownerName,
    taxYears: f.taxYears,
    tier: f.tier,
    // Worked out for a draft, as checkout does: the stored figure can lag two edits made at once.
    priceCents: test || status === "draft" ? partnerChargeCents(f) : f.amountPaid,
    // Fields still to complete. Payment is never blocked by them.
    missing: status === "draft" ? filingCompletionIssues(f, f.yearData) : [],
    ownerSsnLast4: f.ownerSsnLast4,
    clientFinishedAt: f.clientFinishedAt ?? null,
    paidAt: f.paidAt,
    signedAt: f.signedAt,
    faxedAt: status === "confirmed" ? f.faxedAt : null,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    dashboardUrl: test ? testPageUrl() : `${env.appUrl}/filings/${f.id}${status === "draft" ? "/edit" : ""}`,
  };
}

const PAGE_MAX = 100;

/** Reads a list's limit, cursor and updatedSince. Oldest change first; see GET /filings. */
export function readPage(req: Request) {
  const query = new URL(req.url).searchParams;
  const limit = Number(query.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) throw new ApiProblem(400, `Use a limit from 1 to ${PAGE_MAX}.`, "limit");

  const where: { updatedAt?: { gte: Date }; OR?: { updatedAt: Date | { gt: Date }; id?: { gt: string } }[] } = {};
  const cursor = query.get("cursor");
  const since = query.get("updatedSince");
  if (cursor) {
    const [ms, id] = Buffer.from(cursor, "base64url").toString().split("_");
    const at = new Date(Number(ms || NaN));
    if (Number.isNaN(at.getTime()) || !id) throw new ApiProblem(400, "Use the nextCursor from the page before.", "cursor");
    where.OR = [{ updatedAt: { gt: at } }, { updatedAt: at, id: { gt: id } }];
  } else if (since) {
    const at = new Date(since);
    if (Number.isNaN(at.getTime())) throw new ApiProblem(400, "Use a date like 2027-01-31T09:00:00Z.", "updatedSince");
    where.updatedAt = { gte: at };
  }
  const args = { orderBy: [{ updatedAt: "asc" as const }, { id: "asc" as const }], take: limit + 1 };
  const answer = <Row extends { id: string; updatedAt: Date }>(rows: Row[], show: (row: Row) => object) => {
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      data: page.map(show),
      nextCursor: rows.length > limit ? Buffer.from(`${last.updatedAt.getTime()}_${last.id}`).toString("base64url") : null,
    };
  };
  return { where, args, answer };
}

/** The caller's Idempotency-Key, if it sent one. */
export function idempotencyKeyOf(req: Request): string | null {
  const key = req.headers.get("idempotency-key")?.trim() || null;
  if (key && key.length > 200) throw new ApiProblem(400, "Keep the Idempotency-Key under 200 characters.");
  return key;
}
