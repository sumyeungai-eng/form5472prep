import crypto from "node:crypto";
import dns from "node:dns";
import https from "node:https";
import { BlockList, type LookupFunction } from "node:net";
import { Prisma } from "@prisma/client";
import { decryptPii, encryptPii } from "@/lib/crypto/pii";
import { prisma } from "@/lib/prisma";
import { apiStatus } from "./api";

// Status notices (webhooks) to a partner's own server. Contract: docs/partners-api.md.
// A cron compares each filing's API status with the last one noticed, so the code
// that changes a filing (signing, faxing, staff actions) knows nothing about this.

const TIMEOUT_MS = 10_000;
const MINUTE = 60_000;
// Wait after each failed try: 8 tries over about 23 hours.
const RETRY_MINUTES = [5, 15, 30, 60, 180, 360, 720];
export const LAST_TRY = RETRY_MINUTES.length;
const PER_RUN = 50;
const PER_PARTNER = 25; // so one partner's backlog leaves room for the others
const QUEUE_MS = 20_000; // leaves time to send before the function's 60 seconds are up
const AT_ONCE = 25;

/** Only a named public https host on the normal port. */
export function publicHttpsUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 500) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  // The last label must start with a letter, so no IP address in any spelling gets through.
  if (url.protocol !== "https:" || url.port || url.username || url.password || !/\.[a-z][a-z0-9-]*$/.test(url.hostname)) return null;
  return url;
}

export function cleanWebhookUrl(value: unknown): string | null {
  const url = publicHttpsUrl(value);
  if (!url) return null;
  url.hash = "";
  return url.href;
}

const NOT_PUBLIC = new BlockList();
for (const range of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
  "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
  "224.0.0.0/4", "240.0.0.0/4",
]) {
  const [address, prefix] = range.split("/");
  NOT_PUBLIC.addSubnet(address, Number(prefix));
}
export const isPublicIpv4 = (address: string) => !NOT_PUBLIC.check(address);

// Checked as the connection is made, so a name can't pass here and then point inside.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { family: 4 }, (err, address) => {
    const problem = err ?? (isPublicIpv4(address) ? null : new Error("not a public address"));
    if (problem) callback(problem, "", 4);
    else if (options.all) callback(null, [{ address, family: 4 }]);
    else callback(null, address, 4);
  });
};

