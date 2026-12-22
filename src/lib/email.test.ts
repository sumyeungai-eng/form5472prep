import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ORDER_CONFIRMATION_INTRO, sendEmail, sendFaxDeliveredEmail, sendFilingSignedAdminEmail, sendMagicLinkEmail, sendOrderConfirmationEmail, sendPrepaidDraftEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { finalizeFaxDelivered, type FaxFinalizeFiling } from "@/lib/fax/finalize";
import { prisma } from "@/lib/prisma";

const { findEmailLog, createInviteClaim, queryRaw } = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  findEmailLog: vi.fn<(query: { where: Prisma.EmailLogWhereInput }) => Promise<{ id: string } | null>>(async () => null),
  createInviteClaim: vi.fn<(query: Prisma.IdempotencyRecordCreateManyArgs) => Promise<{ count: number }>>(async () => ({ count: 1 })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: queryRaw,
    emailLog: {
      create: vi.fn(async () => ({ id: "synthetic-log" })),
      findFirst: findEmailLog,
    },
    idempotencyRecord: { createMany: createInviteClaim },
    // The partner-client guard in sendEmail finds no partner filing.
    filing: {
      findUnique: async () => null, findFirst: async () => null, count: async () => 0,
      updateMany: vi.fn(), update: vi.fn(),
    },
  },
}));
vi.mock("@/lib/admin/mutations", () => ({ logFilingChange: vi.fn() }));
vi.mock("@/lib/apns", () => ({ apnsConfigured: () => false }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://example.test/auth/synthetic-token" }));
vi.mock("@/lib/partnerBrand", () => ({ brandForFiling: async () => null }));
vi.mock("@/lib/pdf/faxReceipt", () => ({ generateFaxReceiptPdf: async () => new Uint8Array([37, 80, 68, 70]) }));
vi.mock("@/lib/storage", () => ({ putPdf: vi.fn(), get: vi.fn() }));

let PREVIEW_DIR = "";

const LATE_SENTENCE =
  "This return is being filed after its due date. We include a reasonable-cause statement explaining why.";
const EXTENSION_UNCLEAR_SENTENCE =
  "We are checking whether an extension was filed for this year. We will confirm before anything is sent.";

function slugifySubject(subject: string) {
  return subject
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120) || "email";
}

async function usePreviewDir() {
  PREVIEW_DIR = await mkdtemp(join(tmpdir(), "order-confirmation-email-previews-"));
  process.env.EMAIL_PREVIEW_DIR = PREVIEW_DIR;
}

async function readRenderedOrderEmail(result: unknown, subject = "Order confirmed - Form5472 Prep filing (2024)") {
  const slug = slugifySubject(subject);
  const expectedHtmlPath = join(PREVIEW_DIR, `${slug}.html`);
  const expectedTextPath = join(PREVIEW_DIR, `${slug}.txt`);
  expect(result).toMatchObject({
    preview: true,
    htmlPath: expectedHtmlPath,
    textPath: expectedTextPath,
  });

  return {
    html: await readFile(expectedHtmlPath, "utf8"),
    text: await readFile(expectedTextPath, "utf8"),
  };
}

function minimalOrderArgs() {
  return {
    email: "alex@example.com",
    llcName: "Example Holdings LLC",
    taxYears: [2024],
    tier: "standard" as const,
    amountPaidCents: 14900,
    faxService: true,
    portalLink: "https://form5472prep.com/portal/sample",
  };
}

describe("Resend idempotency header", () => {
  const key = "cs_test_extra:admin_extra_payment";

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    { kind: "admin_extra_payment", idempotencyKey: key, expectedHeaders: { "Idempotency-Key": key } },
    { kind: "extra_payment.prefill_draft", idempotencyKey: key, expectedHeaders: { "Idempotency-Key": key } },
    { kind: "admin_extra_payment", idempotencyKey: undefined, expectedHeaders: {} },
    { kind: "order_confirmation", idempotencyKey: "cs_test_order:order_confirmation", expectedHeaders: {} },
  ])("sends the expected headers for $kind with key $idempotencyKey", async ({ kind, idempotencyKey, expectedHeaders }) => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: "mail1" }));
    vi.stubGlobal("fetch", fetchMock);

    await sendEmail({
      to: "admin@example.com",
      subject: "Payment received",
      html: "<p>Payment received</p>",
      text: "Payment received",
      log: { kind, idempotencyKey },
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      Authorization: "Bearer test-key",
      "Content-Type": "application/json",
      ...expectedHeaders,
    });
  });
});

