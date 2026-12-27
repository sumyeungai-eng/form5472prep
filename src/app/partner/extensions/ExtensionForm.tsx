"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";

async function post(url: string, body: object) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { id?: string; url?: string; error?: string };
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

async function openCheckout(id: string) {
  const { url } = await post("/api/applications/extension/checkout", { applicationId: id });
  if (!url) throw new Error("We couldn't open the payment page. Please try again.");
  window.location.href = url;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Please try again.");

export function PayButton({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button
        type="button" size="sm" disabled={busy}
        onClick={() => { setBusy(true); setError(null); openCheckout(id).catch((err) => { setError(messageOf(err)); setBusy(false); }); }}
      >
        {busy ? "Opening…" : "Pay"}
      </Button>
      {error && <p role="alert" className="mt-1 max-w-56 text-xs text-rose-700">{error}</p>}
    </div>
  );
}

export function ExtensionForm({ price, years }: { price: string; years: { year: number; due: string }[] }) {
  const [form, setForm] = useState({
    taxYear: String(years[0]?.year ?? ""), llcName: "", ein: "", llcStreet: "", llcCity: "", llcState: "", llcZip: "", notes: "",
  });
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const text = (name: Exclude<keyof typeof form, "taxYear">, maxLength: number) => ({
    value: form[name], maxLength,
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [name]: e.target.value })),
  });

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      // The order is kept if the payment page fails to open, so a second click doesn't add another one.
      const id = saved ?? (await post("/api/partner/extensions", form)).id!;
      setSaved(id);
      await openCheckout(id);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="text-lg font-semibold text-slate-900">New order</h2>
      <fieldset disabled={busy || !!saved} className="mt-4 flex flex-col gap-4">
        <Field label="Tax year to extend">
          <Select value={form.taxYear} onChange={(e) => setForm((f) => ({ ...f, taxYear: e.target.value }))}>
            {years.map(({ year, due }) => <option key={year} value={year}>{year}: file by {due}</option>)}
            <option value="">Not sure. We&apos;ll confirm with you</option>
          </Select>
        </Field>
        <Field label="LLC legal name" hint="Exactly as the IRS has it."><Input {...text("llcName", 200)} /></Field>
        <Field label="EIN" hint="The LLC's 9-digit EIN."><Input {...text("ein", 20)} placeholder="12-3456789" inputMode="numeric" /></Field>
        <Field label="LLC US street address"><Input {...text("llcStreet", 200)} /></Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_120px_120px]">
          <Field label="City"><Input {...text("llcCity", 100)} /></Field>
          <Field label="State"><Input {...text("llcState", 40)} placeholder="WY" /></Field>
          <Field label="ZIP"><Input {...text("llcZip", 20)} /></Field>
        </div>
        <Field label="Notes" hint="Optional. Anything we should know."><Input {...text("notes", 2000)} /></Field>
      </fieldset>
      <p className="mt-4 text-xs text-slate-500">
        We fax within 2 business days. For a tax year that hasn&apos;t ended, we fax in the first business days after January 1.
        A fax receipt shows delivery, not that the IRS accepted the form.
      </p>
      <Button type="submit" disabled={busy} className="mt-4">
        {busy ? "Opening payment…" : `Continue to payment · ${price}`}
      </Button>
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}{saved && " Your order is saved."}</p>}
    </form>
  );
}
