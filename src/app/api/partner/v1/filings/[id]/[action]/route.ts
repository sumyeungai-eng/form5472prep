import { POST as clientLink } from "@/app/api/partner/filings/[id]/client-link/route";
import { POST as signLink } from "@/app/api/partner/filings/[id]/sign-link/route";
import { POST as saveSsn } from "@/app/api/filings/[id]/ssn/route";
import { ApiProblem, apiFiling, apiStatus, callRoute, clientEmailFrom, ownFiling, partnerApi, readObject } from "@/lib/partner/api";
import { INVITE_TTL_DAYS } from "@/lib/filingInvite";
import { payWithSavedCard } from "@/lib/partner/card";
import { rateLimit } from "@/lib/rateLimit";
import { ATTESTATION_TEXT, ATTESTATION_VERSION } from "@/lib/partner/attestationText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// client-link: the client fills in the draft. sign-link: the client checks and
// signs. owner-ssn: stored encrypted, only after payment, never returned.
// submit: charges the partner's saved card. Repeating it never charges twice.
export const POST = partnerApi("POST /filings/:id/:action", async (ctx) => {
  const started = performance.now();
  const { action } = ctx.params;
  if (action !== "client-link" && action !== "sign-link" && action !== "owner-ssn" && action !== "submit") throw new ApiProblem(404, "No such endpoint.");
  const filing = await ownFiling(ctx);
  const body = await readObject(ctx.req);

  if (action === "submit") {
    if (filing.status !== "DRAFT") return apiFiling(filing);
    if (!(await rateLimit("partner-submit", filing.id, 10, 60 * 60)).ok) {
      throw new ApiProblem(429, "Too many tries for this filing. Wait an hour, or pay for it on the dashboard.");
    }
    await payWithSavedCard(ctx.partner, filing, body.priceCents, started);
    const paid = await ownFiling(ctx);
    if (paid.status === "DRAFT") {
      throw new ApiProblem(409, "We received a payment but could not match it to this draft. Our team has been told. Don't pay again.");
    }
    return apiFiling(paid);
  }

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
