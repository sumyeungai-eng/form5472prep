// A Form 5472 filing is a relay: the partner prepares it, the client signs
// it, we fax it to the IRS. At any moment exactly one of those parties is
// holding the ball — this file names whose court it's in, from a single
// filing's status (plus the one bit of extra context, whether the client has
// already been invited, that splits DRAFT two ways).

import { clientFaxStatus, FAX_IN_PROGRESS_STATUSES } from "@/lib/fax/clientStatus";

export type Court = "you" | "client" | "irs" | "done";

export type Responsibility = { court: Court; label: string; hint: string };

// The statuses that belong to each court, for filtering (see
// src/lib/partner/filingList.ts#partnerFilingWhere). DRAFT appears under both
// "you" and "client" because responsibilityFor further splits it by whether
// the client has been invited to fill it in.
export const COURT_STATUSES: Record<Exclude<Court, "done"> | "done", string[]> = {
  you: ["DRAFT", "PAID", "PDF_GENERATED"],
  client: ["DRAFT", "SIGNATURE_PENDING"],
  irs: ["SIGNED_UPLOADED", ...FAX_IN_PROGRESS_STATUSES],
  done: ["CONFIRMED"],
};

export function responsibilityFor(f: {
  status: string;
  clientInviteSentAt: Date | null;
  signedPdfKey: string | null;
}): Responsibility {
  const delivery = clientFaxStatus(f.status);
  if (delivery === "in_progress") {
    return {
      court: "irs",
      label: "Filing with the IRS",
      hint: "Faxed, waiting on confirmation",
    };
  }
  if (delivery === "delivered") {
    return { court: "done", label: "Confirmed", hint: "Filed and confirmed" };
  }

  switch (f.status) {
    case "DRAFT":
      return f.clientInviteSentAt
        ? { court: "client", label: "With your client", hint: "Filling in their details" }
        : { court: "you", label: "Needs you", hint: "Finish the details" };
    case "PAID":
    case "PDF_GENERATED":
      return { court: "you", label: "Needs you", hint: "Send the sign link" };
    case "SIGNATURE_PENDING":
      return { court: "client", label: "With your client", hint: "Waiting for their signature" };
    case "SIGNED_UPLOADED":
      return { court: "irs", label: "Filing with the IRS", hint: "Ready to fax" };
    default:
      return { court: "you", label: "Needs you", hint: "Check this filing" };
  }
}
