import { POST as clientLink } from "@/app/api/partner/filings/[id]/client-link/route";
import { POST as signLink } from "@/app/api/partner/filings/[id]/sign-link/route";
import { POST as saveSsn } from "@/app/api/filings/[id]/ssn/route";
import { ApiProblem, apiStatus, callRoute, clientEmailFrom, ownFiling, partnerApi, readObject } from "@/lib/partner/api";
import { INVITE_TTL_DAYS } from "@/lib/filingInvite";
import { ATTESTATION_TEXT, ATTESTATION_VERSION } from "@/lib/partner/attestationText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// client-link: the client fills in the draft. sign-link: the client checks and
// signs. owner-ssn: stored encrypted, only after payment, never returned.
export const POST = partnerApi("POST /filings/:id/:action", async (ctx) => {
  const { action } = ctx.params;
  if (action !== "client-link" && action !== "sign-link" && action !== "owner-ssn") throw new ApiProblem(404, "No such endpoint.");
  const filing = await ownFiling(ctx);
  const body = await readObject(ctx.req);

  // Said here because the dashboard's own wording talks about its pages.
  if (action === "sign-link" && apiStatus(filing) !== "ready_to_sign") {
    throw new ApiProblem(409, "You can get a sign link only while the status is ready_to_sign.");
  }
  if (action === "sign-link" && body.attestation !== ATTESTATION_VERSION) {
    throw new ApiProblem(400, `Send "attestation": "${ATTESTATION_VERSION}" to confirm: ${ATTESTATION_TEXT}`, "attestation");
  }
  if (action === "owner-ssn") {
    if (filing.status === "DRAFT") throw new ApiProblem(409, "Add the SSN after the filing is paid.");
    const { last4 } = await (await callRoute(ctx, filing.id, "POST", saveSsn, { ssn: body.ssn, confirm: body.ssn })).json();
    return { ownerSsnLast4: last4 };
  }
  const email = clientEmailFrom(body.clientEmail ?? filing.user?.email, ctx.partner);
  const { url } = await (await callRoute(
    ctx, filing.id, "POST", action === "sign-link" ? signLink : clientLink, { email, attestation: body.attestation },
  )).json();
  return { url, expiresInDays: INVITE_TTL_DAYS };
});
