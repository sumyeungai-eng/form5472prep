"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Key = { id: string; name: string; last4: string; test: boolean; created: string; lastUsed: string | null };

async function call(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as { error?: string; key?: string };
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

export function ApiKeys({ keys }: { keys: Key[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [test, setTest] = useState(true);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const create = () => run(async () => {
    const { key } = await call("/api/partner/api-keys", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, test }),
    });
    setCreated(key ?? null);
    setName("");
  });

  const revoke = (key: Key) => {
    if (!window.confirm(`Revoke "${key.name}"? Anything using it stops working straight away.`)) return;
    void run(async () => {
      await call(`/api/partner/api-keys/${key.id}`, { method: "DELETE" });
      setCreated(null);
    });
  };

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="text-lg font-semibold text-slate-900">Your keys</h2>
      {keys.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <strong>{k.name}</strong> <span className="font-mono text-xs text-slate-500">f5p_{k.test ? "test" : "live"}_…{k.last4}</span>
                <span className="block text-xs text-slate-500">
                  Created {k.created}. {k.lastUsed ? `Last used ${k.lastUsed}.` : "Not used yet."}
                </span>
              </span>
              <button type="button" disabled={busy} onClick={() => revoke(k)} className="text-sm text-rose-700 hover:underline disabled:opacity-50">
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); void create(); }}
      >
        <label className="flex-1 text-sm font-medium text-slate-700">
          Name for a new key
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
            placeholder="Our order system"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
        </label>
        <label className="text-sm font-medium text-slate-700">
          Type
          <select
            value={test ? "test" : "live"}
            onChange={(e) => setTest(e.target.value === "test")}
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          >
            <option value="test">Test: nothing is charged or filed</option>
            <option value="live">Live: real filings</option>
          </select>
        </label>
        <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
          Create key
        </button>
      </form>
      <div role="status">
        {created && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            <p>Copy this key now. We don&apos;t keep it, so it won&apos;t be shown again.</p>
            <input
              readOnly
              aria-label="New API key"
              value={created}
              onFocus={(e) => e.target.select()}
              className="mt-2 w-full rounded border border-emerald-300 bg-white px-2 py-1 font-mono text-xs"
            />
          </div>
        )}
        {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
      </div>
    </section>
  );
}
