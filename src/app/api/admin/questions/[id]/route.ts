import { NextResponse } from "next/server";
import { getAdminPrincipal } from "@/lib/admin/auth";
import {
  applyQuestionAction,
  emailQuestionReply,
  isQuestionAction,
  parseQuestionReply,
  recordQuestionReply,
} from "@/lib/admin/websiteQuestionActions";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin actions on a stored website question (/admin/questions/[id]).
// POST  { reply }   — email the answer to the visitor and record it.
// PATCH { action }  — read / unread / answered / unanswered / archive / unarchive.
// Logic shared with /api/admin/v1/questions/** (src/lib/admin/websiteQuestionActions.ts).

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const principal = await getAdminPrincipal(req).catch(() => null);
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { reply?: unknown } | null;
  const parsed = parseQuestionReply(body?.reply);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.error === "empty" ? "Write a reply first." : "Reply is too long." },
      { status: 400 },
    );
  }
  const reply = parsed.reply;

  const question = await prisma.websiteQuestion.findUnique({ where: { id: params.id } });
  if (!question) return NextResponse.json({ error: "not found" }, { status: 404 });

  try {
    await emailQuestionReply(question, reply);
  } catch (err) {
    console.error("[admin/questions] reply email failed", err);
    return NextResponse.json({ error: "The email could not be sent. Nothing was saved; try again." }, { status: 502 });
  }

  await recordQuestionReply(question, reply, principal.email ?? null);
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const principal = await getAdminPrincipal(req).catch(() => null);
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  const action = typeof body?.action === "string" ? body.action : "";
  if (!isQuestionAction(action)) {
    return NextResponse.json({ error: "invalid action" }, { status: 400 });
  }

  if ((await applyQuestionAction(params.id, action)) === "not_found") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