describe("prepaid draft email", () => {
  afterEach(async () => {
    delete process.env.EMAIL_PREVIEW_DIR;
    if (PREVIEW_DIR) await rm(PREVIEW_DIR, { recursive: true, force: true });
    PREVIEW_DIR = "";
  });

  it("sends byte-identical Resend requests with the same key at different clock times", async () => {
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    queryRaw.mockResolvedValue([{ id: "draft1", userId: "u1", partnerId: null, savedEmail: "buyer@example.com" }]);
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ id: "mail1" }));
    vi.stubGlobal("fetch", fetchMock);
    const { makeMagicLink } = await vi.importActual<typeof import("@/lib/magicLink")>("@/lib/magicLink");
    const createdAt = new Date("2026-12-17T10:00:00Z");
    const key = "cs_extra:extra_payment.prefill_draft";
    const send = () => sendPrepaidDraftEmail({
      email: "buyer@example.com", userId: "u1", filingId: "draft1", llcName: "Acme LLC", taxYear: 2025, amountCents: 9900,
      link: makeMagicLink("u1", createdAt), signal: new AbortController().signal, idempotencyKey: key,
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(createdAt);
      await send();
      vi.setSystemTime(new Date(createdAt.getTime() + 120_000));
      await send();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [first, second] = fetchMock.mock.calls.map(([, request]) => request);
      expect(first?.headers).toHaveProperty("Idempotency-Key", key);
      expect(second?.headers).toEqual(first?.headers);
      expect(second?.body).toBe(first?.body);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      queryRaw.mockReset();
    }
  });

  it("explains the received payment and links to the pre-filled return", async () => {
    await usePreviewDir();
    const link = "https://example.test/auth/token?next=%2Ffilings%2Fdraft1%2Fedit";
    const subject = "Your 2025 Form 5472 return is ready to finish";
    await sendPrepaidDraftEmail({
      email: "buyer@example.com", userId: "u1", filingId: "draft1", llcName: "Acme & Partners LLC",
      taxYear: 2025, amountCents: 12345, link, signal: new AbortController().signal, idempotencyKey: "cs_extra:extra_payment.prefill_draft",
    });
    const text = await readFile(join(PREVIEW_DIR, `${slugifySubject(subject)}.txt`), "utf8");
    const html = await readFile(join(PREVIEW_DIR, `${slugifySubject(subject)}.html`), "utf8");
    expect(text).toContain("We've received your $123.45 payment for Acme & Partners LLC.");
    expect(text).toContain("Your LLC and owner details are already filled in.");
    expect(text).toContain("tax year 2025");
    expect(text).toContain(link);
    expect(html).toContain("$123.45 payment for Acme &amp; Partners LLC");
    expect(html).toContain(link);
    expect(text).not.toContain(env.adminEmail);
  });

  it("tells a $99 pre-order customer that we will email them, and how to finish early", async () => {
    await usePreviewDir();
    await sendPrepaidDraftEmail({
      email: "buyer@example.com", userId: "u1", filingId: "draft1", llcName: "Acme LLC", taxYear: 2026, amountCents: 9900, preorder: true,
      link: "https://example.test/auth/token", signal: new AbortController().signal, idempotencyKey: "k",
    });
    const text = await readFile(join(PREVIEW_DIR, `${slugifySubject("Your 2026 pre-order is confirmed")}.txt`), "utf8");
    expect(text).toContain("already copied in");
    expect(text).toContain("We'll email you in January, once the IRS releases the 2026 Form 1120");
    expect(text).toContain("If your LLC closed before 31 December 2026, tick final return and add the closing date to finish now.");
    expect(text).not.toContain("ready to finish");
  });
});

