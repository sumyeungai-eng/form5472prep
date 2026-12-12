import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withinDeadline } from "./deadline";
import { TaskError } from "./lease";

export function withOutboxWrite<T>(
  work: (tx: Prisma.TransactionClient, signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  remainingMs: () => number,
): Promise<T> {
  const budget = Math.min(5_000, remainingMs());
  return withinDeadline(budget, (writeSignal, timeLeft) => prisma.$transaction(async (tx) => {
    const checkDeadline = () => {
      writeSignal.throwIfAborted();
      if (!timeLeft()) throw new TaskError("deadline_exceeded");
    };
    checkDeadline();
    await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(timeLeft())}, true)`;
    checkDeadline();
    const result = await work(tx, writeSignal);
    // Throw inside the transaction so a claim that resolves after cancellation
    // rolls back the lease and its attempt increment.
    checkDeadline();
    return result;
  }, { maxWait: 8_000, timeout: budget }), signal);
}
