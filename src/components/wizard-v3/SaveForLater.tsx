"use client";

import { useWizardText } from "@/components/wizard/useWizardText";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, Save, X } from "lucide-react";
import type { SaveForLaterMode } from "@/lib/saveForLater";
import { checkoutEmailSchema } from "@/lib/schemas";

// Secondary-button look shared by every mode of this control (partner/user
// exit link, and the anonymous "Save for later" toggle button), per spec.
const BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50";

const REASSURANCE = "Your progress is saved as you complete each step.";

// Renders in the wizard chrome for all three audiences (see saveForLaterMode
// in @/lib/saveForLater): a partner or signed-in customer gets a plain link
// out (no email flow — their identity already gives them a way back in); an
// anonymous customer gets a button that reveals an inline "email me a link"
// panel, since there is no dashboard for them to be sent to.
export function SaveForLater({
  filingId,
  mode,
  defaultEmail,
  partnerName,
  onBeforeLeave,
}: {
  filingId: string;
  mode: SaveForLaterMode;
  defaultEmail?: string | null;
  partnerName?: string | null;
  onBeforeLeave?: () => Promise<boolean>;
}) {
  const w = useWizardText();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [clientSaved, setClientSaved] = useState(false);

  // Partner's client: save the step, then point back to the invite link. No
  // email is collected and nothing is sent.
  if (mode.kind === "client") {
    const handleClientSave = async () => {
      setLeaving(true);
      setLeaveError(null);
      setClientSaved(false);
      try {
        if ((await onBeforeLeave?.()) === false) throw new Error("save failed");
        setClientSaved(true);
      } catch {
        setLeaveError(w("We could not save your changes. Try again."));
      }
      setLeaving(false);
    };
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={handleClientSave} disabled={leaving} className={`${BUTTON_CLASS} disabled:opacity-50`}>
          <Save className="h-4 w-4" aria-hidden="true" />
          {leaving ? w("Saving...") : w(mode.label)}
        </button>
        {clientSaved && (
          <p role="status" className="text-sm font-medium text-slate-700">
            {w("Your answers are saved. Use the same link from ")}{partnerName?.trim() || w("your provider")} {w(" to come back.")}</p>
        )}
        {leaveError && <span className="basis-full text-sm text-red-600">{leaveError}</span>}
      </div>
    );
  }

  if (mode.kind === "anonymous") {
    return (
      <AnonymousSaveForLater
        filingId={filingId}
        label={mode.label}
        defaultEmail={defaultEmail}
        onBeforeLeave={onBeforeLeave}
      />
    );
  }

  if (!onBeforeLeave) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Link href={mode.href} className={BUTTON_CLASS}>
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {w(mode.label)}
        </Link>
        <span className="text-xs text-slate-500">{w(REASSURANCE)}</span>
      </div>
    );
  }

  const beforeLeave = onBeforeLeave;
  const destinationHref = mode.href;

  async function handleLeave() {
    setLeaving(true);
    setLeaveError(null);
    try {
      const ok = await beforeLeave();
      if (ok) {
        router.push(destinationHref);
        return;
      }
      setLeaveError(w("We could not save your changes. Try again."));
    } catch {
      setLeaveError(w("We could not save your changes. Try again."));
    }
    setLeaving(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={handleLeave}
        disabled={leaving}
        className={`${BUTTON_CLASS} disabled:opacity-50`}
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        {leaving ? w("Saving...") : w(mode.label)}
      </button>
      <span className="text-xs text-slate-500">{w(REASSURANCE)}</span>
      {leaveError && <span className="basis-full text-sm text-red-600">{leaveError}</span>}
    </div>
  );
}

type SubmitStatus = "idle" | "submitting" | "sent" | "error";

function AnonymousSaveForLater({
  filingId,
  label,
  defaultEmail,
  onBeforeLeave,
}: {
  filingId: string;
  label: string;
  defaultEmail?: string | null;
  onBeforeLeave?: () => Promise<boolean>;
}) {
  const w = useWizardText();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [status, setStatus] = useState<SubmitStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("submitting");
    setError(null);
    setDraftSaved(false);
    try {
      if (onBeforeLeave) {
        const ok = await onBeforeLeave();
        if (!ok) {
          setStatus("error");
          setError(w("We could not save your changes. Try again."));
          return;
        }
        setDraftSaved(true);
      }
      const address = checkoutEmailSchema.safeParse(email);
      if (!address.success) {
        setStatus("error");
        setError(w("Enter a valid email address"));
        return;
      }
      const res = await fetch(`/api/filings/${filingId}/save-for-later`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address.data }),
      });
      if (res.status === 429) {
        setStatus("error");
        setError(w("Too many requests. Try again in a few minutes."));
        return;
      }
      if (!res.ok) {
        setStatus("error");
        setError(w("Something went wrong. Please try again."));
        return;
      }
      setStatus("sent");
    } catch {
      setStatus("error");
      setError(w("Something went wrong. Please try again."));
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setOpen(true)} className={BUTTON_CLASS}>
          <Save className="h-4 w-4" aria-hidden="true" />
          {w(label)}
        </button>
        <span className="text-xs text-slate-500">{w(REASSURANCE)}</span>
      </div>
    );
  }

  return (
    <div className="w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-slate-500">{w(REASSURANCE)}</p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={w("Dismiss")}
          className="shrink-0 text-slate-400 hover:text-slate-600"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {status === "sent" ? (
        <p className="mt-2 text-sm font-medium text-slate-700">
          {w("Link sent. Check your inbox to continue this filing.")}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-slate-700">
            {w("Enter your email to receive a link to this filing.")}</p>
          <form noValidate onSubmit={handleSubmit} className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="block min-w-[200px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm placeholder:text-slate-400 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <button
              type="submit"
              disabled={status === "submitting"}
              className={`${BUTTON_CLASS} disabled:opacity-50`}
            >
              {status === "submitting" ? w("Sending...") : w("Email me a link")}
            </button>
          </form>
          {draftSaved && <p role="status" className="mt-2 text-sm text-slate-700">{w("Your answers are saved.")}</p>}
          {status === "error" && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
        </>
      )}
    </div>
  );
}
