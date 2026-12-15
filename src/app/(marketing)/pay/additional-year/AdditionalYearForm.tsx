"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

const checkoutError = "Could not open checkout. Please try again.";

export function AdditionalYearForm({ price }: { price: string }) {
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
        body: JSON.stringify(data),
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
