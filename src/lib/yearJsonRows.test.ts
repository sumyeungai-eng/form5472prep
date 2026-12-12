import { describe, expect, it, vi } from "vitest";
import { assignYearRowIds, newRowId, storedYearRowsById, unchangedYearField, withLegacyYearRowIds } from "./yearJsonRows";

describe("year JSON row IDs", () => {
  it("leaves ID assignment to the server when Web Crypto is unavailable", ({ onTestFinished }) => {
    vi.stubGlobal("crypto", undefined);
    onTestFinished(() => { vi.unstubAllGlobals(); });
    expect(newRowId()).toBeUndefined();
  });

  it("assigns distinct UUIDs to new rows and keeps incoming IDs", () => {
    const duplicate = { id: "known", description: "Shares" };
    const fresh = { description: "Shares" };
    const rows = assignYearRowIds([duplicate, duplicate, fresh]);
    expect(rows[0]).toEqual(duplicate);
    expect(rows[1].id).toMatch(/^[a-f0-9-]{36}$/);
    expect(rows[2].id).toMatch(/^[a-f0-9-]{36}$/);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
  });

  it("hydrates deterministic legacy IDs using the original index without modifying stored JSON", () => {
    const input = [{ description: "Shares" }, null, { description: "Equipment" }, { id: "already-saved" }];
    const hydrate = () => withLegacyYearRowIds(input, 2025, "nonCashTransfers");
    expect(hydrate()).toEqual([
      { id: "legacy:2025:nonCashTransfers:0", description: "Shares" },
      null,
      { id: "legacy:2025:nonCashTransfers:2", description: "Equipment" },
      { id: "already-saved" },
    ]);
    expect(hydrate()).toEqual(hydrate());
    expect(input[0]).not.toHaveProperty("id");
  });

  it("looks up IDs within one year and array and compares fields only on that row", () => {
    const input = [{ description: "Same", textTruncated: true }, { description: "Same" }];
    const id = "legacy:2025:nonCashTransfers:1";
    const stored = storedYearRowsById(input, 2025, "nonCashTransfers");
    const incoming = { id, description: " Same " };
    expect(unchangedYearField(stored.get(incoming.id), "description", incoming.description)).toBe(true);
    expect(stored.get(incoming.id)).not.toHaveProperty("textTruncated");
    expect(stored.get("new-id")).toBeUndefined();
    expect(storedYearRowsById(input, 2024, "nonCashTransfers").get(id)).toBeUndefined();
    expect(storedYearRowsById(input, 2025, "reportableTransactions").get(id)).toBeUndefined();
    expect(unchangedYearField(stored.get(id), "missing", "  ")).toBe(true);
    expect(unchangedYearField(stored.get("new-id"), "missing", "  ")).toBe(false);
  });
});
