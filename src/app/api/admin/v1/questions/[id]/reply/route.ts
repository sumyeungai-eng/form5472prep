import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { IdempotencyConflictError, withIdempotency } from "@/lib/admin/mutations";
import {
  parseQuestionReply,
  QuestionReplyError,
  sendV1QuestionReply,
} from "@/lib/admin/websiteQuestionActions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Emails a member of the public, so: a personal admin identity and an
// idempotency key are required, and a replayed key never sends twice.
export const POST = withAdminAuth(async (req, { principal, params }) => {
  if (principal.adminId === null) {
    return fail(
      403,
      "identity_required",
      "This action requires a personal admin account. Sign in with a magic link.",
    );
  }

  const body = (await req.json().catch(() => null)) as
    | { body?: unknown; reply?: unknown; idempotencyKey?: unknown }
    | null;
  const parsed = parseQuestionReply(body?.body ?? body?.reply);
  if (!parsed.ok) {
    return parsed.error === "empty"
      ? fail(400, "reply_empty", "Write a reply first.")
      : fail(400, "reply_too_long", "Reply is too long.");
  }

  const headerKey = req.headers.get("idempotency-key")?.trim() ?? "";
  const bodyKey = typeof body?.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  const idempotencyKey = headerKey || bodyKey;
  if (!idempotencyKey) {
    return fail(
      400,
      "idempotency_key_required",
      "An idempotency key is required for this side-effecting action",
    );
  }

  try {
    const { result, replayed } = await withIdempotency({
      key: idempotencyKey,
      scope: `question:${params.id}:reply`,
      adminId: principal.adminId,
      run: () => sendV1QuestionReply(params.id, parsed.reply, principal.email ?? null),
    });
    return ok({ ...result, replayed });
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return fail(
        409,
        "operation_in_progress",
        "An operation with this idempotency key is already in progress",
      );
    }
    if (error instanceof QuestionReplyError) {
      return fail(error.status, error.code, error.message);
    }
    throw error;
  }
});
