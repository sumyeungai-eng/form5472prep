import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatPaymentAmount(minorUnits: number, currency = "usd"): string {
  if (currency.toLowerCase() === "usd") return formatUsd(minorUnits);
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return formatter.format(minorUnits / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2));
}

// Marketing-facing price: drops the ".00" on whole-dollar amounts so a tier price
// reads as "$149" (a brand price), not "$149.00" (an invoice line). Falls back
// to cents for any non-whole amount. Use on public pages; keep formatUsd for
// admin/dashboard/wizard/email where exact cents matter.
export function formatPrice(cents: number): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

export function formatDateForIrs(d: Date): string {
  // IRS prefers MM/DD/YYYY in form fields.
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}/${d.getFullYear()}`;
}
