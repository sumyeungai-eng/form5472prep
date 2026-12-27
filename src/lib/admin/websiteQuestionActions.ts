import type { WebsiteQuestionReply } from "@prisma/client";
import { sendWebsiteQuestionReplyEmail } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { isPaidStatus } from "@/lib/admin/websiteQuestions";

// Shared logic for the website-questions inbox. The cookie route
// (/api/admin/questions/[id]), the web pages (/admin/questions) and the
// bearer v1 API (/api/admin/v1/questions/**) all call these, so the two
// admin surfaces cannot drift apart.

// PATCH { action } state changes.
export const QUESTION_ACTIONS = {
  read: () => ({ readAt: new Date() }),
  unread: () => ({ readAt: null }),
  answered: () => ({ repliedAt: new Date() }),
  unanswered: () => ({ repliedAt: null }),
  archive: () => ({ archivedAt: new Date() }),
  unarchive: () => ({ archivedAt: null }),
} as const;
export type QuestionAction = keyof typeof QUESTION_ACTIONS;
export const QUESTION_ACTION_NAMES = Object.keys(QUESTION_ACTIONS) as QuestionAction[];

export function isQuestionAction(value: unknown): value is QuestionAction {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(QUESTION_ACTIONS, value);
}

// "not_found" when the question does not exist; nothing is written then.
export async function applyQuestionAction(id: string, action: QuestionAction): Promise<"ok" | "not_found"> {
  const exists = await prisma.websiteQuestion.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return "not_found";
  await prisma.websiteQuestion.update({ where: { id }, data: QUESTION_ACTIONS[action]() });
  return "ok";
}

export const MAX_QUESTION_REPLY = 10_000;

// Validates the typed reply exactly as the web reply form does.
export function parseQuestionReply(raw: unknown):
  | { ok: true; reply: string }
  | { ok: false; error: "empty" | "too_long" } {
  const reply = typeof raw === "string" ? raw.trim() : "";
  if (!reply) return { ok: false, error: "empty" };
  if (reply.length > MAX_QUESTION_REPLY) return { ok: false, error: "too_long" };
  return { ok: true, reply };
}

type QuestionForReply = {
  id: string;
  email: string;
  name: string | null;
  message: string;
  createdAt: Date;
  readAt: Date | null;
};

// Step 1 of a reply: email the visitor. Goes through sendEmail() with log kind
// "website_question_reply" (src/lib/email.ts). Throws when the email fails;
// nothing is recorded then. A website visitor need not have a User account,
// so there is no locale lookup.
export async function emailQuestionReply(question: QuestionForReply, reply: string): Promise<void> {
  await sendWebsiteQuestionReplyEmail({
    to: question.email,
    name: question.name,
    reply,
    originalMessage: question.message,
    askedAt: question.createdAt,
  });
}

// Step 2 of a reply: record it and mark the question answered (and read).
export async function recordQuestionReply(
  question: QuestionForReply,
  reply: string,
  sentBy: string | null,
): Promise<{ reply: WebsiteQuestionReply; repliedAt: Date }> {
  const now = new Date();
  const [created] = await prisma.$transaction([
    prisma.websiteQuestionReply.create({
      data: { questionId: question.id, body: reply, sentBy },
    }),
    prisma.websiteQuestion.update({
      where: { id: question.id },
      data: { repliedAt: now, readAt: question.readAt ?? now },
    }),
  ]);
  return { reply: created, repliedAt: now };
}

// ---- v1 (bearer) serialisation -------------------------------------------

export const QUESTION_PREVIEW_CHARS = 280;

