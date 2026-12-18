import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";

const HOUR = 60 * 60_000;
const LIMIT = 100;
type Window = { reports: Date[]; mutedUntil: Date; claim: string | null };
const fallback = new Map<string, Window>();

function record(previous: Window, now: Date, threshold: number) {
  const cutoff = now.getTime() - HOUR;
  const reports = [...previous.reports.filter(t => t.getTime() > cutoff), now].slice(-LIMIT);
  const claimed = previous.mutedUntil <= now && reports.length >= threshold;
  const next = claimed
    ? { reports, claim: randomUUID(), mutedUntil: new Date(now.getTime() + HOUR) }
    : { ...previous, reports };
  return { next, claimed };
}

function localClaim(key: string, threshold: number) {
  const now = new Date();
  fallback.forEach((value, k) => {
    if (value.reports.every(t => t.getTime() <= now.getTime() - HOUR)) fallback.delete(k);
  });
  const state = record(fallback.get(key) ?? { reports: [], mutedUntil: new Date(0), claim: null }, now, threshold);
  fallback.set(key, state.next);
  return { ...state, shared: false };
}

async function claimWindow(key: string, threshold: number) {
  if (!process.env.DATABASE_URL) return localClaim(key, threshold);
  try {
    return await prisma.$transaction(async tx => {
      // The upsert takes the row lock before we count reports, even for two cold starts.
      const [previous] = await tx.$queryRaw<Window[]>`
        INSERT INTO "OpsAlertWindow" ("key","reports","mutedUntil","updatedAt")
        VALUES (${key}, ARRAY[]::timestamp[], TIMESTAMP '1970-01-01', now() AT TIME ZONE 'UTC')
        ON CONFLICT ("key") DO UPDATE SET "updatedAt" = EXCLUDED."updatedAt"
        RETURNING "reports", "mutedUntil", "claim"`;
      const state = record(previous, new Date(), threshold);
      await tx.opsAlertWindow.update({ where: { key }, data: state.next });
      return { ...state, shared: true };
    }, { maxWait: 1500, timeout: 3000 });
  } catch {
    // A DB outage must not disable the alerts that warn about it.
    console.warn("[ops] alert window unavailable, using local cooldown");
    return localClaim(key, threshold);
  }
}

export async function notifyOnce(group: string, threshold: number, send: (count: number) => Promise<boolean>) {
  const key = createHash("sha256").update(group).digest("hex");
  const { next, claimed, shared } = await claimWindow(key, threshold);
  if (!claimed) return "deduped";
  // Never wait on Telegram inside a database transaction.
  try {
    if (await send(next.reports.length)) return "sent";
  } catch {
    // Delivery failed. Release only this attempt, preserving the rolling count.
  }
  if (shared) {
    await prisma.opsAlertWindow.updateMany({
      where: { key, claim: next.claim },
      data: { mutedUntil: new Date(0), claim: null },
    }).catch(() => console.warn("[ops] could not release alert cooldown"));
  } else {
    const current = fallback.get(key);
    if (current && current.claim === next.claim) current.mutedUntil = new Date(0);
  }
  return "delivery-failed";
}
