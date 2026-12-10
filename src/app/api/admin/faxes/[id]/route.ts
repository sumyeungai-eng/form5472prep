import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { applyFaxAction } from "@/lib/admin/faxInbox";
import { prisma } from "@/lib/prisma";
import { del } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Logic shared with /api/admin/v1/faxes/[id] (src/lib/admin/faxInbox.ts).
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const result = await applyFaxAction(params.id, () => req.json());
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const fax = await prisma.receivedFax.findUnique({
    where: { id: params.id },
    select: { id: true, pdfKey: true },
  });
  if (!fax) return NextResponse.json({ error: "not found" }, { status: 404 });

  await prisma.receivedFax.delete({ where: { id: fax.id } });
  if (fax.pdfKey) {
    try {
      await del(fax.pdfKey);
    } catch {}
  }
  return NextResponse.json({ ok: true });
}