export function questionPreview(message: string): string {
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > QUESTION_PREVIEW_CHARS ? `${flat.slice(0, QUESTION_PREVIEW_CHARS - 1)}…` : flat;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export type V1QuestionReply = {
  id: string;
  createdAt: string;
  body: string;
  fromVisitor: boolean;
  source: string;
  sentBy: string | null;
};

export function v1QuestionReply(r: {
  id: string;
  createdAt: Date;
  body: string;
  fromVisitor: boolean;
  source: string;
  sentBy: string | null;
}): V1QuestionReply {
  return {
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    body: r.body,
    fromVisitor: r.fromVisitor,
    source: r.source,
    sentBy: r.sentBy ?? null,
  };
}

export function v1QuestionState(q: { readAt: Date | null; repliedAt: Date | null; archivedAt: Date | null }) {
  return {
    unread: !q.readAt,
    answered: !!q.repliedAt,
    archived: !!q.archivedAt,
    readAt: iso(q.readAt),
    repliedAt: iso(q.repliedAt),
    archivedAt: iso(q.archivedAt),
  };
}

// Full question for GET /api/admin/v1/questions/[id] — the same data the web
// detail page shows (thread, orders with this email, earlier questions).
// Unlike the web page it does NOT mark the question read; send
// PATCH { action: "read" } for that. null = not found.
export async function loadV1QuestionDetail(id: string) {
  const question = await prisma.websiteQuestion.findUnique({
    where: { id },
    include: { replies: { orderBy: { createdAt: "asc" } } },
  });
  if (!question) return null;

  const [customer, earlier] = await Promise.all([
    prisma.user.findFirst({
      where: { email: { equals: question.email, mode: "insensitive" } },
      select: {
        filings: {
          where: { supersededAt: null, testStatus: null },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { id: true, llcName: true, taxYears: true, status: true, createdAt: true },
        },
      },
    }),
    prisma.websiteQuestion.findMany({
      where: { email: { equals: question.email, mode: "insensitive" }, id: { not: question.id } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, createdAt: true, message: true },
    }),
  ]);

  return {
    id: question.id,
    createdAt: question.createdAt.toISOString(),
    name: question.name ?? null,
    email: question.email,
    topic: question.topic ?? null,
    pageUrl: question.pageUrl ?? null,
    message: question.message,
    ...v1QuestionState(question),
    replies: question.replies.map(v1QuestionReply),
    hasAccount: !!customer,
    orders: (customer?.filings ?? []).map((f) => ({
      id: f.id,
      llcName: f.llcName ?? null,
      taxYears: f.taxYears,
      status: f.status,
      paid: isPaidStatus(f.status),
      createdAt: f.createdAt.toISOString(),
      startedAfterQuestion: f.createdAt > question.createdAt,
    })),
    earlierQuestions: earlier.map((e) => ({
      id: e.id,
      createdAt: e.createdAt.toISOString(),
      preview: questionPreview(e.message),
    })),
  };
}

export class QuestionReplyError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "QuestionReplyError";
  }
}

export type V1QuestionReplyResult = {
  questionId: string;
  repliedAt: string;
  // false only if the email went out but saving it failed; the email is NOT
  // re-sent on retry (the idempotency record keeps this result).
  recorded: boolean;
  reply: V1QuestionReply | null;
};

// The v1 reply, run inside withIdempotency. Throws QuestionReplyError before
// anything is sent (not found / email failed), which releases the
// idempotency reservation so the same key may be retried. Once the email has
// gone out it never throws, so the stored result blocks a second send.
export async function sendV1QuestionReply(
  id: string,
  reply: string,
  sentBy: string | null,
): Promise<V1QuestionReplyResult> {
  const question = await prisma.websiteQuestion.findUnique({ where: { id } });
  if (!question) throw new QuestionReplyError(404, "not_found", "Question not found");

  try {
    await emailQuestionReply(question, reply);
  } catch (err) {
    console.error("[admin/v1/questions] reply email failed", err);
    throw new QuestionReplyError(502, "email_failed", "The email could not be sent. Nothing was saved; try again.");
  }

  try {
    const recorded = await recordQuestionReply(question, reply, sentBy);
    return {
      questionId: question.id,
      repliedAt: recorded.repliedAt.toISOString(),
      recorded: true,
      reply: recorded.reply && typeof recorded.reply === "object" && "id" in recorded.reply
        ? v1QuestionReply(recorded.reply)
        : null,
    };
  } catch (err) {
    console.error("[admin/v1/questions] reply sent but not recorded", { questionId: question.id }, err);
    return { questionId: question.id, repliedAt: new Date().toISOString(), recorded: false, reply: null };
  }
}
