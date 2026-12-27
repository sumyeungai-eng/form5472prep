import { partnerApi, visibleTo } from "@/lib/partner/api";
import { filingsCsv } from "@/lib/partner/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = partnerApi("GET /filings.csv", (ctx) => filingsCsv(visibleTo(ctx)));
