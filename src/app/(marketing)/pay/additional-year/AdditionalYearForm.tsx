"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { isPreorderYear, preorderEmailPromise } from "@/lib/preorder";
import { EXTRA_YEAR_CLOSING_ONLY_FROM } from "@/lib/pricing";

const checkoutError = "Could not open checkout. Please try again.";

export function AdditionalYearForm({ price }: { price: string }) {
  const [purpose, setPurpose] = useState<"extra_year" | "amendment" | "">("");
  const [taxYear, setTaxYear] = useState("");
  const currentYear = new Date().getUTCFullYear();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const data = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setError("");

    try {
      const response = await fetch("/api/pay/additional-year", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, ...(purpose === "extra_year" ? { taxYear: Number(data.taxYear), closing: data.closing === "yes" } : {}) }),
      });
      const result = await response.json();
      if (response.ok && typeof result.url === "string" && result.url) {
        window.location.assign(result.url);
        return;
      }
      setError(typeof result.error === "string" ? result.error : checkoutError);
    } catch {
      setError(checkoutError);
    }
    setPending(false);
  }

  return (
    <form method="post" onSubmit={submit} className="mt-8 space-y-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required maxLength={254} />
      </Field>
      <Field label="LLC name">
        <Input name="llcName" autoComplete="organization" required maxLength={120} />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">What are you paying for?</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="purpose" value="extra_year" required checked={purpose === "extra_year"} onChange={() => setPurpose("extra_year")} />
          An extra tax year
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="purpose" value="amendment" required checked={purpose === "amendment"} onChange={() => setPurpose("amendment")} />
          An amended return
        </label>
      </fieldset>
      {purpose === "extra_year" && (
        <Field label="Which tax year?">
          <select name="taxYear" required value={taxYear} onChange={(event) => setTaxYear(event.target.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
            <option value="" disabled>Select a tax year</option>
            {Array.from({ length: currentYear - 2018 + 1 }, (_, i) => currentYear - i).map((year) => (
              <option key={year} value={year}>{year}</option>
            ))}
          </select>
        </Field>
      )}
      {purpose === "extra_year" && Number(taxYear) >= EXTRA_YEAR_CLOSING_ONLY_FROM && (
        <label key={taxYear} className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="closing" value="yes" required className="mt-1" />
          <span>
            My LLC has closed, or will close, in {taxYear}. For {taxYear}, the {price} price is only for a final return.
          </span>
        </label>
      )}
      {purpose === "extra_year" && taxYear && isPreorderYear(Number(taxYear)) && (
        <p role="status" className="text-sm leading-relaxed text-slate-600">
          Once we match your payment to your account, we copy your LLC and owner details into a new draft and email you a link
          to it. If your LLC closed before 31 December {taxYear}, open that draft, tick final return and add the closing date to
          finish now. If it closes on 31 December, {preorderEmailPromise(Number(taxYear)).replace(/^We/, "we")}
        </p>
      )}
      <Field label="Order or filing reference (optional)">
        <Input name="orderRef" maxLength={64} />
      </Field>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Opening checkout…" : `Pay ${price}`}
      </Button>
    </form>
  );
}
