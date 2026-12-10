import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import {
  applyQuestionAction,
  isQuestionAction,
  loadV1QuestionDetail,
} from "@/lib/admin/websiteQuestionActions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export const GET = withAdminAuth(async (_req, { params }) => {
  const question = await loadV1QuestionDetail(params.id);
  if (!question) return fail(404, "not_found", "Question not found");
  return ok({ question }, NO_STORE);
});

// Same state changes as the web PATCH /api/admin/questions/[id].
export const PATCH = withAdminAuth(async (req, { params }) => {
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  const action = body?.action;
  if (!isQuestionAction(action)) {
    return fail(
      400,
      "invalid_action",
      "action must be one of read, unread, answered, unanswered, archive, unarchive",
    );
  }
  if ((await applyQuestionAction(params.id, action)) === "not_found") {
    return fail(404, "not_found", "Question not found");
  }
  const question = await loadV1QuestionDetail(params.id);
  if (!question) return fail(404, "not_found", "Question not found");
  return ok({ question }, NO_STORE);
});
