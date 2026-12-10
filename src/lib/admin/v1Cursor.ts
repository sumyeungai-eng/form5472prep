import { z } from "zod";

// Opaque keyset cursor for v1 inbox lists ordered by (timestamp desc, id desc):
// base64url JSON { at: ISO datetime, id }. Same idea as the v1 filings cursor.

const cursorSchema = z.object({ at: z.iso.datetime(), id: z.string().min(1) }).strict();

export type V1Cursor = { at: Date; id: string };

export function encodeV1Cursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify({ at: at.toISOString(), id }), "utf8").toString("base64url");
}

export function decodeV1Cursor(cursor: string): V1Cursor | null {
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    return parsed.success ? { at: new Date(parsed.data.at), id: parsed.data.id } : null;
  } catch {
    return null;
  }
}

// limit: default 25, clamped to 1..100 (same as the v1 filings list).
export function parseV1Limit(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return 25;
  const n = Number(raw);
  if (!Number.isInteger(n)) return null;
  return Math.min(100, Math.max(1, n));
}

// Fetch limit+1 rows, then call this to split off the page and next cursor.
export function v1Page<T extends { id: string }>(
  rows: T[],
  limit: number,
  at: (row: T) => Date,
): { page: T[]; nextCursor: string | null } {
  const hasNext = rows.length > limit;
  const page = hasNext ? rows.slice(0, limit) : rows;
  const last = page.at(-1);
  return { page, nextCursor: hasNext && last ? encodeV1Cursor(at(last), last.id) : null };
}
