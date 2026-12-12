import { TaskError } from "./lease";

export async function withinDeadline<T>(
  ms: number,
  work: (signal: AbortSignal, remainingMs: () => number) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  parent?.throwIfAborted();
  if (ms <= 0) throw new TaskError("deadline_exceeded");
  const controller = new AbortController();
  const cutoff = performance.now() + ms;
  const expire = () => controller.abort(new TaskError("deadline_exceeded"));
  const timer = setTimeout(expire, ms);
  parent?.addEventListener("abort", expire, { once: true });
  const expired = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
  });
  try {
    return await Promise.race([
      work(controller.signal, () => Math.max(0, Math.floor(cutoff - performance.now()))),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", expire);
  }
}
