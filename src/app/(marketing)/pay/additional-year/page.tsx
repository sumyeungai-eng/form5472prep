import type { Metadata } from "next";
import { PREORDER_TAX_YEAR } from "@/lib/form1120Years";
import { isPreorderYear } from "@/lib/preorder";
import { EXTRA_YEAR_OR_AMENDMENT_CENTS } from "@/lib/pricing";
import { formatPrice } from "@/lib/utils";
import { AdditionalYearForm } from "./AdditionalYearForm";

const title = "Pay for an additional tax year or amended filing";

export const metadata: Metadata = {
  title,
  robots: { index: false, follow: false },
};

export default function AdditionalYearPage() {
  const price = formatPrice(EXTRA_YEAR_OR_AMENDMENT_CENTS);
  return (
    <div className="mx-auto max-w-xl px-6 py-16 sm:py-20">
      <h1 className="font-serif text-3xl font-semibold text-ink sm:text-4xl">{title}</h1>
      <p className="mt-4 leading-relaxed text-slate-600">
        {isPreorderYear(PREORDER_TAX_YEAR)
          ? `Use this page to pre-order tax year ${PREORDER_TAX_YEAR} for an LLC you have already ordered a filing for, or if our team has confirmed you need an additional tax year or an amended filing.`
          : "Use this page only if our team has confirmed you need an additional tax year or an amended filing."}{" "}
        The fee is {price}. After you pay, we&apos;ll match the payment to your order and email you the next steps.
      </p>
      <AdditionalYearForm price={price} />
    </div>
  );
}
