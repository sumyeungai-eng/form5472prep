type YearRowArray = "reportableTransactions" | "nonCashTransfers";

export function newRowId(): string | undefined {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  if (typeof crypto?.getRandomValues !== "function") return undefined;

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function yearJsonRow(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function withLegacyYearRowIds(value: unknown, year: number, arrayName: YearRowArray): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((value, index) => {
    const row = yearJsonRow(value);
    return row && (typeof row.id !== "string" || !row.id) ? { ...row, id: `legacy:${year}:${arrayName}:${index}` } : value;
  });
}

export function hydrateYearRowIds(year: { taxYear: number; reportableTransactions?: unknown; nonCashTransfers?: unknown }) {
  return {
    reportableTransactions: withLegacyYearRowIds(year.reportableTransactions, year.taxYear, "reportableTransactions"),
    nonCashTransfers: withLegacyYearRowIds(year.nonCashTransfers, year.taxYear, "nonCashTransfers"),
  };
}

export function assignYearRowIds<Row extends object>(rows: (Row & { id?: string })[]): (Row & { id: string })[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const id = row.id && !seen.has(row.id) ? row.id : newRowId();
    if (!id) throw new Error("Web Crypto is required to assign stored row IDs");
    seen.add(id);
    return { ...row, id };
  });
}

export function storedYearRowsById(value: unknown, year: number, arrayName: YearRowArray) {
  const rows = withLegacyYearRowIds(value, year, arrayName);
  const byId = new Map<string, Record<string, unknown>>();
  if (Array.isArray(rows)) {
    for (const value of rows) {
      const row = yearJsonRow(value);
      if (row && typeof row.id === "string") byId.set(row.id, row);
    }
  }
  return byId;
}

function trimmedYearField(value: unknown) {
  return typeof value === "string" ? value.trim() : value ?? "";
}

export function unchangedYearField(stored: Record<string, unknown> | undefined, field: string, value: unknown): boolean {
  return stored !== undefined && trimmedYearField(stored[field]) === trimmedYearField(value);
}

export function yearTextTruncation<Field extends string>(
  row: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
  textFields: readonly Field[],
  newlyClipped: readonly Field[] = [],
) {
  const storedFields = stored?.textTruncatedFields;
  const shortened = textFields.filter((field) => newlyClipped.includes(field) ||
    (Array.isArray(storedFields) && storedFields.includes(field) && unchangedYearField(stored, field, row[field])));
  const legacy = stored?.textTruncated === true && storedFields === undefined &&
    textFields.every((field) => unchangedYearField(stored, field, row[field]));
  return {
    textTruncated: shortened.length || legacy ? true as const : undefined,
    textTruncatedFields: shortened.length ? shortened : undefined,
  };
}
