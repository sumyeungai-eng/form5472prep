import { POST as clientLink } from "@/app/api/partner/filings/[id]/client-link/route";
import { POST as signLink } from "@/app/api/partner/filings/[id]/sign-link/route";
import { POST as saveSsn } from "@/app/api/filings/[id]/ssn/route";
import { ApiProblem, apiFiling, apiStatus, callRoute, clientEmailFrom, ownFiling, partnerApi, readObject } from "@/lib/partner/api";
import { INVITE_TTL_DAYS } from "@/lib/filingInvite";
import { payWithSavedCard } from "@/lib/partner/card";
import { rateLimit } from "@/lib/rateLimit";
import { testAdvance, testLink, testSsn, testSubmit } from "@/lib/partner/testMode";
import { ATTESTATION_TEXT, ATTESTATION_VERSION } from "@/lib/partner/attestationText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// client-link: the client fills in the draft. sign-link: the client checks and
// signs. owner-ssn: stored encrypted, only after payment, never returned.
// submit: charges the partner's saved card. Repeating it never charges twice.
// test-advance: test keys only. Moves a test filing to its next status.
export const POST = partnerApi("POST /filings/:id/:action", async (ctx) => {
  const started = performance.now();
  const { action } = ctx.params;
  if (!["client-link", "sign-link", "owner-ssn", "submit"].includes(action) && !(ctx.test && action === "test-advance")) {
    throw new ApiProblem(404, "No such endpoint.");
  }
  const filing = await ownFiling(ctx);
  if (action === "test-advance") {
    await testAdvance(filing);
    return apiFiling(await ownFiling(ctx));
  }
  const body = await readObject(ctx.req);

  if (action === "submit") {
    if (apiStatus(filing) !== "draft") return apiFiling(filing);
    if (!(await rateLimit("partner-submit", filing.id, 10, 60 * 60)).ok) {
      throw new ApiProblem(429, "Too many tries for this filing. Wait an hour, or pay for it on the dashboard.");
    }
    if (ctx.test) await testSubmit(filing, body.priceCents);
    else await payWithSavedCard(ctx.partner, filing, body.priceCents, started);
    const paid = await ownFiling(ctx);
    if (apiStatus(paid) === "draft") {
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
    if (apiStatus(filing) === "draft") throw new ApiProblem(409, "Add the SSN after the filing is paid.");
    if (ctx.test) return testSsn(body.ssn);
    const { last4 } = await (await callRoute(ctx, filing.id, "POST", saveSsn, { ssn: body.ssn, confirm: body.ssn })).json();
    return { ownerSsnLast4: last4 };
  }
  if (ctx.test) {
    if (action === "client-link" && apiStatus(filing) !== "draft") throw new ApiProblem(409, "The client intake link only works before payment. Use the sign link instead.");
    return testLink(ctx, body.clientEmail);
  }
  const email = clientEmailFrom(body.clientEmail ?? filing.user?.email, ctx);
  const { url } = await (await callRoute(
    ctx, filing.id, "POST", action === "sign-link" ? signLink : clientLink, { email, attestation: body.attestation },
  )).json();
  return { url, expiresInDays: INVITE_TTL_DAYS };
});
