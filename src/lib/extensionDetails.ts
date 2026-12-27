export function cleanString(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replaceAll("\0", "").trim(); // the database refuses that character
  return trimmed ? trimmed.slice(0, max) : null;
}

// Accept a number or a numeric string; anything else is stored as null and
// staff confirm the year after payment (never block payment on it).
function parseTaxYear(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number.parseInt(value, 10) : NaN;
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : null;
}

/** The Form 7004 details of an order, from the public form, a partner's dashboard or the partner API. */
export function extensionDetails(input: Record<string, unknown>) {
  return {
    llcName: cleanString(input.llcName),
    ein: cleanString(input.ein, 20),
    llcStreet: cleanString(input.llcStreet),
    llcCity: cleanString(input.llcCity, 100),
    llcState: cleanString(input.llcState, 40),
    llcZip: cleanString(input.llcZip, 20),
    taxYear: parseTaxYear(input.taxYear),
    notes: cleanString(input.notes, 2000),
  };
}
