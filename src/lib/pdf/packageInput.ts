import {
  NeedsReviewError,
  type PackageInput,
  type ReportableTxInput,
  type NonCashTransfer,
  type OwnerPaidCost,
  type ZeroConfirmations,
} from "./generatePackage";
import { decryptPii } from "@/lib/crypto/pii";
import { normalizeSsn } from "@/lib/crypto/ssn";
import {
  draftIntakeFrom, entitySchema, intakeTruncationWarnings, mailingZipSchema, looksLikeUsItin,
  nonCashTransferSchema, storedDateOnly, validateDissolvedAt,
  transactionDraftWarnings,
} from "@/lib/schemas";
import { CONVERTED_TOTAL_RULE, hasInvalidLoanAmount, hasRepeatedLeadingZeros, LOAN_QUESTION_RULE, loanSafeHavenOf, toPartVRows, type PartVRow } from "@/lib/partV";

type NullablePartial<T> = { [K in keyof T]?: T[K] | null };

export type PackageFilingRow = NullablePartial<Omit<PackageInput, "yearData" | "ownerSsn" | "ownerSsnUndecryptable" | "llcDateIncorporated">> & {
  // The stored, encrypted owner SSN (Filing.ownerSsnCiphertext). Decrypted
  // here and nowhere else on the package path (SSN capture spec S7).
  ownerSsnCiphertext?: string | null;
  validationIssuesJson?: unknown;
  llcDateIncorporated?: Date | string | null;
  yearData: Array<{
    taxYear: number;
    totalAssetsYearEnd: unknown;
    contributions: unknown;
    distributions: unknown;
    otherTransactionsNote: string | null;
    reportableTransactions?: unknown;
    nonCashTransfers?: unknown;
    ownerPaidCosts?: unknown;
    zeroConfirmations?: unknown;
    rcsWhyMissed?: string | null;
    rcsWhenLearned?: string | null;
    rcsNoIrsNoticeConfirmed?: boolean | null;
    // Generator 2.3.0 admin fields (staff-only).
    rcsAdminNarrative?: string | null;
    rcsLearnedOn?: Date | string | null;
    rcsSmallCorpParagraph?: boolean | null;
    // P0-3 reasonable cause source (staff-only).
    rcsSource?: string | null;
    rcsVerbatimText?: string | null;
    rcsVerbatimChosenBy?: string | null;
    rcsVerbatimChosenAt?: Date | string | null;
  }>;
};

