import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Payment received",
  robots: { index: false, follow: false },
};

export default function AdditionalYearThanksPage() {
  return (
    <div className="mx-auto max-w-xl px-6 py-16 sm:py-20">
      <h1 className="font-serif text-3xl font-semibold text-ink sm:text-4xl">Payment received.</h1>
      <p className="mt-4 leading-relaxed text-slate-600">
        We&apos;ll email you within 1–2 business days with the next steps.
      </p>
    </div>
  );
}
