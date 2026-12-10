// Shared row shapes for the v1 (iOS) applications API. The list route and the
// PATCH route both return these, so a client can decode a PATCH response as a
// list row (iOS build 7 does exactly that). Keys are additive only: every key
// a row had before stays, with the same type and nullability.
//
// createdAt, updatedAt, fullName and email are always non-null strings.

export const APPLICATION_TYPES = ["ein", "itin", "extension"] as const;
export type ApplicationType = (typeof APPLICATION_TYPES)[number];

export const einRowSelect = {
  id: true,
  createdAt: true,
  updatedAt: true,
  fullName: true,
  email: true,
  llcName: true,
  status: true,
  ein: true,
  phone: true,
  llcState: true,
  adminNotes: true,
} as const;

export const itinRowSelect = {
  id: true,
  createdAt: true,
  updatedAt: true,
  fullName: true,
  email: true,
  phone: true,
  itinReason: true,
  status: true,
  itin: true,
  adminNotes: true,
} as const;

export const extensionRowSelect = {
  id: true,
  createdAt: true,
  updatedAt: true,
  fullName: true,
  email: true,
  llcName: true,
  status: true,
  ein: true,
  phone: true,
  llcState: true,
  adminNotes: true,
  taxYear: true,
  paidAt: true,
} as const;

type Dateish = Date | string | null | undefined;

function iso(value: Dateish): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value) return value;
  return new Date(0).toISOString();
}

function isoOrNull(value: Dateish): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value) return value;
  return null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export type EinRowSource = {
  id: string;
  createdAt: Dateish;
  updatedAt: Dateish;
  fullName: string | null;
  email: string | null;
  llcName: string | null;
  status: string;
  ein: string | null;
  phone: string | null;
  llcState: string | null;
  adminNotes: string | null;
};

export function einRow(row: EinRowSource) {
  return {
    id: row.id,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    fullName: str(row.fullName),
    email: str(row.email),
    llcName: str(row.llcName),
    status: row.status,
    ein: strOrNull(row.ein),
    phone: strOrNull(row.phone),
    llcState: strOrNull(row.llcState),
    adminNotes: strOrNull(row.adminNotes),
  };
}

export type ItinRowSource = {
  id: string;
  createdAt: Dateish;
  updatedAt: Dateish;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  itinReason: string | null;
  status: string;
  itin: string | null;
  adminNotes: string | null;
};

export function itinRow(row: ItinRowSource) {
  return {
    id: row.id,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    fullName: str(row.fullName),
    email: str(row.email),
    phone: strOrNull(row.phone),
    itinReason: str(row.itinReason),
    status: row.status,
    itin: strOrNull(row.itin),
    adminNotes: strOrNull(row.adminNotes),
  };
}

export type ExtensionRowSource = {
  id: string;
  createdAt: Dateish;
  updatedAt: Dateish;
  fullName: string | null;
  email: string | null;
  llcName: string | null;
  status: string;
  ein: string | null;
  phone: string | null;
  llcState: string | null;
  adminNotes: string | null;
  taxYear: number | null;
  paidAt: Dateish;
};

// Form 7004 orders share the EIN row shape (same keys, same types) plus
// taxYear and paidAt. Every intake field except email may be blank, so
// fullName falls back to the LLC name, then the email, and llcName is "" when
// missing (EIN rows always carry a non-null llcName).
export function extensionRow(row: ExtensionRowSource) {
  const email = str(row.email).trim();
  const llcName = str(row.llcName).trim();
  const fullName = str(row.fullName).trim() || llcName || email;
  return {
    id: row.id,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    fullName,
    email,
    llcName,
    status: row.status,
    ein: strOrNull(row.ein),
    phone: strOrNull(row.phone),
    llcState: strOrNull(row.llcState),
    adminNotes: strOrNull(row.adminNotes),
    taxYear: typeof row.taxYear === "number" ? row.taxYear : null,
    paidAt: isoOrNull(row.paidAt),
  };
}