function enteredValue(value: string | undefined) {
  return value === undefined ? "" : ` Entered: ${JSON.stringify(value)}.`;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function filingToPackageInput(filing: PackageFilingRow): PackageInput {
  const ownerSsn = ownerSsnForPackage(filing.ownerSsnCiphertext);
  const draft = draftIntakeFrom(filing.validationIssuesJson);
  const taxYears = filing.taxYears ?? [];
  const formationDate = validDate(filing.llcDateIncorporated);
  const dissolutionDate = validDate(filing.dissolvedAt);
  const extensionTransmittedAt = validDate(filing.extensionTransmittedAt);
  const dissolutionIssue = filing.isFinalReturn
    ? validateDissolvedAt(dissolutionDate?.toISOString().slice(0, 10), taxYears, formationDate)
    : null;
  const dissolvedAt = dissolutionIssue ? null : dissolutionDate;
  const ein = entitySchema.shape.llcEin.safeParse((filing.llcEin ?? "").replace(/\D/g, ""));
  const zip = mailingZipSchema(filing.llcCountry).safeParse(filing.llcZip ?? "");
  const intakeWarnings = intakeTruncationWarnings(draft.truncatedTextFields);
  if (!ein.success) intakeWarnings.push("Confirm the LLC's EIN.");
  if (!formationDate) intakeWarnings.push(`Confirm the LLC formation date.${enteredValue(draft.llcDateIncorporated)}`);
  if (dissolutionIssue) intakeWarnings.push(dissolutionIssue);
  if (!zip.success) intakeWarnings.push("Confirm the LLC mailing ZIP code.");
  if (filing.extensionFiled !== "no" && !extensionTransmittedAt && draft.extensionTransmittedAt) {
    intakeWarnings.push(`Confirm the Form 7004 transmission date.${enteredValue(draft.extensionTransmittedAt)}`);
  }
  const eligibility = draft.eligibilityAnswers;
  if (eligibility && (eligibility.isForeignOwnedSmllc !== true || eligibility.isMultiMember !== false)) {
    intakeWarnings.push("Confirm that this filing is for a foreign-owned U.S. single-member LLC.");
  }
  const invalidFtin = filing.ownerHasFtin !== false && looksLikeUsItin(filing.ownerFtin);
  if (invalidFtin) intakeWarnings.push("Confirm the owner’s foreign tax ID.");
  if (filing.ownerHasFtin === false && filing.ownerFtin?.trim() && !/^none$/i.test(filing.ownerFtin.trim())) {
    intakeWarnings.push("A stored foreign tax ID was not printed because the owner answered that they have no foreign tax ID.");
  }
  if (taxYears.length === 0) intakeWarnings.push("Confirm the filing tax years.");
  for (const year of taxYears) {
    for (const message of transactionDraftWarnings(draft.transactionDrafts?.[year] ?? {})) {
      intakeWarnings.push(`Tax year ${year}: ${message}`);
    }
    if (formationDate && year < formationDate.getUTCFullYear()) {
      intakeWarnings.push(`Tax year ${year}: Confirm this selection. The LLC was formed after this tax year.`);
    }
    if (!filing.yearData.some((row) => row.taxYear === year)) intakeWarnings.push(`Confirm the transaction figures for ${year}.`);
  }
  const yearData = filing.yearData.map((year) => {
    const reportableRows = toPartVRows(year.reportableTransactions);
    const selectedYear = taxYears.includes(year.taxYear);
    const amount = (field: "totalAssetsYearEnd" | "contributions" | "distributions", label: string) => {
      const value = Number(year[field]);
      const raw = draft.annualAmounts?.[year.taxYear]?.[field];
      if (selectedYear && raw !== undefined) {
        const category = field === "contributions" ? "contribution" : "distribution";
        const rows = field === "totalAssetsYearEnd" ? [] : reportableRows.filter((row) => row.category === category);
        const rowCents = rows.reduce((sum, row) => sum + Math.abs(row.amountCents ?? 0), 0);
        const detail = rows.length ? ` Detailed rows total ${usd.format(rowCents / 100)}.` : "";
        intakeWarnings.push(`Tax year ${year.taxYear}: Confirm the ${label} amount.${enteredValue(raw)}${detail}`);
      }
      if (Number.isFinite(value) && value >= 0) return value;
      if (selectedYear && raw === undefined) {
        intakeWarnings.push(`Tax year ${year.taxYear}: Confirm the ${label} amount.${enteredValue(year[field] == null ? undefined : String(year[field]))}`);
      }
      return 0;
    };
    const transfers = parseNonCashTransfers(year.nonCashTransfers);
    const contributions = amount("contributions", "contributions");
    const distributions = amount("distributions", "distributions");
    if (taxYears.includes(year.taxYear)) {
      if (Array.isArray(year.nonCashTransfers)) {
        year.nonCashTransfers.forEach((row, index) => {
          if (row?.textTruncated === true) {
            intakeWarnings.push(`Tax year ${year.taxYear}, non-cash transfer row ${index + 1}: Transfer text was shortened.`);
          }
        });
      }
      reportableRows.forEach((row, index) => {
        if (row.textTruncated) {
          intakeWarnings.push(`Tax year ${year.taxYear}, Part V row ${index + 1}: Transaction text was shortened.`);
        }
        if (row.amountInputTruncated || row.originalAmountInputTruncated) {
          intakeWarnings.push(`Tax year ${year.taxYear}: A transaction amount was shortened. Confirm the ${row.amountInputTruncated ? "amount in USD" : "original amount"}.`);
        } else if (hasInvalidLoanAmount(row)) {
          intakeWarnings.push(`Tax year ${year.taxYear}: Confirm the loan amount in USD.${enteredValue(row.amountInput)}`);
        } else if (hasRepeatedLeadingZeros(row.amountInput) || hasRepeatedLeadingZeros(row.originalAmountInput)) {
          intakeWarnings.push(`Tax year ${year.taxYear}: Confirm the transaction amount with leading zeros.${enteredValue(
            hasRepeatedLeadingZeros(row.amountInput) ? row.amountInput : row.originalAmountInput,
          )}`);
        }
      });
      for (const [category, label, total] of [
        ["contribution", "contributions", contributions],
        ["distribution", "distributions", distributions],
      ] as const) {
        if (draft.annualAmounts?.[year.taxYear]?.[label] !== undefined) continue;
        const rows = reportableRows.filter((row) => row.category === category && row.amountCents !== null);
        const rowCents = rows.reduce((sum, row) => sum + Math.abs(row.amountCents ?? 0), 0);
        const manualTotal = draft.transactionDrafts?.[year.taxYear]?.manualTotals?.[label];
        const hasSavedTotal = year[label] != null && (total !== 0 || manualTotal !== false);
        if ((manualTotal || hasSavedTotal) && rows.length && Math.round(total * 100) !== rowCents) {
          intakeWarnings.push(`Tax year ${year.taxYear}: Saved annual ${label} total ${usd.format(total)} differs from the detailed rows totaling ${usd.format(rowCents / 100)}.`);
        }
      }
    }
    if (taxYears.includes(year.taxYear) && Array.isArray(year.nonCashTransfers) && transfers.length !== year.nonCashTransfers.length) {
      intakeWarnings.push(`Tax year ${year.taxYear}: Confirm the incomplete non-cash transfer rows.`);
      for (const transfer of year.nonCashTransfers) {
        const input = typeof transfer?.fairMarketValueInput === "string" ? transfer.fairMarketValueInput : undefined;
        if (transfer?.fairMarketValueTruncated === true || input?.trim()) {
          intakeWarnings.push(`Tax year ${year.taxYear}: Confirm the fair market value in USD.${enteredValue(input)}`);
        }
      }
    }
    return {
      taxYear: year.taxYear,
      totalAssetsYearEnd: amount("totalAssetsYearEnd", "year-end assets"),
      contributions,
      distributions,
      otherTransactionsNote: year.otherTransactionsNote,
      reportableTransactions: reportableRows.map(reportableTransaction),
      nonCashTransfers: transfers,
      ownerPaidCosts: parseOwnerPaidCosts(year.ownerPaidCosts, year.taxYear),
      zeroConfirmations: parseZeroConfirmations(year.zeroConfirmations),
      rcsWhyMissed: year.rcsWhyMissed ?? null,
      rcsWhenLearned: year.rcsWhenLearned ?? null,
      rcsNoIrsNoticeConfirmed: year.rcsNoIrsNoticeConfirmed ?? null,
      rcsAdminNarrative: year.rcsAdminNarrative ?? null,
      rcsLearnedOn: year.rcsLearnedOn ?? null,
      rcsSmallCorpParagraph: year.rcsSmallCorpParagraph ?? null,
      rcsSource: year.rcsSource ?? null,
      rcsVerbatimText: year.rcsVerbatimText ?? null,
      rcsVerbatimChosenBy: year.rcsVerbatimChosenBy ?? null,
      rcsVerbatimChosenAt: year.rcsVerbatimChosenAt ?? null,
    };
  });
  return {
    llcName: requiredString(filing.llcName),
    llcEin: ein.success ? ein.data : "",
    llcAddress: requiredString(filing.llcAddress),
    llcCity: requiredString(filing.llcCity),
    llcState: requiredString(filing.llcState),
    llcZip: zip.success ? zip.data : "",
    llcCountry: requiredString(filing.llcCountry),
    llcCountryBusiness: filing.llcCountryBusiness,
    llcMemberCount: filing.llcMemberCount,
    llcAddressIsRegisteredAgentOnly: filing.llcAddressIsRegisteredAgentOnly,
    priorForm5472Filed: filing.priorForm5472Filed,
    hasUsSourceIncome: filing.hasUsSourceIncome,
    usTaxWithheld: filing.usTaxWithheld,
    llcDateIncorporated: formationDate,
    llcFormationState: filing.llcFormationState ?? null,
    llcBusinessActivity: requiredString(filing.llcBusinessActivity),
    llcBusinessCode: requiredString(filing.llcBusinessCode),
    ownerName: requiredString(filing.ownerName),
    ownerNameParts: draft.ownerNameParts,
    ownerAddress: requiredString(filing.ownerAddress),
    ownerAddressStreet: filing.ownerAddressStreet,
    ownerAddressCity: filing.ownerAddressCity,
    ownerAddressState: filing.ownerAddressState,
    ownerAddressPostal: filing.ownerNoPostalCode === true ? null : filing.ownerAddressPostal,
    ownerAddressCountry: filing.ownerAddressCountry,
    ownerHasFtin: filing.ownerHasFtin,
    ownerNoPostalCode: filing.ownerNoPostalCode,
    ownerCountryCitizenship: requiredString(filing.ownerCountryCitizenship),
    ownerCountryTaxResidence: requiredString(filing.ownerCountryTaxResidence),
    ownerCountryBusiness: requiredString(filing.ownerCountryBusiness),
    ownerFtin: filing.ownerHasFtin === false
      ? "None"
      : invalidFtin ? "" : requiredString(filing.ownerFtin),
    ownerItin: filing.ownerItin ?? null,
    ownerSsn: ownerSsn.kind === "ok" ? ownerSsn.ssn : null,
    ownerSsnUndecryptable: ownerSsn.kind === "undecryptable",
    ownerReferenceId: filing.ownerReferenceId ?? null,
    taxYears,
    ...(intakeWarnings.length > 0 ? { intakeWarnings } : {}),
    isDiirsp: filing.isDiirsp ?? false,
    isFinalReturn: filing.isFinalReturn ?? false,
    dissolvedAt,
    extensionFiled: filing.extensionFiled ?? null,
    extensionTransmittedAt,
    reasonableCauseNarrative: filing.reasonableCauseNarrative ?? null,
    paidPreparerMode: filing.paidPreparerMode ?? null,
    irsMayDiscussWithPreparer: filing.irsMayDiscussWithPreparer ?? null,
    yearData,
  };
}

// Never throws: an SSN that cannot be decrypted (key missing or wrong, value
// altered) must not crash generation — payment and the admin tools still get a
// package (4b(1)/8b(1) as without an SSN) and pre-flight fails A36. Never logs
// the value.
function ownerSsnForPackage(
  ciphertext: string | null | undefined,
): { kind: "none" } | { kind: "ok"; ssn: string } | { kind: "undecryptable" } {
  if (!ciphertext) return { kind: "none" };
  try {
    const ssn = normalizeSsn(decryptPii(ciphertext));
    return /^\d{9}$/.test(ssn) ? { kind: "ok", ssn } : { kind: "undecryptable" };
  } catch {
    return { kind: "undecryptable" };
  }
}

function parseOwnerPaidCosts(value: unknown, taxYear: number): OwnerPaidCost[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new NeedsReviewError(`Tax year ${taxYear}: owner-paid cost row ${index + 1} is malformed.`);
    }
    const cost = item as Record<string, unknown>;
    const validCategory = [
      "state_filing_fee",
      "registered_agent",
      "formation_or_ein_service",
      "software_subscriptions",
      "initial_bank_funding",
      "other",
    ].includes(cost.category as string);
    const valid =
      validCategory &&
      typeof cost.category === "string" &&
      typeof cost.date === "string" &&
      typeof cost.amountCents === "number" &&
      Number.isFinite(cost.amountCents) &&
      (cost.note === undefined || typeof cost.note === "string");
    if (!valid) {
      throw new NeedsReviewError(`Tax year ${taxYear}: owner-paid cost row ${index + 1} is malformed.`);
    }
    return {
      category: cost.category as OwnerPaidCost["category"],
      date: cost.date as string,
      amountCents: cost.amountCents as number,
      note: cost.note as string | undefined,
    };
  });
}