describe("order confirmation email", () => {
  afterEach(async () => {
    delete process.env.EMAIL_PREVIEW_DIR;
    if (PREVIEW_DIR) await rm(PREVIEW_DIR, { recursive: true, force: true });
    PREVIEW_DIR = "";
  });

  it("itemizes the prepaid year in both receipt formats and keeps retail receipts unchanged", async () => {
    await usePreviewDir();
    const prepaid = await readRenderedOrderEmail(await sendOrderConfirmationEmail({
      ...minimalOrderArgs(), prepaid: true, amountPaidCents: 9900, taxYears: [2024, 2025],
    }), "Order confirmed - Form5472 Prep filing (2024, 2025)");
    expect(prepaid.html).toContain("Additional tax year (prepaid)");
    expect(prepaid.text).toContain("Additional tax year (prepaid): $99.00");
    for (const body of [prepaid.html, prepaid.text]) {
      expect(body.match(/\$99\.00/g)).toHaveLength(2);
      expect(body).not.toContain("$149");
      expect(body).not.toMatch(/Standard —|Tier: Standard/);
    }

    const retail = await readRenderedOrderEmail(await sendOrderConfirmationEmail(minimalOrderArgs()));
    for (const body of [retail.html, retail.text]) {
      expect(body).toContain("Standard");
      expect(body.match(/\$149\.00/g)).toHaveLength(2);
      expect(body).not.toContain("Additional tax year (prepaid)");
    }
  });

  it("renders the reasonable-cause sentence when required", async () => {
    await usePreviewDir();

    const rendered = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail({
        ...minimalOrderArgs(),
        requiresReasonableCause: true,
      }),
    );

    expect(rendered.html).toContain(LATE_SENTENCE);
    expect(rendered.text).toContain(LATE_SENTENCE);
  });

  it("omits late-filing wording when reasonable cause is not required", async () => {
    await usePreviewDir();

    const rendered = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail({
        ...minimalOrderArgs(),
        requiresReasonableCause: false,
      }),
    );

    expect(rendered.html).not.toContain(LATE_SENTENCE);
    expect(rendered.text).not.toContain(LATE_SENTENCE);
    expect(rendered.html).not.toMatch(/diirsp|delinquent/i);
    expect(rendered.text).not.toMatch(/diirsp|delinquent/i);
  });

  it("renders the extension-unclear sentence when extension status needs review", async () => {
    await usePreviewDir();

    const rendered = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail({
        ...minimalOrderArgs(),
        extensionUnclear: true,
      }),
    );

    expect(rendered.html).toContain(EXTENSION_UNCLEAR_SENTENCE);
    expect(rendered.text).toContain(EXTENSION_UNCLEAR_SENTENCE);
  });

  it("keeps the existing output clean when neither optional flag is set", async () => {
    await usePreviewDir();

    const existingCallerShape = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail(minimalOrderArgs()),
    );

    const withoutNoticeShape = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail({
        ...minimalOrderArgs(),
        requiresReasonableCause: false,
        extensionUnclear: false,
      }),
    );

    expect(existingCallerShape).toEqual(withoutNoticeShape);
    expect(existingCallerShape.html).not.toContain(LATE_SENTENCE);
    expect(existingCallerShape.text).not.toContain(LATE_SENTENCE);
    expect(existingCallerShape.html).not.toContain(EXTENSION_UNCLEAR_SENTENCE);
    expect(existingCallerShape.text).not.toContain(EXTENSION_UNCLEAR_SENTENCE);
    expect(existingCallerShape.html).not.toMatch(/<p[^>]*>\s*<\/p>/i);
  });

  it("promises a ready-to-sign package in under 3 days on Express orders only, never 'filed in under 3 days'", async () => {
    await usePreviewDir();
    const express = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail({ ...minimalOrderArgs(), tier: "express" }),
    );
    expect(express.html).toContain("ready for you to check and sign in under 3 days from your order");
    expect(express.text).toContain("Express order: your reviewed filing package will be ready for you to check and sign in under 3 days from your order.");
    expect(express.html).not.toMatch(/(filed|faxed|submitted) in under 3 days/i);
    expect(express.html).not.toContain("one business day");
    expect(express.html).toContain("$199");

    const standard = await readRenderedOrderEmail(
      await sendOrderConfirmationEmail(minimalOrderArgs()),
    );
    expect(standard.html).not.toContain("under 3 days");
    expect(standard.text).not.toContain("under 3 days");
  });
});

