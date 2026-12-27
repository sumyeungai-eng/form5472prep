"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function SavedCard({ label }: { label: string | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(method: "POST" | "DELETE") {
    if (method === "DELETE" && !window.confirm("Remove this card? Filings can't be paid through the API until you save another.")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/partner/card", { method });
      const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string };
      if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
      if (data.url) window.location.href = data.url;
      else router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
      <h2 className="text-lg font-semibold text-slate-900">Card for API orders</h2>
      <p className="mt-2">
        {label ? <strong>{label}.</strong> : "No card saved."} We charge it only when a filing or Form 7004
        order is submitted with one of your live API keys, at the price shown. Stripe keeps the card details; we don&apos;t see the number.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button type="button" disabled={busy} onClick={() => void send("POST")} className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
          {label ? "Replace card" : "Save a card"}
        </button>
        {label && (
          <button type="button" disabled={busy} onClick={() => void send("DELETE")} className="text-rose-700 hover:underline disabled:opacity-50">
            Remove card
          </button>
        )}
      </div>
      <p role="status" className="mt-3 text-rose-700 empty:hidden">{error}</p>
    </section>
  );
}
