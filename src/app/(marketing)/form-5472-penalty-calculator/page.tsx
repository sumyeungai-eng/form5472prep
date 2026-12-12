import Link from "next/link";
import { PenaltyPage, penaltyMetadata } from "@/components/marketing/pages/PenaltyPage";

export const metadata = penaltyMetadata("en");

export default function Page() {
  return (
    <>
      <PenaltyPage locale="en" />
      <aside className="mx-auto max-w-3xl px-6 py-8" aria-labelledby="penalty-next-steps">
        <h2 id="penalty-next-steps" className="font-semibold text-ink">What to do next</h2>
        <p className="mt-2 leading-relaxed text-slate-600">
          If you missed a required filing, review the{" "}
          <Link href="/late-form-5472" className="font-medium text-accent underline underline-offset-4">
            late Form 5472 filing guide
          </Link>
          . If you want help preparing the overdue package, see our{" "}
          <Link
            href="/services/late-form-5472-filing-service"
            className="font-medium text-accent underline underline-offset-4"
          >
            late Form 5472 filing service
          </Link>
          .
        </p>
      </aside>
    </>
  );
}