describe("partner order receipt prices", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const receiptCases = [
    { amountPaidCents: 24800, amounts: [149, 99, 248], adjustmentLabel: null },
    { amountPaidCents: 14800, amounts: [99, 49, 148], adjustmentLabel: null },
    { amountPaidCents: 20000, amounts: [99, 49, 52, 200], adjustmentLabel: "Adjustment" },
    { amountPaidCents: 12025, amounts: [99, 49, -27.75, 120.25], adjustmentLabel: "Discount" },
  ];

  it.each([undefined, "p1"].flatMap((partnerId) => receiptCases.map((receipt) => ({ partnerId, ...receipt }))))(
    "reconciles a two-year Standard partner order paid $amountPaidCents cents with partnerId $partnerId",
    async ({ partnerId, amountPaidCents, amounts: expectedAmounts, adjustmentLabel }) => {
      vi.stubEnv("RESEND_API_KEY", "test-key");
      vi.stubEnv("EMAIL_PREVIEW_DIR", "");
      vi.spyOn(prisma.filing, "findUnique").mockResolvedValue({
        id: "partner_filing", partnerId: "p1", llcName: "Example Holdings LLC",
        partner: { email: "alex@example.com" },
      } as never);
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "mail1" }), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);

      await sendOrderConfirmationEmail({
        ...minimalOrderArgs(), filingId: "partner_filing", partnerId, taxYears: [2024, 2025], amountPaidCents,
      });

      expect(fetchMock).toHaveBeenCalledOnce();
      const mail = JSON.parse(fetchMock.mock.calls[0][1].body) as { to: string; html: string; text: string };
      expect(mail.to).toBe("alex@example.com");
      for (const body of [mail.html, mail.text]) {
        const amounts = Array.from(body.matchAll(/(-?)\$(\d+(?:\.\d{2})?)/g), (match) => Number(`${match[1]}${match[2]}`));
        expect(amounts).toEqual(expectedAmounts);
        expect(amounts.slice(0, -1).reduce((sum, amount) => sum + Math.round(amount * 100), 0)).toBe(amountPaidCents);
        if (adjustmentLabel) expect(body).toContain(adjustmentLabel);
        else expect(body).not.toMatch(/Adjustment|Discount/);
      }
      if (partnerId === undefined) {
        expect(prisma.filing.findUnique).toHaveBeenCalledWith({ where: { id: "partner_filing" }, select: { partnerId: true } });
      }
    },
  );

  it("keeps retail receipt rows unchanged", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "mail1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendOrderConfirmationEmail({
      ...minimalOrderArgs(), partnerId: null, taxYears: [2024, 2025], amountPaidCents: 24800,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const mail = JSON.parse(fetchMock.mock.calls[0][1].body) as { html: string; text: string };
    for (const body of [mail.html, mail.text]) {
      const amounts = Array.from(body.matchAll(/\$(\d+(?:\.\d{2})?)/g), (match) => Number(match[1]));
      expect(amounts).toEqual([149, 99, 248]);
      expect(body).not.toMatch(/Adjustment|Discount/);
    }
  });
});

