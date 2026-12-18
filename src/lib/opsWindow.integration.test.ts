import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { notifyOnce } from "./opsWindow";
import { prisma } from "./prisma";
import { abandonedDraftAudience } from "./reminders";

// Opt in only on a disposable, migrated local PostgreSQL database.
const local = process.env.TEST_OPS_POSTGRES === "1" &&
  /^postgres(ql)?:\/\/[^/]*@127\.0\.0\.1:\d+\//.test(process.env.DATABASE_URL ?? "");

it.skipIf(!local)("claims once across concurrent transactions and releases after failure", async () => {
  const group = randomUUID();
  const send = vi.fn().mockResolvedValue(true);
  const warning = vi.spyOn(console, "warn");
  try {
    await Promise.all(Array.from({ length: 10 }, () => notifyOnce(group, 3, send)));
    expect(send).toHaveBeenCalledExactlyOnceWith(3);
    const failed = randomUUID();
    expect(await notifyOnce(failed, 1, async () => false)).toBe("delivery-failed");
    expect(await notifyOnce(failed, 1, send)).toBe("sent");
    expect(await notifyOnce(failed, 1, send)).toBe("deduped");
    expect(send).toHaveBeenLastCalledWith(2);
    expect(warning).not.toHaveBeenCalled();
  } finally { warning.mockRestore(); }
});

it.skipIf(!local)("excludes reserved reminder addresses before applying the limit", async () => {
  const llcName = randomUUID();
  await prisma.$transaction(async tx => {
    for (const domain of ["EXAMPLE.COM", "sub.example.net", "example.org", "realcompany.com"]) {
      await tx.filing.create({ data: {
        tier: "standard", llcName, user: { create: { email: llcName + "@" + domain } },
      } });
    }
    const result = await tx.filing.findMany({
      where: { ...abandonedDraftAudience(), llcName }, select: { user: { select: { email: true } } },
    });
    expect(result).toEqual([{ user: { email: llcName + "@realcompany.com" } }]);
    throw new Error("rollback fixtures");
  }).catch(error => { if (error.message !== "rollback fixtures") throw error; });
});
