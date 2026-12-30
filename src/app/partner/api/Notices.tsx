"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Notice = { id: string; name: string; status: string; created: string; result: string; undelivered: boolean };

export function Notices({ url, notices }: { url: string | null; notices: Notice[] }) {
  const router = useRouter();
  const [address, setAddress] = useState(url ?? "");
  const [secret, setSecret] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(path: string, init: RequestInit) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/partner/webhook${path}`, init);
      const data = (await res.json().catch(() => ({}))) as { error?: string; secret?: string; delivered?: boolean; result?: string; booked?: number };
      if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
      if (data.secret) setSecret(data.secret);
      if (data.booked !== undefined) setMessage("Undelivered notices will be sent again, starting within about 5 minutes.");
      else if (data.delivered) setMessage("Delivered.");
      else if (data.result) setError(`Not delivered. Your server: ${data.result}.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (url && !window.confirm("Save this address and make a new signing secret? The old secret stops working straight away.")) return;
    void send("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: address }) });
  }

  function turnOff() {
    if (!window.confirm("Turn status notices off? Your server stops hearing about changes. One already on its way may still arrive.")) return;
    setAddress("");
    setSecret(null);
    void send("", { method: "DELETE" });
  }

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
      <h2 className="text-lg font-semibold text-slate-900">Status notices</h2>
      <p className="mt-2">
        Give us an address on your server (a webhook) and we tell it when a filing&apos;s status changes or your client finishes intake.
        {url ? " Notices are on." : " Notices are off."}
      </p>
      <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="min-w-56 flex-1 font-medium text-slate-700">
          Address
          <input
            type="url"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            maxLength={500}
            required
            placeholder="https://yourfirm.com/form5472-notices"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
        </label>
        <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
          {url ? "Save and get a new secret" : "Turn on"}
        </button>
      </form>
      {url && (
        <div className="mt-3 flex flex-wrap gap-4">
          <button type="button" disabled={busy} onClick={() => void send("/test", { method: "POST" })} className="font-medium text-accent hover:underline disabled:opacity-50">
            Send a test notice
          </button>
          <button type="button" disabled={busy} onClick={turnOff} className="text-rose-700 hover:underline disabled:opacity-50">
            Turn off
          </button>
        </div>
      )}
      <div role="status">
        {secret && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
            <p>Copy this signing secret now. It won&apos;t be shown again. Your server uses it to check that a notice came from us.</p>
            <input
              readOnly
              aria-label="Signing secret"
              value={secret}
              onFocus={(e) => e.target.select()}
              className="mt-2 w-full rounded border border-emerald-300 bg-white px-2 py-1 font-mono text-xs"
            />
          </div>
        )}
        {message && <p className="mt-3 text-emerald-700">{message}</p>}
        {error && <p className="mt-3 text-rose-700">{error}</p>}
      </div>
      {notices.length > 0 && (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-slate-900">Latest notices</h3>
            {notices.some((n) => n.undelivered) && (
              <button type="button" disabled={busy} onClick={() => void send("/resend", { method: "POST" })} className="font-medium text-accent hover:underline disabled:opacity-50">
                Send all undelivered again
              </button>
            )}
          </div>
          <ul className="mt-1 divide-y divide-slate-100">
            {notices.map((n) => (
              <li key={n.id} className="py-2">
                <strong>{n.name}</strong> {n.status === "client_finished" ? <span className="text-xs">Client finished intake</span> : <code className="text-xs">{n.status}</code>}
                <span className="block text-xs text-slate-500">{n.created}. {n.result}.</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
