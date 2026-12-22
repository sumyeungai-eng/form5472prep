/** A valid ?t=<seconds>, else null. In its own file: client code must not import videos.ts, which holds every transcript. */
export function startFromQuery(t: string | string[] | null | undefined, durationSeconds: number): number | null {
  return typeof t === "string" && /^\d+$/.test(t) && Number(t) < durationSeconds ? Number(t) : null;
}
