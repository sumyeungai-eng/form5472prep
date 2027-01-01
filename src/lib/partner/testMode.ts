import { PDFDocument } from "pdf-lib";
import { validateSsn } from "@/lib/crypto/ssn";
import { INVITE_TTL_DAYS } from "@/lib/filingInvite";
import { partnerChargeCents } from "@/lib/pricing";
import { partnerWaitMessage } from "@/lib/preorder";
import { prisma } from "@/lib/prisma";
import { apiStatus, ApiProblem, clientEmailFrom, testPageUrl, type ApiContext, type ApiFilingStatus, type ownFiling } from "./api";
import { confirmPrice } from "./card";

// What the paid steps do for a test key. Drafts use the real save route, so their
// checks are the real ones. From submit on, only Filing.testStatus moves: the row
// itself stays an unpaid, hidden draft (see the schema), and no email is sent.
// shortcut: test filings are never deleted; add a cleanup when there are thousands.

type TestFiling = Awaited<ReturnType<typeof ownFiling>>;

const NEXT: Partial<Record<ApiFilingStatus, ApiFilingStatus>> = {
  in_review: "ready_to_sign", ready_to_sign: "signed", signed: "faxed", faxed: "confirmed",
};

async function move(filing: TestFiling, to: ApiFilingStatus) {
  const { count } = await prisma.filing.updateMany({
    // updatedAt: an edit since we read it may have changed the price.
    where: { id: filing.id, status: "DRAFT", testStatus: filing.testStatus, updatedAt: filing.updatedAt }, data: { testStatus: to },
  });
  if (!count) throw new ApiProblem(409, "This filing changed. Get it again before you retry.");
}

export async function testSubmit(filing: TestFiling, priceCents: unknown) {
  const wait = partnerWaitMessage(filing);
  if (wait) throw new ApiProblem(409, wait, "taxYears");
  confirmPrice(partnerChargeCents(filing), priceCents);
  await move(filing, "in_review");
}

/** Stands in for our work, the client's signature and the fax: one status forward per call. */
export async function testAdvance(filing: TestFiling) {
  const next = NEXT[apiStatus(filing)];
  if (!next) throw new ApiProblem(409, "Only a submitted filing that isn't confirmed yet can move on.");
  await move(filing, next);
}

/** Checked like the real one, and never stored. */
export function testSsn(value: unknown) {
  const ssn = validateSsn(String(value ?? ""));
  if (!ssn.ok) throw new ApiProblem(400, ssn.error, "ssn");
  return { ownerSsnLast4: ssn.last4 };
}

export function testLink(ctx: ApiContext, clientEmail: unknown) {
  if (clientEmail !== undefined) clientEmailFrom(clientEmail, ctx);
  return { url: testPageUrl(), expiresInDays: INVITE_TTL_DAYS };
}

export async function testPdf(): Promise<Response> {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("TEST DOCUMENT. Not a tax return. Nothing was sent to the IRS.", { x: 50, y: 700, size: 14 });
  return new Response(Buffer.from(await pdf.save()), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="test.pdf"', "Cache-Control": "private, no-store" },
  });
}