describe("release gate copy (PR 1)", () => {
  afterEach(async () => {
    delete process.env.EMAIL_PREVIEW_DIR;
    if (PREVIEW_DIR) await rm(PREVIEW_DIR, { recursive: true, force: true });
    PREVIEW_DIR = "";
  });

  const read = async (result: unknown) => {
    const r = result as { htmlPath: string; textPath: string };
    return { html: await readFile(r.htmlPath, "utf8"), text: await readFile(r.textPath, "utf8") };
  };

  it("order_confirmation: the intro is the review sentence and no copy offers the generated package", async () => {
    expect(ORDER_CONFIRMATION_INTRO).toBe(
      "Our team is reviewing your package. We'll email you a link to check and sign it when it's ready.",
    );
    await usePreviewDir();
    for (const pdfBytes of [null, new Uint8Array([37, 80, 68, 70])]) {
      const { html, text } = await read(
        await sendOrderConfirmationEmail({
          ...minimalOrderArgs(),
          filingId: "filing_1",
          pdfBytes,
          signatures: [{ page: 1, label: "Form 1120" } as never],
        }),
      );
      expect(html).toContain("Our team is reviewing your package.");
      expect(text).toContain(ORDER_CONFIRMATION_INTRO);
      for (const body of [html, text]) {
        expect(body).not.toMatch(/view the generated package|Review the generated package|generated PDF in your portal/i);
      }
    }
  });

  it("order_confirmation: plain-text copy snapshot", async () => {
    await usePreviewDir();
    const { text } = await read(
      await sendOrderConfirmationEmail({ ...minimalOrderArgs(), filingId: "filing_1", pdfBytes: new Uint8Array([37, 80, 68, 70]) }),
    );
    expect(text).toMatchSnapshot();
  });

  it("magic_link: no longer offers to download the generated PDF", async () => {
    await usePreviewDir();
    const { html, text } = await read(
      await sendMagicLinkEmail("alex@example.com", "https://form5472prep.com/auth/tok?next=%2Ffilings%2Ff1", "Example Holdings LLC"),
    );
    expect(html).not.toMatch(/download the generated PDF/i);
    expect(text).not.toMatch(/download the generated PDF/i);
    expect(html).toContain("check and sign it once it");
  });
});

describe("sendWebsiteQuestionReplyEmail", () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
    delete process.env.EMAIL_PREVIEW_DIR;
  });

  it("greets by first name, escapes the reply and quotes the original question", async () => {
    dir = await mkdtemp(join(tmpdir(), "question-reply-"));
    process.env.EMAIL_PREVIEW_DIR = dir;
    const { sendWebsiteQuestionReplyEmail } = await import("@/lib/email");
    const result = (await sendWebsiteQuestionReplyEmail({
      to: "visitor@example.test",
      name: "Ana Lopez",
      reply: "Yes, you need to file.\n\nSee <our guide> & pricing.",
      originalMessage: "Do I need to file Form 5472?",
      askedAt: new Date("2026-10-01T10:00:00Z"),
    })) as { htmlPath: string; textPath: string };
    const html = await readFile(result.htmlPath, "utf8");
    const text = await readFile(result.textPath, "utf8");

    expect(html).toContain("Hello Ana,");
    expect(html).toContain("See &lt;our guide&gt; &amp; pricing.");
    expect(html).not.toContain("<our guide>");
    expect(html).toContain("Do I need to file Form 5472?");
    expect(html).toContain("October 1, 2026");
    expect(text).toContain("Hello Ana,");
    expect(text).toContain("> Do I need to file Form 5472?");
  });
});

