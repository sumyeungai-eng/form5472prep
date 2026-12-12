import { filingCompletionIssues, type CompletionInput } from "@/lib/completeness";
import {
  bulkTransactionDraftWarning, checkoutEmailSchema, draftIntakeFrom, intakeTruncationMessage,
  ITIN_IN_FTIN_MESSAGE, looksLikeUsItin, MANUAL_TRANSACTION_DRAFT_MESSAGE,
} from "@/lib/schemas";
import { isValidPbaCode } from "@/lib/irsCodes";
import { normalizeUsStateCode } from "@/lib/pdf/textFormat";
import type { StepKey } from "./FilingWizard";

const fieldLabels: Record<string, string> = {
  llcName: "LLC name",
  llcEin: "EIN",
  llcAddress: "LLC street address",
  llcCity: "LLC city",
  llcState: "LLC state",
  llcZip: "ZIP code",
  llcCountry: "LLC country",
  llcCountryBusiness: "LLC country of business",
  llcDateIncorporated: "Formation date",
  llcFormationState: "State of formation",
  llcBusinessActivity: "Business activity",
  llcBusinessCode: "Principal business activity code",
  priorForm5472Filed: "Prior Form 5472 filing",
  ownerName: "Owner name",
  ownerAddress: "Owner address",
  ownerAddressStreet: "Owner street address",
  ownerAddressCity: "Owner city",
  ownerAddressState: "Owner state or province",
  ownerAddressPostal: "Owner postal code",
  ownerAddressCountry: "Owner address country",
  ownerCountryCitizenship: "Country of citizenship",
  ownerCountryTaxResidence: "Country of tax residence",
  ownerCountryBusiness: "Owner country of business",
  ownerHasFtin: "Foreign tax ID answer",
  ownerFtin: "Foreign tax ID",
  ownerItin: "ITIN",
  ownerReferenceId: "Owner reference ID",
  taxYears: "Tax years",
  dissolvedAt: "Dissolution date",
  extensionFiled: "Form 7004 extension answer",
  extensionTransmittedAt: "Form 7004 transmission date",
  reasonableCauseNarrative: "Reasonable cause",
  rcsWhyMissed: "Reasonable cause",
  rcsWhyMissedRaw: "Reasonable cause",
  rcsWhenLearned: "When you learned about the filing requirement",
  totalAssetsYearEnd: "Year-end assets",
  contributions: "Money you put in",
  distributions: "Money you took out",
  reportableTransactions: "Loan amounts",
  nonCashTransfers: "Non-cash transfers",
  otherTransactionsNote: "Other transactions note",
  reviewEmail: "Email address",
};

function warningStep(field: string): StepKey {
  if (field === "reviewEmail") return "review";
  if (field.startsWith("rcs") || field === "reasonableCauseNarrative") return "rcs";
  if (field.startsWith("owner") && field !== "ownerPaidCosts") return "owner";
  if (field.startsWith("llc") || field === "priorForm5472Filed") return "entity";
  if (field === "taxYears" || field === "dissolvedAt" || field.startsWith("extension")) return "years";
  return "transactions";
}

export function wizardIntakeWarnings(filing: CompletionInput & { llcFormationState?: string | null }, showReviewEmail: boolean) {
  const draft = draftIntakeFrom(filing.validationIssuesJson);
  const issues = new Map<string, string | undefined>(
    filingCompletionIssues(filing, filing.yearData ?? []).map((field) => [field, undefined]),
  );
  const businessCodeYear = filing.taxYears.length ? Math.max(...filing.taxYears) : new Date().getFullYear() - 1;
  if (filing.llcBusinessCode && !isValidPbaCode(filing.llcBusinessCode.trim(), businessCodeYear)) {
    issues.set("llcBusinessCode", "Choose a business activity code from the IRS list.");
  }
  if (filing.llcFormationState && !normalizeUsStateCode(filing.llcFormationState)) {
    issues.set("llcFormationState", "Use a two-letter U.S. state code");
  }
  if (filing.ownerHasFtin !== false && looksLikeUsItin(filing.ownerFtin)) {
    issues.set("ownerFtin", ITIN_IN_FTIN_MESSAGE);
  }
  if (showReviewEmail && draft.reviewEmail !== undefined && !checkoutEmailSchema.safeParse(draft.reviewEmail).success) {
    issues.set("reviewEmail", "Enter a valid email address on the payment page for your receipt.");
  }
  for (const field of draft.truncatedTextFields ?? []) {
    const total = /^yearData\.(\d{4})\.(contributions|distributions)$/.exec(field);
    if (total) {
      const [, year, name] = total;
      const amountField = name === "contributions" ? "contributions" : "distributions";
      if (draft.annualAmounts?.[year]?.[amountField] === undefined) continue;
    }
    issues.set(field, intakeTruncationMessage(field));
  }
  for (const [year, entry] of Object.entries(draft.transactionDrafts ?? {})) {
    if (entry.manualEntry) issues.set(`yearData.${year}.manualEntry`, MANUAL_TRANSACTION_DRAFT_MESSAGE);
    const bulkWarning = bulkTransactionDraftWarning(entry);
    if (bulkWarning) issues.set(`yearData.${year}.bulkPaste`, bulkWarning);
  }
  return Array.from(issues).flatMap(([path, message]) => {
    const [, year, field = ""] = /^yearData\.(\d+)(?:\.(\w+))?$/.exec(path) ?? ["", "", path];
    if (year && !filing.taxYears.includes(Number(year))) return [];
    if (field === "reviewEmail" && !showReviewEmail) return [];
    return [{
      step: warningStep(field),
      year,
      label: fieldLabels[field] ?? "Transaction details",
      message,
    }];
  });
}