function parseZeroConfirmations(value: unknown): ZeroConfirmations {
  if (!value || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  const out: ZeroConfirmations = {};
  for (const key of [
    "contributions",
    "distributions",
    "loansFromOwner",
    "loansToOwner",
    "ownerPaidCosts",
  ] as const) {
    if (raw[key] === true) out[key] = true;
  }
  const loanSafeHaven = loanSafeHavenOf(value);
  return loanSafeHaven ? { ...out, loanSafeHaven } : out;
}

function requiredString(value: string | null | undefined): string {
  return value ?? "";
}

function validDate(value: Date | string | null | undefined): Date | null {
  return value != null && storedDateOnly(value) ? new Date(value) : null;
}

// P0-4 layer (b): never throws for row content. A row with no valid USD
// amount is kept with amountMissing (amountCents 0, out of every total, A38);
// it is never treated as a real $0 payment.
function reportableTransaction(row: PartVRow): ReportableTxInput {
  return {
    date: row.date,
    description: row.description,
    ...(row.counterparty ? { counterparty: row.counterparty } : {}),
    amountCents: row.amountInputTruncated ? null : row.amountCents ?? 0,
    category: row.category,
    ...(row.amountCents === null ? { amountMissing: true } : {}),
    ...(row.rule === CONVERTED_TOTAL_RULE || row.rule === LOAN_QUESTION_RULE ? { totalOnly: true } : {}),
    ...(row.paidVia ? { paidVia: row.paidVia } : {}),
    ...(row.currency ? { currency: row.currency } : {}),
    ...(row.originalAmount != null ? { originalAmount: row.originalAmount } : {}),
    ...(row.originalAmountInput ? { originalAmountInput: row.originalAmountInput } : {}),
  };
}

const packageNonCashTransferSchema = nonCashTransferSchema.omit({ id: true });

function parseNonCashTransfers(value: unknown): NonCashTransfer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (item && typeof item === "object" && (item.fairMarketValueTruncated === true ||
        (typeof item.fairMarketValueInput === "string" && item.fairMarketValueInput.trim()))) return [];
    const parsed = packageNonCashTransferSchema.safeParse(item);
    if (!parsed.success) return [];
    return [{ ...parsed.data, alsoInPartV: parsed.data.alsoInPartV ?? false }];
  });
}