describe("fax delivered customer attachment", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([false, true])("bytes supplied = %s: attachment and matching copy", async (withCopy) => {
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.stubEnv("TRUSTPILOT_AFS_BCC", "synthetic@invite.trustpilot.com");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "synthetic-email" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { sendFaxDeliveredEmail } = await import("@/lib/email");
    const bytes = new Uint8Array([37, 80, 68, 70]);
    await sendFaxDeliveredEmail({
      email: "owner@example.test", llcName: "Synthetic LLC", taxYears: [2024, 2025],
      portalLink: "https://example.test/portal", signedPdfBytes: withCopy ? bytes : undefined,
      filingId: "filing_1", reviewInvite: true,
    });
    const payload = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(payload.attachments).toEqual(withCopy ? [{ filename: "Synthetic LLC - Form 5472 - 2024, 2025 - filed.pdf", content: Buffer.from(bytes).toString("base64"), content_type: "application/pdf" }] : undefined);
    expect(payload).not.toHaveProperty("bcc");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const afs = JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(afs.to).toBe("synthetic@invite.trustpilot.com");
    expect(afs).not.toHaveProperty("attachments");
    expect(payload.html.includes("A copy of your signed forms is attached")).toBe(withCopy);
    expect(payload.text.includes("A copy of your signed forms is attached")).toBe(withCopy);
    expect(payload.html).toContain("your portal");
    expect(payload.text).toContain("your portal");
  });

  it.each([
    { ownerSsnLast4: "1234", ownerSsnCiphertext: null },
    { ownerSsnLast4: null, ownerSsnCiphertext: "synthetic-ciphertext" },
    { ownerSsnLast4: null, ownerSsnCiphertext: null },
  ])("attaches the receipt, protects forms with SSN markers $ownerSsnLast4/$ownerSsnCiphertext, and deep-links to documents", async (ssn) => {
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "synthetic-email" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { sendFaxDeliveredEmail } = await import("@/lib/email");
    const receipt = new Uint8Array([37, 80, 68, 70, 1]);
    const forms = new Uint8Array([37, 80, 68, 70, 2]);
    await sendFaxDeliveredEmail({
      email: "owner@example.test", llcName: "Synthetic LLC", taxYears: [2025],
      locale: "en",
      portalLink: "https://example.test/auth/synthetic-token?existing=1",
      filingId: "f1", receiptPdfBytes: receipt, signedPdfBytes: forms, ...ssn,
    });
    const payload = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(payload.attachments[0]).toEqual({
      filename: "Synthetic LLC - Form 5472 - 2025 - fax receipt.pdf",
      content: Buffer.from(receipt).toString("base64"), content_type: "application/pdf",
    });
    const hasSsn = !!(ssn.ownerSsnLast4 || ssn.ownerSsnCiphertext);
    expect(payload.attachments).toHaveLength(hasSsn ? 1 : 2);
    if (hasSsn) {
      expect(payload.text).not.toContain("A copy of your signed forms is attached");
      expect(payload.html).not.toContain("A copy of your signed forms is attached");
    }
    for (const body of [payload.html, payload.text]) {
      expect(body).toContain("Download the exact forms we faxed and your fax receipt from your portal.");
      expect(body).toContain("%2Ffilings%2Ff1%23documents");
    }
    const href = payload.html.match(/href="([^"]+next=[^"]+)"/)?.[1].replace(/&amp;/g, "&");
    const magic = new URL(href!);
    expect(magic.pathname).toBe("/auth/synthetic-token");
    expect(magic.searchParams.get("existing")).toBe("1");
    expect(magic.searchParams.get("next")).toBe("/filings/f1#documents");
    expect(new URL(magic.searchParams.get("next")!, magic.origin).hash).toBe("#documents");
  });

  it.each([0, 20 * 1024 * 1024, 20 * 1024 * 1024 + 1])("keeps the signed-copy size cap at 20 MiB (%s bytes)", async (size) => {
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "synthetic-email" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { sendFaxDeliveredEmail } = await import("@/lib/email");
    await sendFaxDeliveredEmail({
      email: "owner@example.test", llcName: "Synthetic LLC", taxYears: [2025],
      portalLink: "https://example.test/auth/token", filingId: "f1",
      signedPdfBytes: new Uint8Array(size), receiptPdfBytes: new Uint8Array([1]),
    });
    const payload = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(payload.attachments).toHaveLength(size === 20 * 1024 * 1024 ? 2 : 1);
  });
});

