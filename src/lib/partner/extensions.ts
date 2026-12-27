import { type ExtensionApplication, type Partner, Prisma } from "@prisma/client";
import { env } from "@/lib/env";
import { extensionDetails } from "@/lib/extensionDetails";
import { EXTENSION_PRICE_CENTS } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { type ApiContext, ApiProblem, partnerApi } from "./api";

// Form 7004 orders a partner places for a client, from the dashboard or the API.
// The order is in the partner's name, so every email about it goes to the partner.

export type ApiExtensionStatus = "draft" | "in_review" | "faxed" | "confirmed" | "cancelled";

export function extensionStatus(app: Pick<ExtensionApplication, "status" | "faxSentAt">): ApiExtensionStatus {
  if (app.status === "PAYMENT_PENDING") return "draft";
  if (app.status === "COMPLETED") return "confirmed";
  if (app.status === "CANCELLED") return "cancelled";
  // A failed fax goes back to staff, who send it again. As with filings, that stays between us.
  return app.status === "PROCESSING" || app.faxSentAt ? "faxed" : "in_review";
}

/** Returns the new order, or the one this Idempotency-Key made before. */
export async function createExtension(partner: Partner, details: ReturnType<typeof extensionDetails>, idempotencyKey: string | null) {
  const email = partner.email.toLowerCase();
  const user = await prisma.user.upsert({ where: { email }, update: {}, create: { email } });
  try {
    const app = await prisma.extensionApplication.create({
      data: {
        ...details, fullName: partner.name, email, phone: partner.phone, userId: user.id, funnelSource: "partner",
        partnerId: partner.id, partnerIdempotencyKey: idempotencyKey, status: "PAYMENT_PENDING",
      },
    });
    return { app, created: true };
  } catch (err) {
    const app = idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
      ? await prisma.extensionApplication.findFirst({ where: { partnerId: partner.id, partnerIdempotencyKey: idempotencyKey } })
      : null;
    if (!app) throw err;
    return { app, created: false };
  }
}

// The API uses the same names as for a filing.
const FIELDS = {
  llcName: "llcName", llcEin: "ein", llcAddress: "llcStreet", llcCity: "llcCity", llcState: "llcState", llcZip: "llcZip",
  taxYear: "taxYear", notes: "notes",
} as const;

/** Unlike the web form, a value we would drop or shorten is an error, because nobody is looking at the result. */
export function extensionFields(body: Record<string, unknown>) {
  const input: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(body)) {
    if (!Object.hasOwn(FIELDS, field)) throw new ApiProblem(400, "This field can't be set.", field);
    input[FIELDS[field as keyof typeof FIELDS]] = value;
  }
  const details = extensionDetails(input);
  for (const [field, column] of Object.entries(FIELDS)) {
    const sent = input[column];
    if (sent != null && String(sent).trim() !== String(details[column] ?? "")) {
      throw new ApiProblem(400, field === "taxYear" ? "Use a year like 2026." : "This value is too long or not text.", field);
    }
  }
  return details;
}

/** What we still need for the form. It never blocks payment. */
export function missingDetails(app: Pick<ExtensionApplication, "llcName" | "ein" | "llcStreet" | "llcCity" | "llcState" | "llcZip" | "taxYear">): string[] {
  return [
    !app.llcName && "LLC name",
    app.ein?.replace(/\D/g, "").length !== 9 && "9-digit EIN",
    !(app.llcStreet && app.llcCity && app.llcState && app.llcZip) && "full LLC address",
    !app.taxYear && "tax year",
  ].filter((detail) => detail !== false);
}

/** What the API shows. An explicit list, so new columns stay private. */
export function apiExtension(app: ExtensionApplication) {
  const status = extensionStatus(app);
  return {
    id: app.id,
    status,
    llcName: app.llcName,
    llcEin: app.ein,
    llcAddress: app.llcStreet,
    llcCity: app.llcCity,
    llcState: app.llcState,
    llcZip: app.llcZip,
    taxYear: app.taxYear,
    notes: app.notes,
    priceCents: app.paidAt ? app.amountPaid : EXTENSION_PRICE_CENTS,
    missing: status === "draft" ? missingDetails(app) : [],
    paidAt: app.paidAt,
    faxedAt: app.faxDeliveredAt,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
    dashboardUrl: `${env.appUrl}/partner/extensions`,
  };
}

/** partnerApi for these orders, which test keys can't make. */
export function extensionApi(route: string, handler: (ctx: ApiContext) => Promise<Response | object>) {
  return partnerApi(route, async (ctx) => {
    if (ctx.test) throw new ApiProblem(403, "Form 7004 orders need a live key. An order costs nothing until you submit it.");
    return handler(ctx);
  });
}

/** This partner's order, or 404. */
export async function ownExtension({ params, partner }: ApiContext) {
  const app = await prisma.extensionApplication.findFirst({ where: { id: params.id, partnerId: partner.id } });
  if (!app) throw new ApiProblem(404, "No Form 7004 order with this id.");
  return app;
}
