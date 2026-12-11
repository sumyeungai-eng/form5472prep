import { Prisma } from "@prisma/client";

const RETRY_DELAY_MS = 100;

export function isTransientDbError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  return typeof err === "object" && err !== null && "code" in err &&
    (err.code === "P1001" || err.code === "P2024");
}

// Retry one failed read. Never pass an operation with write side effects.
export async function withDbRetry<T>(read: () => PromiseLike<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (!isTransientDbError(err)) throw err;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  return read();
}
