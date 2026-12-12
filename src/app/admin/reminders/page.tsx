import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/admin/auth";
import { prisma } from "@/lib/prisma";
import { findEligibleUsers, taxYearForSend, type Campaign } from "@/lib/reminders";
import { AdminPageHeader } from "../_components/AdminPageHeader";
import { CampaignControls } from "./CampaignControls";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reminders · Admin" };

export default async function AdminRemindersPage() {
  if (!(await isAdmin())) redirect("/admin/login");

  const taxYear = taxYearForSend();

  const [janEligible, marEligible, aprEligible, sepEligible, optOuts, totalCustomers, recentSends] = await Promise.all([
    findEligibleUsers("january", taxYear),
    findEligibleUsers("march", taxYear),
    findEligibleUsers("april", taxYear),
    findEligibleUsers("september", taxYear),
    prisma.user.count({ where: { emailMarketingOptOut: true } }),
    prisma.user.count({
      where: {
        filings: {
          some: {
            status: { in: ["PAID", "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED"] },
          },
        },
      },
    }),
    prisma.reminderSent.findMany({
      orderBy: { sentAt: "desc" },
      take: 20,
      include: { user: { select: { email: true } } },
    }),
  ]);

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <AdminPageHeader
        title="Reminder campaigns"
        description="The four annual filing-reminder campaigns and who each one will reach."
      />

      {/* Stats — each card links to a drill-down customer list at
          /admin/reminders/list?bucket=… so the operator can audit which
          customers are in each bucket without running a DB query. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        <StatCard
          label="Past customers"
          value={totalCustomers.toString()}
          href="/admin/reminders/list?bucket=past"
        />
        <StatCard
          label="Opted out"
          value={optOuts.toString()}
          tone={optOuts > 0 ? "muted" : "default"}
          href="/admin/reminders/list?bucket=opted-out"
        />
        <StatCard
          label={`Eligible — Jan (${taxYear})`}
          value={janEligible.length.toString()}
          href="/admin/reminders/list?bucket=jan-eligible"
        />
        <StatCard
          label={`Eligible — Mar (${taxYear})`}
          value={marEligible.length.toString()}
          href="/admin/reminders/list?bucket=mar-eligible"
        />
        <StatCard
          label={"Eligible — Apr (" + taxYear + ")"}
          value={aprEligible.length.toString()}
          href="/admin/reminders/list?bucket=apr-eligible"
        />
        <StatCard
          label={"Eligible — Sep (" + taxYear + ")"}
          value={sepEligible.length.toString()}
          href="/admin/reminders/list?bucket=sep-eligible"
        />
      </div>

      {/* Campaign controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        <CampaignCard
          title="January reminder"
          subtitle={`"Time to file your ${taxYear} Form 5472" · Cron: Jan 12, 14:00 UTC`}
          eligibleCount={janEligible.length}
          campaign="january"
          taxYear={taxYear}
        />
        <CampaignCard
          title="March reminder"
          subtitle={`"30 days until April 15 deadline" · Cron: Mar 15, 14:00 UTC`}
          eligibleCount={marEligible.length}
          campaign="march"
          taxYear={taxYear}
        />
        <CampaignCard
          title="April reminder"
          subtitle="Original deadline has passed · Cron: Apr 22, 14:00 UTC"
          eligibleCount={aprEligible.length}
          campaign="april"
          taxYear={taxYear}
        />
        <CampaignCard
          title="September reminder"
          subtitle="Extended deadline is coming up · Cron: Sep 15, 14:00 UTC"
          eligibleCount={sepEligible.length}
          campaign="september"
          taxYear={taxYear}
        />
      </div>

      {/* Recent sends */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-900">Recent sends</h2>
        </div>
        {recentSends.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No reminder emails sent yet. The first January cron will fire automatically.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wider text-slate-500 bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left font-semibold px-4 py-2.5">Customer</th>
                <th className="text-left font-semibold px-4 py-2.5">Campaign</th>
                <th className="text-left font-semibold px-4 py-2.5">Tax year</th>
                <th className="text-left font-semibold px-4 py-2.5">Sent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {recentSends.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 text-slate-700">{r.user.email}</td>
                  <td className="px-4 py-2.5 text-slate-700 capitalize">{r.campaign}</td>
                  <td className="px-4 py-2.5 text-slate-700 tabular-nums">{r.year}</td>
                  <td className="px-4 py-2.5 text-slate-500 text-xs">{r.sentAt.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  href,
  tone = "default",
}: {
  label: string;
  value: string;
  // When provided, the entire card becomes a Link to the drill-down list.
  // Hover-treatment + cursor + ring focus state included so the
  // affordance is obvious without a separate "View list" link.
  href?: string;
  tone?: "default" | "muted";
}) {
  const valueColor = tone === "muted" ? "text-slate-500" : "text-slate-900";
  const body = (
    <>
      <div className="text-xs uppercase tracking-wider text-slate-500 font-medium">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${valueColor}`}>{value}</div>
    </>
  );
  if (href) {
    return (
      <Link
        href={href}
        className="bg-white border border-slate-200 rounded-lg p-4 hover:border-accent hover:shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-accent/30 block"
      >
        {body}
      </Link>
    );
  }
  return <div className="bg-white border border-slate-200 rounded-lg p-4">{body}</div>;
}

function CampaignCard({
  title,
  subtitle,
  eligibleCount,
  campaign,
  taxYear,
}: {
  title: string;
  subtitle: string;
  eligibleCount: number;
  campaign: Campaign;
  taxYear: number;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5">
      <h3 className="font-semibold text-slate-900">{title}</h3>
      <p className="text-xs text-slate-500 mt-1">{subtitle}</p>
      <div className="mt-4 mb-4 text-sm text-slate-700">
        <span className="font-medium">{eligibleCount}</span> {eligibleCount === 1 ? "person" : "people"} eligible right now
      </div>
      <CampaignControls campaign={campaign} taxYear={taxYear} />
    </div>
  );
}
