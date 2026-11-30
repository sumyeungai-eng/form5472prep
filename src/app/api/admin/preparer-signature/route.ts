import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAdminPrincipal } from "@/lib/admin/auth";
import { decodePngDataUrl, HOUSE_PREPARER_KEYS, isReadablePng, savedPreparerImageKey } from "@/lib/admin/preparerImages";
import { prisma } from "@/lib/prisma";
import { get as getStorageObject, put } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Personal images default to the caller's account. scope=house is shared by
// all authenticated admins, including shared-password sessions.
// Replaced/deleted house/personal image blobs are intentionally kept for the audit trail.
function imageKind(req: Request) {
  const kind = new URL(req.url).searchParams.get("kind");
  if (kind === "name") return { key: "preparerNameKey" as const, label: "name" as const };
  if (kind === null || kind === "signature") return { key: "preparerSignatureKey" as const, label: "signature" as const };
  return null;
}

function imageScope(req: Request) {
  const scope = new URL(req.url).searchParams.get("scope");
  return scope === null || scope === "personal" ? "personal" : scope === "house" ? "house" : null;
}

// Persist intent before changing the reference. Keep the original entry immutable
// on failure (including DELETE retries), with a separate outcome sidecar.
async function auditedChange(auditKey: string, entry: Record<string, unknown>, change: () => Promise<unknown>) {
  await put(auditKey, Buffer.from(JSON.stringify(entry)), "application/json");
  try {
    await change();
  } catch (err) {
    try {
      await put(`${auditKey}.failed.json`, Buffer.from(JSON.stringify({
        auditKey, status: "failed", reason: "database change failed", failedAt: new Date().toISOString(),
      })), "application/json");
    } catch (auditErr) {
      console.error("[preparer-signature] failed audit outcome write failed", { auditKey, error: auditErr });
    }
    throw err;
  }
}

export async function POST(req: Request) {
  const image = imageKind(req);
  const scope = imageScope(req);
  const principal = await getAdminPrincipal(req).catch(() => null);
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!image) return NextResponse.json({ error: "unknown image kind" }, { status: 400 });
  if (!scope) return NextResponse.json({ error: "unknown image scope" }, { status: 400 });
  if (scope === "personal" && !principal.adminId) {
    return NextResponse.json({ error: "Sign in with your own admin email to save images" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const bytes = decodePngDataUrl(body?.png);
  if (!bytes || !(await isReadablePng(bytes))) {
    return NextResponse.json({ error: `The preparer ${image.label} image is invalid. Draw it again or upload a valid PNG (up to 1 MB, 4000×2000 pixels).` }, { status: 400 });
  }

  const field = image.label === "name" ? "preparer_name" : "preparer_signature";
  const stamp = `${Date.now()}_${randomUUID().slice(0, 8)}`;
  const key = scope === "house" ? `house_${field}_${stamp}.png` : savedPreparerImageKey(principal.adminId!, field, stamp);
  try {
    await put(key, bytes, "image/png");
    if (scope === "house") {
      const settingKey = HOUSE_PREPARER_KEYS[image.label];
      const previous = await prisma.appSetting.findUnique({ where: { key: settingKey } });
      await auditedChange(`${key}.audit.json`, {
        actor: principal.adminId ?? "shared", source: "admin", scope, action: "save", field,
        before: previous?.value ?? null, after: key, changedAt: new Date().toISOString(),
      }, () => prisma.appSetting.upsert({ where: { key: settingKey }, create: { key: settingKey, value: key }, update: { value: key } }));
      return NextResponse.json({ ok: true });
    }
    const previous = await prisma.admin.findUnique({ where: { id: principal.adminId! }, select: { [image.key]: true } });
    // FilingChangeLog has a required filing FK. Keep an immutable, account-
    // scoped audit sidecar instead: the same field/key metadata, no PNG data,
    // and no fabricated filing or schema change to save a personal image.
    await auditedChange(`${key}.audit.json`, {
      adminId: principal.adminId,
      source: "admin",
      scope, action: "save",
      field,
      before: previous?.[image.key] ?? null,
      after: { [image.key]: key, savedBy: principal.email },
      changedAt: new Date().toISOString(),
    }, () => prisma.admin.update({ where: { id: principal.adminId! }, data: { [image.key]: key } }));
  } catch (err) {
    console.error("[preparer-signature] image save failed", err);
    return NextResponse.json({ error: "Could not save the preparer image. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

export async function GET(req: Request) {
  const image = imageKind(req);
  const scope = imageScope(req);
  const principal = await getAdminPrincipal(req).catch(() => null);
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!image) return NextResponse.json({ error: "unknown image kind" }, { status: 400 });
  if (!scope) return NextResponse.json({ error: "unknown image scope" }, { status: 400 });
  let key: string | null | undefined;
  if (scope === "house") {
    key = (await prisma.appSetting.findUnique({ where: { key: HOUSE_PREPARER_KEYS[image.label] } }))?.value;
  } else if (principal.adminId) {
    const admin = await prisma.admin.findUnique({
      where: { id: principal.adminId },
      select: { preparerSignatureKey: true, preparerNameKey: true },
    });
    key = admin?.[image.key];
  }
  if (!key) return NextResponse.json({ error: `no saved ${image.label}` }, { status: 404 });
  const bytes = await getStorageObject(key).catch(() => null);
  if (!bytes) return NextResponse.json({ error: `no saved ${image.label}` }, { status: 404 });
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "image/png", "Cache-Control": "no-store",
      ...(scope === "house" ? { "X-Preparer-Image-Version": key } : {}),
    },
  });
}

export async function DELETE(req: Request) {
  const image = imageKind(req);
  const scope = imageScope(req);
  const principal = await getAdminPrincipal(req).catch(() => null);
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!image) return NextResponse.json({ error: "unknown image kind" }, { status: 400 });
  if (!scope) return NextResponse.json({ error: "unknown image scope" }, { status: 400 });
  if (scope === "house") {
    try {
      const settingKey = HOUSE_PREPARER_KEYS[image.label];
      const previous = await prisma.appSetting.findUnique({ where: { key: settingKey } });
      await auditedChange(`house_preparer_${image.label}_${Date.now()}_${randomUUID().slice(0, 8)}.png.audit.json`, {
        actor: principal.adminId ?? "shared", source: "admin", scope, action: "delete", field: `preparer_${image.label}`,
        before: previous?.value ?? null, after: null, changedAt: new Date().toISOString(),
      }, () => prisma.appSetting.deleteMany({ where: { key: settingKey } }));
    } catch (err) {
      console.error("[preparer-signature] house image delete failed", err);
      return NextResponse.json({ error: "Could not delete the preparer image. Please try again." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  }
  if (!principal.adminId) {
    return NextResponse.json({ error: "Sign in with your own admin email to delete images" }, { status: 403 });
  }
  try {
    const previous = await prisma.admin.findUnique({ where: { id: principal.adminId }, select: { [image.key]: true } });
    const auditKey = savedPreparerImageKey(principal.adminId, `preparer_${image.label}`, `${Date.now()}_${randomUUID().slice(0, 8)}`);
    await auditedChange(`${auditKey}.audit.json`, {
      adminId: principal.adminId, source: "admin", scope, action: "delete", field: `preparer_${image.label}`,
      before: previous?.[image.key] ?? null, after: null, changedAt: new Date().toISOString(),
    }, () => prisma.admin.update({ where: { id: principal.adminId! }, data: { [image.key]: null } }));
  } catch (err) {
    console.error("[preparer-signature] personal image delete failed", err);
    return NextResponse.json({ error: "Could not delete the preparer image. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
