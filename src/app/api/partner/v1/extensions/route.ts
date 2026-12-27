import { NextResponse } from "next/server";
import { idempotencyKeyOf, readObject, readPage } from "@/lib/partner/api";
import { apiExtension, createExtension, extensionApi, extensionFields } from "@/lib/partner/extensions";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = extensionApi("GET /extensions", async ({ req, partner }) => {
  const { where, args, answer } = readPage(req);
  return answer(await prisma.extensionApplication.findMany({ where: { partnerId: partner.id, ...where }, ...args }), apiExtension);
});

// Costs nothing until it is submitted.
export const POST = extensionApi("POST /extensions", async ({ req, partner }) => {
  const details = extensionFields(await readObject(req));
  const { app, created } = await createExtension(partner, details, idempotencyKeyOf(req));
  return NextResponse.json(apiExtension(app), { status: created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
});
