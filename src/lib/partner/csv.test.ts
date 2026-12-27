import { expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findMany } } }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));

import { visibleTo } from "./api";
import { filingsCsv } from "./csv";

it("exports a partner's filings safely, without any part of the SSN", async () => {
  findMany.mockResolvedValue([{
    id: "f1", status: "DRAFT", llcName: '=HYPERLINK("http://x")', ownerName: "Müller, Jan", llcEin: "12-3456789", taxYears: [2024, 2025], yearData: [],
    tier: "standard", user: { email: "c@client.test" }, partner: { email: "desk@acme.test" }, createdAt: new Date(0), updatedAt: new Date(0),
    ownerSsnLast4: "6789-LAST4", ownerSsnCiphertext: "SECRET", adminNotes: "SECRET",
  }]);
  const res = await filingsCsv(visibleTo({ partner: { id: "p1" } as never, test: false }));
  expect(findMany.mock.calls[0][0].where).toEqual({ partnerId: "p1", testStatus: null });
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(0, 3).toString("hex")).toBe("efbbbf");
  const [head, row, end] = bytes.toString().split("\r\n");
  expect(head).toContain("id,status,llcName");
  expect(row).toContain(`f1,draft,"'=HYPERLINK(""http://x"")",12-3456789,c@client.test,"Müller, Jan",2024 2025,standard,`);
  expect(row).not.toMatch(/SECRET|LAST4/);
  expect(end).toBe("");
});

it("also guards the wide signs some spreadsheets read as a formula", async () => {
  const row = (llcName: string) => ({ id: "f", status: "DRAFT", llcName, taxYears: [2025], yearData: [], tier: "standard", createdAt: new Date(0), updatedAt: new Date(0) });
  findMany.mockResolvedValue(["\uFF1D1+1", "\uFF20x", "+1", "Plain LLC"].map(row));
  const text = await (await filingsCsv({})).text();
  expect(text.split("\r\n").slice(1, 5).map((line) => line.split(",")[2])).toEqual([`"'\uFF1D1+1"`, `"'\uFF20x"`, `"'+1"`, "Plain LLC"]);
});
