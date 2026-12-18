import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withCronAuth("traffic-retention", async () => {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const ipCutoff = new Date(now - 30 * day);
  const deleteCutoff = new Date(now - 90 * day);

  const pageViewIpsNulled = await prisma.pageView.updateMany({
    where: { createdAt: { lt: ipCutoff }, ip: { not: null } },
    data: { ip: null },
  });
  const visitorIpsNulled = await prisma.visitor.updateMany({
    where: { lastSeenAt: { lt: ipCutoff }, ip: { not: null } },
    data: { ip: null },
  });
  const pageViewsDeleted = await prisma.pageView.deleteMany({
    where: { createdAt: { lt: deleteCutoff } },
  });
  const visitorsDeleted = await prisma.visitor.deleteMany({
    where: {
      lastSeenAt: { lt: deleteCutoff },
      userId: null,
      views: { none: {} },
    },
  });

  await prisma.opsAlertWindow.deleteMany({
    where: { updatedAt: { lt: new Date(now - 7 * day) } },
  });

  return NextResponse.json({
    pageViewIpsNulled: pageViewIpsNulled.count,
    visitorIpsNulled: visitorIpsNulled.count,
    pageViewsDeleted: pageViewsDeleted.count,
    visitorsDeleted: visitorsDeleted.count,
  });
});