export function sign(secret: string, body: string, seconds: number): string {
  return `t=${seconds},v1=${crypto.createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;
}

/** The HTTP status answered, or null for no answer. Never follows a redirect or reads the answer's text. */
function post(url: string, secret: string, body: string): Promise<number | null> {
  return new Promise((resolve) => {
    const req = https.request(url, {
      method: "POST",
      agent: false,
      family: 4,
      lookup: publicLookup,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "User-Agent": "Form5472Prep-Notices/1",
        "X-F5P-Signature": sign(secret, body, Math.floor(Date.now() / 1000)),
      },
    }, (res) => {
      resolve(res.statusCode ?? null);
      res.destroy();
    });
    req.on("error", () => resolve(null));
    // Some answers (an unexpected protocol upgrade) close the line with neither an error nor a response.
    req.on("close", () => resolve(null));
    req.end(body);
  });
}

const statusFields = {
  id: true, noticedStatus: true, testStatus: true, status: true, signaturePngKey: true, signedPdfKey: true, generatedPdfKey: true,
  reviewApprovedAt: true, reviewApprovedPdfKey: true,
} satisfies Prisma.FilingSelect;

/** Turn notices on, or change the address. Returns the new signing secret, shown once. */
export async function saveWebhook(partnerId: string, webhookUrl: string): Promise<string> {
  const secret = "f5p_whsec_" + crypto.randomBytes(32).toString("base64url");
  const webhookSecret = encryptPii(secret);
  await prisma.$transaction(async (tx) => {
    // Locked, so turning off at the same moment comes fully before or fully after this.
    const [now] = await tx.$queryRaw<{ webhookUrl: string | null }[]>`SELECT "webhookUrl" FROM "Partner" WHERE "id" = ${partnerId} FOR UPDATE`;
    if (!now?.webhookUrl) {
      // Start from today's statuses: only later changes are news.
      await tx.partnerNotice.deleteMany({ where: { partnerId, deliveredAt: null } });
      const ids: Record<string, string[]> = {};
      for (const f of await tx.filing.findMany({ where: { partnerId }, select: statusFields })) {
        (ids[apiStatus(f)] ??= []).push(f.id);
      }
      for (const [status, filings] of Object.entries(ids)) {
        // Raw, so updatedAt stays: partners list their filings by it.
        await tx.$executeRaw`UPDATE "Filing" SET "noticedStatus" = ${status} WHERE "id" IN (${Prisma.join(filings)})`;
      }
    }
    await tx.partner.update({ where: { id: partnerId }, data: { webhookUrl, webhookSecret } });
  });
  return secret;
}

/** Queue one notice for every filing whose status changed since the last look. */
export async function queueNotices(): Promise<number> {
  const stopAt = Date.now() + QUEUE_MS;
  // shortcut: reads every filing of partners with notices on; filter by updatedAt when they have thousands.
  const filings = await prisma.filing.findMany({
    where: { partner: { active: true, webhookUrl: { not: null } } },
    select: { ...statusFields, partnerId: true },
  });
  let queued = 0;
  for (const f of filings) {
    if (Date.now() > stopAt) break; // the next run picks up the rest
    const status = apiStatus(f);
    if (status === (f.noticedStatus ?? "draft")) continue;
    queued += await prisma.$transaction(async (tx) => {
      const claimed = await tx.$executeRaw`UPDATE "Filing" SET "noticedStatus" = ${status} WHERE "id" = ${f.id} AND "noticedStatus" IS NOT DISTINCT FROM ${f.noticedStatus}`;
      if (!claimed) return 0;
      // A late older notice would report a status that is no longer true.
      await tx.partnerNotice.deleteMany({ where: { filingId: f.id, deliveredAt: null } });
      await tx.partnerNotice.create({ data: { partnerId: f.partnerId!, filingId: f.id, status, nextAttemptAt: new Date() } });
      return 1;
    });
  }
  return queued;
}

export async function recordClientFinished(filingId: string, partnerId: string, testStatus: "draft" | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Lock in the same order as saveWebhook, which can update the filing after locking the partner.
    const [partner] = await tx.$queryRaw<{ active: boolean; webhookUrl: string | null }[]>`
      SELECT "active", "webhookUrl" FROM "Partner" WHERE "id" = ${partnerId} FOR SHARE
    `;
    const now = new Date();
    const { count } = await tx.filing.updateMany({
      where: { id: filingId, partnerId, status: "DRAFT", testStatus },
      data: { clientFinishedAt: now },
    });
    if (!count) return false;
    if (partner?.active && partner.webhookUrl) {
      await tx.partnerNotice.deleteMany({ where: { filingId, deliveredAt: null } });
      await tx.partnerNotice.create({ data: { partnerId, filingId, status: "client_finished", nextAttemptAt: now } });
    }
    return true;
  });
}

export type NoticeOutcome = "delivered" | "will_retry" | "gave_up" | "skipped";

/** Try one due notice. The next try is booked first, so a crash here only delays it. */
export async function sendNotice(id: string): Promise<NoticeOutcome> {
  const due = await prisma.partnerNotice.findUnique({ where: { id }, select: { attempts: true } });
  if (!due) return "skipped";
  const lastTry = due.attempts >= LAST_TRY;
  const booked = { attempts: due.attempts + 1, nextAttemptAt: new Date(Date.now() + (RETRY_MINUTES[due.attempts] ?? 5) * MINUTE) };
  const { count } = await prisma.partnerNotice.updateMany({
    where: { id, attempts: due.attempts, deliveredAt: null, nextAttemptAt: { lte: new Date() } },
    data: booked,
  });
  if (!count) return "skipped";
  // Read after the claim, so a changed address or secret is used at once.
  const notice = await prisma.partnerNotice.findUnique({
    where: { id },
    include: { partner: true, filing: { select: { testStatus: true, llcName: true, taxYears: true } } },
  });
  if (!notice?.partner.active || !notice.partner.webhookUrl || !notice.partner.webhookSecret) return "skipped";

  const clientFinished = notice.status === "client_finished";
  const body = JSON.stringify({
    id: notice.id,
    type: notice.filingId ? (clientFinished ? "filing.client_finished" : "filing.status_changed") : "test",
    createdAt: notice.createdAt,
    data: {
      filing: {
        id: notice.filingId ?? "test",
        test: !notice.filing || !!notice.filing.testStatus,
        status: clientFinished ? "draft" : notice.status,
        llcName: notice.filing ? notice.filing.llcName : "Example LLC",
        taxYears: notice.filing ? notice.filing.taxYears : [2025],
      },
    },
  });
  let secret;
  try {
    secret = decryptPii(notice.partner.webhookSecret);
  } catch {
    console.error("[partner-notice] signing secret can't be read", { partnerId: notice.partnerId });
  }
  const answer = secret ? await post(notice.partner.webhookUrl, secret, body) : null;
  const ok = answer !== null && answer >= 200 && answer < 300;
  const lastResult = !secret ? "Not sent, save your address again" : answer === null ? "No answer" : `Answered ${answer}`;
  const written = await prisma.partnerNotice.updateMany({
    // A failure counts only while this try is the newest: the partner may have booked the notice again meanwhile.
    where: { id, deliveredAt: null, ...(ok ? {} : booked) },
    data: { lastResult, ...(ok ? { deliveredAt: new Date() } : {}), ...(ok || lastTry ? { nextAttemptAt: null } : {}) },
  });
  if (!ok && !written.count) return "skipped";
  return ok ? "delivered" : lastTry ? "gave_up" : "will_retry";
}

/** Send what is due. One notice failing never stops the others. */
export async function sendDueNotices() {
  const waiting = await prisma.partnerNotice.findMany({
    where: { nextAttemptAt: { lte: new Date() }, partner: { active: true, webhookUrl: { not: null } } },
    orderBy: { nextAttemptAt: "asc" },
    select: { id: true, partnerId: true },
  });
  const perPartner: Record<string, number> = {};
  const due = waiting
    .filter(({ partnerId }) => (perPartner[partnerId] = (perPartner[partnerId] ?? 0) + 1) <= PER_PARTNER)
    .slice(0, PER_RUN);
  const outcomes: (NoticeOutcome | "error")[] = [];
  for (let i = 0; i < due.length; i += AT_ONCE) {
    outcomes.push(...await Promise.all(due.slice(i, i + AT_ONCE).map(({ id }) =>
      sendNotice(id).catch((err) => {
        console.error("[partner-notice] could not send", { id, error: err instanceof Error ? err.name : "unknown" });
        return "error" as const;
      }))));
  }
  const count = (outcome: NoticeOutcome | "error") => outcomes.filter((o) => o === outcome).length;
  return { delivered: count("delivered"), willRetry: count("will_retry"), gaveUp: count("gave_up"), errors: count("error") };
}
