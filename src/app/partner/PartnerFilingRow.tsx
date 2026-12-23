"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Pencil, CheckCircle2, Copy, Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Court } from "@/lib/partner/responsibility";
import { ATTESTATION_TEXT, ATTESTATION_VERSION } from "@/lib/partner/attestationText";
import { canDeleteFiling } from "@/lib/partner/canDelete";

// Visual language for "whose court is it in" — reused from PartnerStatCards'
// palette (amber = you, sky = client, navy/accent = the IRS, emerald = done).
const COURT_STYLES: Record<Court, { edge: string; chip: string }> = {
  you: { edge: "border-l-amber-500", chip: "bg-amber-50 text-amber-800" },
  client: { edge: "border-l-sky-500", chip: "bg-sky-50 text-sky-800" },
  irs: { edge: "border-l-accent", chip: "bg-accent-50 text-accent" },
  done: { edge: "border-l-emerald-500", chip: "bg-emerald-50 text-emerald-800" },
};

// Statuses where the unsigned PDF exists and no signature has been captured —
// i.e. it's the right time to send/copy the client's sign link.
const CAN_SEND_SIGN_LINK = ["PDF_GENERATED", "PAID"];

export function PartnerFilingRow({
  id,
  llcName,
  clientEmail,
  taxYears,
  tierLabel,
  updatedAt,
  court,
  responsibilityLabel,
  responsibilityHint,
  status,
  hasSignature,
  signedPdfKey,
  archived,
  clientInvitedAgo,
  canEmailClient,
}: {
  id: string;
  llcName: string | null;
  clientEmail: string | null;
  taxYears: number[];
  tierLabel: string;
  updatedAt: string;
  court: Court;
  responsibilityLabel: string;
  responsibilityHint: string;
  status: string;
  hasSignature: boolean;
  signedPdfKey: string | null;
  archived: boolean;
  clientInvitedAgo: string | null;
  canEmailClient: boolean; // the partner switched on emails in their name
}) {
  const router = useRouter();
  const [showCopy, setShowCopy] = useState(false);
  const [copyEmailInput, setCopyEmailInput] = useState(clientEmail ?? "");
  const [attested, setAttested] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [copyConfirmed, setCopyConfirmed] = useState(false);

  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [showClientCopy, setShowClientCopy] = useState(false);
  const [clientCopyEmailInput, setClientCopyEmailInput] = useState(clientEmail ?? "");
  const [clientCopying, setClientCopying] = useState(false);
  const [clientCopyError, setClientCopyError] = useState<string | null>(null);
  const [clientCopiedLink, setClientCopiedLink] = useState<string | null>(null);
  const [clientCopyConfirmed, setClientCopyConfirmed] = useState(false);

  const [emailing, setEmailing] = useState(false);
  const [emailedTo, setEmailedTo] = useState<string | null>(null);

  const isDraft = status === "DRAFT";
  const canSendSignLink = CAN_SEND_SIGN_LINK.includes(status) && !hasSignature;
  const canInviteClient = isDraft && !archived;
  const canDelete = canDeleteFiling({ status, signedPdfKey });

  async function copySignLink() {
    if (!copyEmailInput.includes("@")) {
      setCopyError("Enter a valid client email");
      return;
    }
    setCopying(true);
    setCopyError(null);
    try {
      const res = await fetch(`/api/partner/filings/${id}/sign-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: copyEmailInput, attestation: ATTESTATION_VERSION }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Could not create link");
      }
      const body = await res.json();
      const url: string = body.url;
      try {
        await navigator.clipboard.writeText(url);
        setCopyConfirmed(true);
        setCopiedLink(null);
        setTimeout(() => setCopyConfirmed(false), 4000);
      } catch {
        // Clipboard write failed (e.g. no permission) — fall back to a
        // readonly input the user can select and copy manually.
        setCopiedLink(url);
      }
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : "Could not create link");
    } finally {
      setCopying(false);
    }
  }

  async function copyClientLink() {
    if (!clientCopyEmailInput.includes("@")) {
      setClientCopyError("Enter a valid client email");
      return;
    }
    setClientCopying(true);
    setClientCopyError(null);
    try {
      const res = await fetch(`/api/partner/filings/${id}/client-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: clientCopyEmailInput }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Could not create link");
      }
      const body = await res.json();
      const url: string = body.url;
      try {
        await navigator.clipboard.writeText(url);
        setClientCopyConfirmed(true);
        setClientCopiedLink(null);
        setTimeout(() => setClientCopyConfirmed(false), 4000);
      } catch {
        // Clipboard write failed (e.g. no permission) — fall back to a
        // readonly input the user can select and copy manually.
        setClientCopiedLink(url);
      }
      router.refresh();
    } catch (err) {
      setClientCopyError(err instanceof Error ? err.message : "Could not create link");
    } finally {
      setClientCopying(false);
    }
  }

  async function emailLink(scope: "edit" | "sign") {
    const [email, setError, close, route] =
      scope === "sign"
        ? ([copyEmailInput, setCopyError, setShowCopy, "send-sign-link"] as const)
        : ([clientCopyEmailInput, setClientCopyError, setShowClientCopy, "send-client-link"] as const);
    if (!email.includes("@")) {
      setError("Enter a valid client email");
      return;
    }
    setEmailing(true);
    setEmailedTo(null);
    setError(null);
    // Emailing makes a new link, so one shown for copying stops working.
    setCopiedLink(null);
    setClientCopiedLink(null);
    try {
      const res = await fetch(`/api/partner/filings/${id}/${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, ...(scope === "sign" ? { attestation: ATTESTATION_VERSION } : {}) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          res.status >= 500
            ? "The email was not sent, and earlier links to this filing may have stopped working. Copy a new link, or try again later."
            : (body?.error ?? "Could not send the email"),
        );
      }
      setEmailedTo(email);
      close(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the email");
    } finally {
      setEmailing(false);
    }
  }

  async function toggleArchive(nextArchived: boolean) {
    setArchiving(true);
    setArchiveError(null);
    try {
      const res = await fetch(`/api/partner/filings/${id}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: nextArchived }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Could not update");
      }
      router.refresh();
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : "Could not update");
    } finally {
      setArchiving(false);
    }
  }

  async function deleteFiling() {
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/filings/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Could not delete");
      }
      router.refresh();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete");
      setDeleting(false);
    }
  }

  const styles = COURT_STYLES[court];

  return (
    <div className={cn("group relative border-l-[3px] p-5", styles.edge)}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
        <div className="min-w-0">
          <p className="font-serif text-lg text-ink truncate">
            {llcName ?? <em className="text-slate-400">Unnamed filing</em>}
          </p>
          <p className="text-sm text-slate-500 mt-0.5">
            {clientEmail ? `${clientEmail} · ` : ""}
            {taxYears.length > 0 ? `Tax years ${taxYears.join(", ")}` : "No years selected"}
            {" · "}
            {tierLabel}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Updated {updatedAt}
            {clientInvitedAgo ? ` · Client invited ${clientInvitedAgo}` : ""}
          </p>
        </div>
        <div className="flex flex-col items-start gap-1 lg:flex-none lg:items-end lg:text-right">
          <span
            className={cn(
              "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
              styles.chip,
            )}
          >
            {responsibilityLabel}
          </span>
          <span className="text-xs text-slate-500">{responsibilityHint}</span>
        </div>
      </div>

      {showDelete ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">
            Delete this draft permanently? Anything your client uploaded goes with it.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void deleteFiling()}
              disabled={deleting}
              className="text-sm font-medium px-3 py-2 rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Delete permanently"}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowDelete(false);
                setDeleteError(null);
              }}
              disabled={deleting}
              className="text-sm px-3 py-2 rounded-md border border-slate-300 text-slate-600 hover:bg-white disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
          {deleteError && <p className="w-full text-xs text-red-600">{deleteError}</p>}
        </div>
      ) : (
        <div
          className={cn(
            "mt-3 flex flex-wrap items-center gap-2 opacity-100 motion-safe:transition",
            "lg:opacity-70 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100",
          )}
        >
        {isDraft && !archived && (
          <Link
            href={`/filings/${id}/edit`}
            className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
          >
            <Pencil className="h-3.5 w-3.5" />
            Continue editing
          </Link>
        )}

        {!isDraft && (
          <Link
            href={`/filings/${id}`}
            className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 hover:underline"
          >
            View filing
          </Link>
        )}

        {hasSignature && (
          <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Signed by client
          </span>
        )}

        {canInviteClient && !showClientCopy && (
          <button
            type="button"
            onClick={() => setShowClientCopy(true)}
            className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
          >
            <Copy className="h-3.5 w-3.5" />
            {canEmailClient ? "Send client link" : "Copy client link"}
          </button>
        )}

        {clientCopyConfirmed && (
          <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Link copied
          </span>
        )}

        {canSendSignLink && !showCopy && (
          <button
            type="button"
            onClick={() => setShowCopy(true)}
            className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
          >
            <Copy className="h-3.5 w-3.5" />
            {canEmailClient ? "Send sign link" : "Copy sign link"}
          </button>
        )}

        {copyConfirmed && (
          <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Link copied
          </span>
        )}

        {isDraft && !archived && (
          <button
            type="button"
            onClick={() => toggleArchive(true)}
            disabled={archiving}
            className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 hover:underline disabled:opacity-50"
          >
            <Archive className="h-3.5 w-3.5" />
            Archive
          </button>
        )}

        {archived && (
          <button
            type="button"
            onClick={() => toggleArchive(false)}
            disabled={archiving}
            className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 hover:underline disabled:opacity-50"
          >
            <ArchiveRestore className="h-3.5 w-3.5" />
            Restore
          </button>
        )}

        {canDelete && (
          <button
            type="button"
            onClick={() => setShowDelete(true)}
            className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-red-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete draft
          </button>
        )}
      </div>
      )}

      <p role="status" className="mt-2 text-xs text-emerald-700 empty:hidden">{emailedTo && `Link emailed to ${emailedTo}`}</p>
      {archiveError && <p className="mt-2 text-xs text-red-600">{archiveError}</p>}

      {!showDelete && (canInviteClient || canSendSignLink) && (
        <p className="mt-2 text-xs text-slate-500">
          {canEmailClient
            ? "Copy the link into your own message, or have it emailed in your name. Each new link replaces the last one."
            : "Send this link to your client from your own email. We never email your clients."}
        </p>
      )}

      {showCopy && (
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
          <label className="block text-xs font-medium text-slate-600 mb-1.5">
            {canEmailClient ? "Client email" : "Client email — used to bind the sign link before you paste it into your own email"}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="email"
              value={copyEmailInput}
              onChange={(e) => setCopyEmailInput(e.target.value)}
              placeholder="client@example.com"
              className="flex-1 min-w-[200px] text-sm px-3 py-2 rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent"
            />
            <button
              type="button"
              onClick={copySignLink}
              disabled={copying || emailing || !attested}
              className="text-sm font-medium px-3 py-2 rounded-md bg-accent text-white hover:opacity-90 disabled:opacity-50"
            >
              {copying ? "Creating…" : "Copy link"}
            </button>
            {canEmailClient && (
              <button
                type="button"
                onClick={() => void emailLink("sign")}
                disabled={emailing || copying || !attested}
                className="text-sm font-medium px-3 py-2 rounded-md border border-accent text-accent hover:bg-white disabled:opacity-50"
              >
                {emailing ? "Sending…" : "Email link"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowCopy(false);
                setAttested(false);
                setCopyError(null);
                setCopiedLink(null);
              }}
              className="text-sm px-3 py-2 rounded-md border border-slate-300 text-slate-600 hover:bg-white"
            >
              Cancel
            </button>
          </div>
          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={attested}
              onChange={(e) => setAttested(e.target.checked)}
              className="mt-0.5"
            />
            {ATTESTATION_TEXT}
          </label>
          {copyError && <p className="mt-2 text-xs text-red-600">{copyError}</p>}
          {copiedLink && (
            <div className="mt-2">
              <p className="text-xs text-slate-600 mb-1">
                Couldn&apos;t copy automatically — select and copy this link:
              </p>
              <input
                type="text"
                readOnly
                value={copiedLink}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full text-sm px-3 py-2 rounded-md border border-slate-300 bg-white"
              />
            </div>
          )}
        </div>
      )}

      {showClientCopy && (
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
          <label className="block text-xs font-medium text-slate-600 mb-1.5">
            {canEmailClient ? "Client email" : "Client email — used to bind the client link before you paste it into your own message"}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="email"
              value={clientCopyEmailInput}
              onChange={(e) => setClientCopyEmailInput(e.target.value)}
              placeholder="client@example.com"
              className="flex-1 min-w-[200px] text-sm px-3 py-2 rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent"
            />
            <button
              type="button"
              onClick={copyClientLink}
              disabled={clientCopying || emailing}
              className="text-sm font-medium px-3 py-2 rounded-md bg-accent text-white hover:opacity-90 disabled:opacity-50"
            >
              {clientCopying ? "Creating…" : "Copy link"}
            </button>
            {canEmailClient && (
              <button
                type="button"
                onClick={() => void emailLink("edit")}
                disabled={emailing || clientCopying}
                className="text-sm font-medium px-3 py-2 rounded-md border border-accent text-accent hover:bg-white disabled:opacity-50"
              >
                {emailing ? "Sending…" : "Email link"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowClientCopy(false);
                setClientCopyError(null);
                setClientCopiedLink(null);
              }}
              className="text-sm px-3 py-2 rounded-md border border-slate-300 text-slate-600 hover:bg-white"
            >
              Cancel
            </button>
          </div>
          {clientCopyError && <p className="mt-2 text-xs text-red-600">{clientCopyError}</p>}
          {clientCopiedLink && (
            <div className="mt-2">
              <p className="text-xs text-slate-600 mb-1">
                Couldn&apos;t copy automatically — select and copy this link:
              </p>
              <input
                type="text"
                readOnly
                value={clientCopiedLink}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full text-sm px-3 py-2 rounded-md border border-slate-300 bg-white"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