describe("fax delivered Trustpilot invitation", () => {
  const afsAddress = "synthetic@invite.trustpilot.com";
  const delivery = {
    email: "owner@example.test",
    recipientName: "Ana Silva",
    llcName: "Synthetic LLC",
    taxYears: [2025],
    filingId: "filing_1",
    portalLink: "https://example.test/auth/synthetic-token",
    receiptPdfBytes: new Uint8Array([37, 80, 68, 70]),
    reviewInvite: true,
  };
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.stubEnv("TRUSTPILOT_AFS_BCC", afsAddress);
    fetchMock.mockReset().mockImplementation(async () => Response.json({ id: "customer-email" }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends the unchanged customer message and a separate data-only AFS message", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: "customer-email" }));
    fetchMock.mockResolvedValueOnce(Response.json({ id: "afs-email" }));
    await expect(sendFaxDeliveredEmail(delivery)).resolves.toEqual({ id: "customer-email" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const customerBody = fetchMock.mock.calls[0][1]!.body as string;
    const customer = JSON.parse(customerBody);
    expect(customer.to).toBe(delivery.email);
    expect(customer).not.toHaveProperty("bcc");
    expect(customerBody).not.toContain("application/json+trustpilot");
    expect(customerBody).toContain(delivery.portalLink);
    expect(customer.attachments).toHaveLength(1);

    const afs = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
    expect(afs).toEqual({
      from: expect.any(String),
      reply_to: expect.any(String),
      to: afsAddress,
      subject: "Review invitation",
      text: "Review invitation request.",
      html: '<script type="application/json+trustpilot">{"recipientEmail":"owner@example.test","recipientName":"Ana Silva","referenceId":"filing_1"}</script>',
    });

    await sendFaxDeliveredEmail({ ...delivery, reviewInvite: false });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1]!.body).toBe(customerBody);
  });

  it("logs an AFS failure and returns the successful customer delivery", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(Response.json({ id: "customer-email" }));
    fetchMock.mockResolvedValueOnce(new Response("AFS failure", { status: 500 }));

    await expect(sendFaxDeliveredEmail(delivery)).resolves.toEqual({ id: "customer-email" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith("[email] Trustpilot invitation failed", expect.any(Error));
  });

  it("sends one invitation across two fax finalizations for the same filing", async () => {
    const filing: FaxFinalizeFiling = {
      id: delivery.filingId, status: "FAXED", faxStatus: "queued", faxJobId: "fax_1",
      llcName: delivery.llcName, llcEin: null, ownerName: delivery.recipientName, taxYears: delivery.taxYears,
      signedPdfKey: null, isFinalReturn: false, dissolvedAt: null,
      userId: "user_1", user: { id: "user_1", email: delivery.email },
    };
    const facts = {
      faxId: "fax_1", submittedAtIso: "2026-12-13T10:00:00Z", deliveredAtIso: "2026-12-13T10:03:00Z",
      pageCount: 7, durationSecs: 95, from: null, to: null,
    };
    vi.mocked(prisma.filing.updateMany).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 });
    const createLog = vi.mocked(prisma.emailLog.create);
    createLog.mockClear();
    findEmailLog.mockResolvedValueOnce(null).mockImplementationOnce(async ({ where }) => {
      const previous = createLog.mock.calls.some(([{ data }]) =>
        data.filingId === where.filingId && data.kind === "trustpilot_invite" && data.status === "sent",
      );
      return previous ? { id: "previous-invite" } : null;
    });

    const first = await finalizeFaxDelivered(filing, facts, { source: "webhook" });
    // A forced re-fax puts the same filing back in FAXED with a new job ID.
    const refax = await finalizeFaxDelivered({ ...filing, faxJobId: "fax_2" }, { ...facts, faxId: "fax_2" }, { source: "poll" });

    const finalized = { claimed: true, receiptStored: true, customerEmailed: true, adminEmailed: true };
    expect([first, refax]).toEqual([finalized, finalized]);
    expect(findEmailLog).toHaveBeenLastCalledWith({
      where: {
        filingId: filing.id,
        AND: [{ OR: [{ status: "sent" }, { resendId: { not: null } }] }],
        // Pre-split filings were invited by BCC on fax_delivered.
        OR: [
          { kind: "trustpilot_invite" },
          { kind: "fax_delivered", createdAt: { lt: new Date("2026-12-12T17:25:00Z") } },
        ],
      },
      select: { id: true },
    });
    expect(createLog.mock.calls.map(([{ data }]) => data.kind)).toEqual([
      "fax_delivered", "trustpilot_invite", "admin_fax_delivered", "fax_delivered", "admin_fax_delivered",
    ]);
    const recipients = fetchMock.mock.calls.map(([, request]) => JSON.parse(request!.body as string).to);
    expect(recipients.filter((to) => to === afsAddress)).toHaveLength(1);
  });

  it("uses a unique filing claim when finalizations overlap before either invite is logged", async () => {
    const started = Promise.withResolvers<void>();
    const reserved = Promise.withResolvers<{ count: number }>();
    createInviteClaim.mockClear().mockImplementationOnce(() => {
      started.resolve();
      return reserved.promise;
    }).mockResolvedValueOnce({ count: 0 });

    const first = sendFaxDeliveredEmail(delivery);
    await started.promise;
    await sendFaxDeliveredEmail(delivery);
    reserved.resolve({ count: 1 });
    await first;

    expect(createInviteClaim).toHaveBeenCalledTimes(2);
    const reservation = {
      data: { scope: "trustpilot_invite", key: delivery.filingId, expiresAt: expect.any(Date) },
      skipDuplicates: true,
    };
    expect(createInviteClaim).toHaveBeenNthCalledWith(1, reservation);
    expect(createInviteClaim).toHaveBeenNthCalledWith(2, reservation);
    const recipients = fetchMock.mock.calls.map(([, request]) => JSON.parse(request!.body as string).to);
    expect(recipients.filter((to) => to === afsAddress)).toHaveLength(1);
  });

  it.each(["lookup", "claim"])("skips AFS without throwing if the dedupe %s fails", async (step) => {
    const failure = new Error("Database unavailable");
    const dedupe = step === "lookup" ? findEmailLog : createInviteClaim;
    dedupe.mockRejectedValueOnce(failure);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(sendFaxDeliveredEmail(delivery)).resolves.toEqual({ id: "customer-email" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[email] Trustpilot invitation dedupe failed", failure);
  });

  it("skips AFS when the customer delivery fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Customer email failure", { status: 500 }));
    await expect(sendFaxDeliveredEmail(delivery)).rejects.toThrow("Customer email failure");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "a branded filing", overrides: { brand: { name: "Demo Partner" } } },
    { label: "an unbranded partner filing", overrides: { isPartnerFiling: true } },
    { label: "an admin resend", overrides: { logKind: "fax_delivered_resend" } },
    { label: "a delivery without a filing ID", overrides: { filingId: undefined } },
  ])("skips AFS for $label", async ({ overrides }) => {
    await sendFaxDeliveredEmail({ ...delivery, ...overrides });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("drops the AFS message if the shared mail guard detects a partner filing", async () => {
    vi.spyOn(prisma.filing, "findUnique").mockResolvedValue({
      id: delivery.filingId,
      llcName: delivery.llcName,
      partner: { email: "desk@partner.test" },
    } as never);
    await sendFaxDeliveredEmail(delivery);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const customer = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(customer.to).toBe("desk@partner.test");
    expect(customer.html).not.toContain("application/json+trustpilot");
  });

  it("skips AFS when the address is blank", async () => {
    vi.stubEnv("TRUSTPILOT_AFS_BCC", "");
    await sendFaxDeliveredEmail(delivery);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("filing signed admin email", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([false, true])("sends the admin alert and links (re-sign: %s)", async (reSign) => {
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.mocked(prisma.emailLog.create).mockClear();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "synthetic-email" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const adminLink = "https://example.test/admin/filings/filing_1";
    const placeSignatureLink = `${adminLink}/place-signature`;

    await sendFilingSignedAdminEmail({
      filingId: "filing_1",
      llcName: "Example Holdings LLC",
      taxYears: [2024, 2025],
      signerName: "Jane Q. Owner",
      reSign,
      partnerName: "Example Agency",
      adminLink,
      placeSignatureLink,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(payload.to).toBe(env.adminEmail);
    expect(payload.subject).toBe(`[Filing ${reSign ? "re-signed" : "signed"}] Example Holdings LLC — 2024, 2025`);
    for (const body of [payload.text, payload.html]) {
      for (const value of ["Example Holdings LLC", "2024, 2025", "Jane Q. Owner", "Example Agency", adminLink, placeSignatureLink, "Place the preparer signature and fax."]) {
        expect(body).toContain(value);
      }
    }
    expect(payload.text).toContain(`Re-sign: ${reSign ? "Yes" : "No"}`);
    expect(payload.html).toContain("Internal notification");
    expect(payload.html).toContain(`href="${adminLink}"`);
    expect(payload.html).toContain(`href="${placeSignatureLink}"`);
    expect(prisma.emailLog.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ kind: "admin_filing_signed", filingId: "filing_1", to: env.adminEmail, status: "sent" }),
      select: { id: true },
    });
    const log = vi.mocked(prisma.emailLog.create).mock.calls[0][0]!;
    expect(log.data.kind).toMatch(/^admin_/);
  });
});
