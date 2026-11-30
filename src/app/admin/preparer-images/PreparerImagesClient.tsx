"use client";

import { useState } from "react";
// Reuses the existing pad, including its preparerImage.ts upload conversion.
import { PreparerSignaturePad } from "../filings/[id]/place-signature/PlaceSignatureClient";

export function PreparerImagesClient({ canSave, hasSavedName, hasSavedSignature, hasHouseName, hasHouseSignature }: {
  canSave: boolean;
  hasSavedName: boolean;
  hasSavedSignature: boolean;
  hasHouseName: boolean;
  hasHouseSignature: boolean;
}) {
  return (
    <div className="space-y-6">
      <PreparerImageSection kind="name" canSave={canSave} hasSaved={hasSavedName} hasHouse={hasHouseName} />
      <PreparerImageSection kind="signature" canSave={canSave} hasSaved={hasSavedSignature} hasHouse={hasHouseSignature} />
    </div>
  );
}

function PreparerImageSection({ kind, canSave, hasSaved, hasHouse }: {
  kind: "name" | "signature";
  canSave: boolean;
  hasSaved: boolean;
  hasHouse: boolean;
}) {
  return (
    <section aria-labelledby={`preparer-${kind}-heading`} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
      <h2 id={`preparer-${kind}-heading`} className="text-lg font-semibold">
        {kind === "name" ? "Preparer name (handwritten)" : "Preparer signature"}
      </h2>
      <div className="grid gap-6 md:grid-cols-2">
        {canSave && <PreparerImageSlot kind={kind} scope="personal" hasSaved={hasSaved} />}
        <PreparerImageSlot kind={kind} scope="house" hasSaved={hasHouse} />
      </div>
    </section>
  );
}

function PreparerImageSlot({ kind, scope, hasSaved }: {
  kind: "name" | "signature";
  scope: "personal" | "house";
  hasSaved: boolean;
}) {
  const endpoint = `/api/admin/preparer-signature?kind=${kind}${scope === "house" ? "&scope=house" : ""}`;
  const imageLabel = `${scope === "house" ? "house preparer" : "preparer"} ${kind}`;
  const [savedUrl, setSavedUrl] = useState<string | null>(hasSaved ? endpoint : null);
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  async function persist(method: "POST" | "DELETE") {
    if (busy || (method === "POST" && !draft)) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(endpoint, {
        method,
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ png: draft }) } : {}),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error ?? `Could not ${method === "POST" ? "save" : "delete"} the image. Please try again.`);
      setSavedUrl(method === "POST" ? `${endpoint}&t=${Date.now()}` : null);
      setDraft(null);
      setEditing(false);
      setMessage({ error: false, text: `Preparer ${kind} ${method === "POST" ? "saved" : "deleted"}.` });
    } catch (err) {
      setMessage({ error: true, text: err instanceof Error ? err.message : "Could not update the image. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="group" aria-label={`${scope === "house" ? "House" : "Mine"} preparer ${kind}`} aria-busy={busy} className="space-y-4">
      <h3 className="font-medium">{scope === "house" ? "House (all logins)" : "Mine"}</h3>
      {savedUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated PNG endpoint scoped to this slot.
        <img src={savedUrl} alt={`Saved ${imageLabel}`} className="h-28 w-full max-w-xl rounded border border-slate-200 bg-white object-contain"
          onError={() => setMessage({ error: true, text: `Could not load the saved preparer ${kind}. You can save a replacement or delete it.` })} />
      ) : <p className="text-sm text-slate-500">None saved</p>}
      {draft && !editing && (
        <div className="space-y-1">
          <p className="text-sm text-slate-600">New image — select Save to keep it.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- locally drawn or converted PNG data URL. */}
          <img src={draft} alt={`New ${imageLabel}`} className="h-28 w-full max-w-xl rounded border border-violet-200 bg-white object-contain" />
        </div>
      )}
      {editing && (
        <PreparerSignaturePad
          kind={kind} canSave hasSaved={!!savedUrl} remember={false}
          showRemember={false} onRememberChange={() => {}}
          onCancel={() => setEditing(false)}
          onUse={png => { setDraft(png); setEditing(false); setMessage(null); }}
        />
      )}
      <div className="flex flex-wrap gap-3">
        <button type="button" aria-label={`Draw or upload ${imageLabel}`} disabled={busy || editing}
          onClick={() => { setEditing(true); setMessage(null); }}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50">
          Draw / Upload image
        </button>
        <button type="button" aria-label={`Save ${imageLabel}`} disabled={!draft || busy || editing}
          onClick={() => persist("POST")}
          className="rounded-md bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50">
          Save
        </button>
        <button type="button" aria-label={`Delete saved ${imageLabel}`} disabled={!savedUrl || busy || editing}
          onClick={() => persist("DELETE")}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50">
          Delete
        </button>
      </div>
      {message && <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-rose-700" : "text-emerald-700"}`}>{message.text}</p>}
    </div>
  );
}
