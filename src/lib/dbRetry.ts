import { Prisma } from "@prisma/client";

const RETRY_DELAY_MS = 100;

export function dbConnectivityErrorCode(err: unknown) {
  if (err instanceof Prisma.PrismaClientInitializationError) return "PrismaClientInitializationError";
  if (typeof err === "object" && err !== null && "code" in err) {
    const { code } = err;
    if (code === "P1001" || code === "P1002" || code === "P2024") return code;
  }
  return undefined;
}

export function isTransientDbError(err: unknown): boolean {
  const code = dbConnectivityErrorCode(err);
  return code !== undefined && code !== "P1002";
}

// Retry one failed read. Never pass an operation with write side effects.
export async function withDbRetry<T>(
  read: () => PromiseLike<T>,
  { shouldRetry = isTransientDbError, onRetry }: {
    shouldRetry?: (error: unknown) => boolean;
    onRetry?: (error: unknown) => void;
  } = {},
): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (!shouldRetry(err)) throw err;
    onRetry?.(err);
  }
  await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  return read();
}
