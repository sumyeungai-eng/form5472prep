import { isPdfEncodable, PDF_TEXT_MESSAGE } from "@/lib/pdfText";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getOwnedFiling, getCurrentUser, getSessionId, toClientFiling } from "@/lib/session";
import { getCurrentPartner } from "@/lib/partner/auth";
import { cookies } from "next/headers";
import { INVITE_COOKIE, parseInviteCookie } from "@/lib/filingInvite";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isExtraYearPrepayment } from "@/lib/preorder";
import { totalPriceCents, partnerTotalPriceCents, isTier } from "@/lib/pricing";
import { del } from "@/lib/storage";
import { clearInheritedSsnOnOwnerChange, INHERITED_SSN_OWNER_FIELDS, NO_PACKAGE_ARTIFACTS } from "@/lib/extraPayment/prefillDraft";
import { collectFilingStorageKeys, type FilingWithKeys } from "@/lib/filingStorageKeys";
import { isValidPbaCode } from "@/lib/irsCodes";
import { normalizeUsStateCode } from "@/lib/pdf/textFormat";
import {
  entitySchema,
  mailingZipSchema,
  reasonableCauseNarrativeSchema,
  ownerBaseSchema,
  ownerNamePartsSchema,
  makeYearDataSchema,
  makeYearScopeSchema,
  maxSelectableTaxYear,
  makeOwnerPaidCostsSchema,
  zeroConfirmationsSchema,
  nonCashTransferDraftsSchema,
  clipNonCashTransferText,
  NON_CASH_TRANSFER_TEXT_FIELDS,
  NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE,
  looksLikeUsItin,
  ITIN_IN_FTIN_MESSAGE,
  RCS_TEXT_MAX,
  BULK_PASTE_MAX,
  INTAKE_TEXT_TRUNCATED_MESSAGE,
  nonCashTransferSchema,
  checkoutEmailSchema,
  ANNUAL_AMOUNT_FIELDS,
  ANNUAL_AMOUNT_RANGE_MESSAGE,
  INTAKE_AMOUNT_FORMAT_MESSAGE,
  INTAKE_AMOUNT_TRUNCATED_MESSAGE,
  annualAmountInputsSchema,
  customerPartVRowDraftsSchema,
  transactionDraftSchema,
  transactionDraftWarnings,
  type TransactionDraft,
  MAX_ANNUAL_AMOUNT,
  MAX_INTAKE_PATCH_BYTES,
  FORMATION_DATE_MESSAGE,
  PRIOR_FORM_5472_ANSWERS,
  type IntakeWarning,
  DRAFT_INTAKE_KEY,
  draftIntakeFrom,
  eligibilityAnswersSchema,
  isRealDateOnly,
  storedDateOnly,
  validateDissolvedAt,
  extensionAnswerRequired,
  isYearDelinquent,
  type ExtensionFacts,
} from "@/lib/schemas";
import { clipRowAmountInput, hasInvalidLoanAmount, keepLoanSafeHaven, MAX_AMOUNT_INPUT_LENGTH, MAX_USD_CENTS, parseDecimalAmount, parseUsdCents, savePartVRow, type PartVRow } from "@/lib/partV";
import { assignYearRowIds, hydrateYearRowIds, storedYearRowsById, unchangedYearField, yearJsonRow, yearTextTruncation } from "@/lib/yearJsonRows";

const stripNul = (value: string) => value.replaceAll("\0", "");
// Keep malformed numeric inputs distinguishable from valid amounts.
const replaceAmountNul = (value: string) => value.replaceAll("\0", "\uFFFD");
const yearRowAmountInputs = new Set(["amountInput", "originalAmountInput", "fairMarketValueInput"]);

function cleanYearRowText(value: unknown) {
  if (!Array.isArray(value)) return value;
  return value.map((item: unknown) => {
    const row = yearJsonRow(item);
    if (!row) return item;
    return Object.fromEntries(Object.entries(row).map(([field, value]) => {
      if (field === "id" || typeof value !== "string") return [field, value];
      return [field, yearRowAmountInputs.has(field) ? replaceAmountNul(value) : stripNul(value)];
    }));
  });
}

function matchCustomerYearRows<Row extends { id?: string }>(
  rows: Row[],
  incoming: unknown,
  stored: unknown,
  year: number,
  field: Parameters<typeof storedYearRowsById>[2],
) {
  const byId = storedYearRowsById(stored, year, field);
  // The draft schema removes unusable IDs. Match those rows against the
  // original inputs before assigning replacements.
  const byPosition = rows.map((row, index) => {
    if (row.id !== undefined || !Array.isArray(stored)) return undefined;
    const previous = yearJsonRow(stored[index]);
    const id = Array.isArray(incoming) ? yearJsonRow(incoming[index])?.id : undefined;
    return previous?.id == null || previous.id === "" || previous.id === id ? previous : undefined;
  });
  return assignYearRowIds(rows).map((row, index) => ({
    row,
    previous: row.id === rows[index].id ? byId.get(row.id) : byPosition[index],
  }));
}

// Filing-quality checks supply warnings. The write validates types and size
// separately, then keeps values that don't meet these checks as draft text.
const patchFieldChecks = {
  ...entitySchema.shape,
  ...ownerBaseSchema.shape,
  llcCountry: z.string().trim().min(1).max(60).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerAddressStreet: z.string().trim().max(200).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerAddressCity: z.string().trim().max(120).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerAddressState: z.string().trim().max(120).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerAddressPostal: z.string().trim().max(40).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerAddressCountry: z.string().trim().max(60).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  reasonableCauseNarrative: reasonableCauseNarrativeSchema,
};

const EXTENSION_ANSWERS = ["yes", "no", "not_sure"] as const;
const EXTENSION_METHODS = ["fax", "certified_mail", "mail", "not_sure"] as const;
const EXTENSION_DESTINATIONS = ["ogden", "standard", "not_sure"] as const;
const MAX_INTAKE_YEARS = 20;

async function readPatchBody(req: Request) {
  const reader = req.body?.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let input = "";
  while (reader) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > MAX_INTAKE_PATCH_BYTES) {
      await reader.cancel();
      return null;
    }
    input += decoder.decode(chunk.value, { stream: true });
  }
  return JSON.parse(input + decoder.decode()) as unknown;
}

// Filing.sessionId is the fs_session cookie value (a bearer credential) and
// must never be serialised. Customer API: drop the session credential AND
// staff-only columns via toClientFiling (route tests must partially mock
// @/lib/session so the real helper runs).
function withoutSessionId<T extends { sessionId: string | null }>(filing: T) {
  return toClientFiling(filing);
}

export async function GET(_: Request, { params }: { params: { id: string } }) {
  const owned = await getOwnedFiling(params.id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const filing = await prisma.filing.findUnique({
    where: { id: owned.id },
    include: { yearData: true },
  });
  if (!(await getOwnedFiling(owned.id))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(filing ? withoutSessionId(filing) : null);
}

// PATCH accepts a partial set of fields and persists them.
// Wizard steps call this incrementally as the user advances.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const filing = await getOwnedFiling(params.id, "edit");
  if (!filing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (filing.status !== "DRAFT" || (filing.testStatus && filing.testStatus !== "draft"))
    return NextResponse.json({ error: "Filing is locked" }, { status: 409 });

  const invalid = (field: string, message: string) =>
    NextResponse.json({ error: "Validation failed", issues: [{ field, message }] }, { status: 400 });
  const warnings: IntakeWarning[] = [];
  const warn = (field: string, message: string) => warnings.push({ field, message });
  type DraftIntake = ReturnType<typeof draftIntakeFrom>;
  const draftChanges: { [K in keyof DraftIntake]?: DraftIntake[K] | null } = {};
  type AnnualAmountField = (typeof ANNUAL_AMOUNT_FIELDS)[number];
  const textLengthChanges = new Map<string, boolean>();
  function truncateText(field: string, value: string | null, max = RCS_TEXT_MAX, reportWarning = true) {
    const truncated = value !== null && value.length > max;
    textLengthChanges.set(field, truncated || textLengthChanges.get(field) === true);
    if (truncated && reportWarning) {
      warn(field, max === RCS_TEXT_MAX ? INTAKE_TEXT_TRUNCATED_MESSAGE
        : `This answer was shortened to ${max.toLocaleString("en-US")} characters.`);
    }
    // Avoid splitting an astral character at the storage boundary.
    return value?.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") ?? null;
  }
  const annualAmountDrafts: Record<number, Partial<Record<AnnualAmountField, string | null>>> = {};
  const transactionDrafts: Record<number, TransactionDraft | null> = {};

  let rawBody: unknown;
  try {
    rawBody = await readPatchBody(req);
  } catch {
    return invalid("", "Expected a JSON object");
  }
  if (rawBody === null) return invalid("", "Expected a JSON object of at most 2 MiB");
  const parsedBody = z.record(z.string(), z.unknown()).safeParse(rawBody);
  if (!parsedBody.success) return invalid("", "Expected a JSON object");
  // Individual keys and nested payloads are validated before use below.
  const body = parsedBody.data;
  const hasKey = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
  const savedIntake = draftIntakeFrom(filing.validationIssuesJson);

  // Whitelist editable fields.
  const stringFields = [
    "llcName",
    "llcEin",
    "llcAddress",
    "llcCity",
    "llcState",
    "llcZip",
    "llcCountry",
    "llcCountryBusiness",
    "llcBusinessActivity",
    "llcBusinessCode",
    "ownerName",
    "ownerAddress",
    "ownerAddressStreet",
    "ownerAddressCity",
    "ownerAddressState",
    "ownerAddressPostal",
    "ownerAddressCountry",
    "ownerCountryCitizenship",
    "ownerCountryTaxResidence",
    "ownerCountryBusiness",
    "ownerFtin",
    "ownerItin",
    "ownerReferenceId",
    "reasonableCauseNarrative",
    "priorForm5472Filed",
  ] as const;

  const booleanFields = [
    "ownerHasFtin", "ownerNoPostalCode", "llcAddressIsRegisteredAgentOnly",
    "hasUsSourceIncome", "usTaxWithheld",
  ] as const;
  const dateFields = ["llcDateIncorporated", "dissolvedAt", "extensionTransmittedAt"] as const;
  const textFields = [
    ...stringFields, ...dateFields, "llcFormationState", "extensionFiled",
    "extensionMethod", "extensionDestination", "email", "reviewEmail",
  ] as const;
  const editable = new Set<string>([
    ...textFields, ...booleanFields, "llcMemberCount", "eligibilityAnswers",
    "taxYears", "isFinalReturn", "tier", "yearData", "ownerNameParts", "extensionAnswerYear",
  ]);
  const forbidden = Object.keys(body).find((key) => !editable.has(key));
  if (forbidden) return invalid(forbidden, "This field cannot be edited");
  for (const field of textFields) {
    if (!hasKey(field)) continue;
    const value = body[field];
    if (value === null && field !== "llcCountry") {
      if (field === "reasonableCauseNarrative") truncateText(field, null);
      continue;
    }
    if (typeof value !== "string" || value.includes("\0")) return invalid(field, "Expected text");
    if (field === "reasonableCauseNarrative" || field === "reviewEmail") body[field] = truncateText(field, value);
    else if (value.length > RCS_TEXT_MAX) return invalid(field, "Expected text of at most 20,000 characters");
  }
  for (const field of ["taxYears", "yearData"] as const) {
    const list = body[field];
    if (hasKey(field) && (!Array.isArray(list) || list.length > MAX_INTAKE_YEARS)) {
      return invalid(field, "Expected a list of at most 20 years");
    }
  }
  // Coherent but non-fileable selections are allowed in a draft. Keep the
  // structural bounds on years for which this application can prepare forms.
  const taxYearSchema = makeYearScopeSchema(true).shape.taxYears.element;
  const parsedYears = z.array(taxYearSchema).optional().safeParse(body.taxYears);
  if (!parsedYears.success) return invalid("taxYears", "Invalid tax years");
  const requestedYears = parsedYears.data ? Array.from(new Set(parsedYears.data)) : null;
  const clearedExtensionYear = taxYearSchema.optional().safeParse(body.extensionAnswerYear);
  if (!clearedExtensionYear.success || (clearedExtensionYear.data !== undefined && requestedYears?.length !== 0)) {
    return invalid("extensionAnswerYear", "Expected the Form 7004 year when clearing tax years");
  }
  if (!filing.prepaidPaymentRef && hasKey("tier") && typeof body.tier !== "string") return invalid("tier", "Expected a tier");
  if (hasKey("isFinalReturn") && typeof body.isFinalReturn !== "boolean") {
    return invalid("isFinalReturn", "Expected true or false");
  }

  const data: Record<string, unknown> = {};
  const radioAnswer = <T extends string>(field: string, allowed: readonly T[], message: string): T | null => {
    const value = body[field];
    if (value == null) return null;
    const answer = allowed.find((item) => item === value);
    if (answer === undefined) warn(field, message);
    return answer ?? null;
  };
  for (const field of stringFields) {
    if (field === "llcZip") continue;
    if (!hasKey(field)) continue;
    if (field === "priorForm5472Filed") {
      data[field] = radioAnswer(field, PRIOR_FORM_5472_ANSWERS, "Answer yes, no, or not sure");
      continue;
    }
    const result = patchFieldChecks[field].safeParse(body[field]);
    if (!result.success) {
      for (const issue of result.error.issues) warn(field, issue.message);
    }
    data[field] = result.success && field !== "llcEin" ? result.data : body[field];
  }
  if (hasKey("llcZip") || hasKey("llcCountry")) {
    const country = hasKey("llcCountry") ? body.llcCountry as string : filing.llcCountry;
    const zip = hasKey("llcZip") ? body.llcZip : filing.llcZip;
    const result = mailingZipSchema(country).safeParse(zip ?? "");
    if (!result.success) warn("llcZip", result.error.issues[0].message);
    if (hasKey("llcZip")) data.llcZip = result.success && zip !== null ? result.data : zip;
  }
  if (hasKey("ownerNameParts")) {
    const names = ownerNamePartsSchema.safeParse(body.ownerNameParts);
    if (!names.success || Object.values(names.data).some((name) => name.includes("\0"))) {
      return invalid("ownerNameParts", "Expected first, middle and last name text");
    }
    draftChanges.ownerNameParts = names.data;
  }
  if (typeof data.ownerFtin === "string" && looksLikeUsItin(data.ownerFtin)) warn("ownerFtin", ITIN_IN_FTIN_MESSAGE);
  if (hasKey("llcFormationState")) {
    const state = body.llcFormationState as string | null;
    data.llcFormationState = normalizeUsStateCode(state) ?? state;
    if (state && !normalizeUsStateCode(state)) warn("llcFormationState", "Use a two-letter U.S. state code");
  }
  for (const field of booleanFields) {
    if (!hasKey(field)) continue;
    if (typeof body[field] !== "boolean" && body[field] !== null) return invalid(field, "Expected true or false");
    data[field] = body[field];
  }
  if (hasKey("eligibilityAnswers")) {
    const parsed = eligibilityAnswersSchema.safeParse(body.eligibilityAnswers);
    if (!parsed.success) return invalid("eligibilityAnswers", "Expected yes, no, or not sure");
    draftChanges.eligibilityAnswers = parsed.data;
    data.llcMemberCount = parsed.data.isMultiMember === true ? 2 : parsed.data.isMultiMember === false ? 1 : null;
  }

  if (hasKey("llcMemberCount") && body.llcMemberCount !== null && typeof body.llcMemberCount !== "number") {
    return NextResponse.json(
      {
        error: "Validation failed",
        issues: [{ field: "llcMemberCount", message: "Member count must be 1 or 2" }],
      },
      { status: 400 },
    );
  }
  if (typeof body.llcMemberCount === "number") {
    const parsedCount = z.number().int().min(1).max(2).safeParse(body.llcMemberCount);
    if (!parsedCount.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          issues: [{ field: "llcMemberCount", message: "Member count must be 1 or 2" }],
        },
        { status: 400 },
      );
    }
    data.llcMemberCount = parsedCount.data;
  } else if (hasKey("llcMemberCount")) {
    data.llcMemberCount = null;
  }

  const ownerAddressTouched = [
    "ownerAddressStreet",
    "ownerAddressCity",
    "ownerAddressState",
    "ownerAddressPostal",
    "ownerAddressCountry",
    "ownerNoPostalCode",
  ].some((k) => hasKey(k));
  if (ownerAddressTouched) {
    const effectiveOwnerNoPostalCode = hasKey("ownerNoPostalCode")
      ? body.ownerNoPostalCode === true
      : filing.ownerNoPostalCode === true;
    const effectivePostal = hasKey("ownerAddressPostal")
      ? String(body.ownerAddressPostal ?? "").trim()
      : (filing.ownerAddressPostal ?? "").trim();
    const effectiveState = hasKey("ownerAddressState")
      ? String(body.ownerAddressState ?? "").trim()
      : (filing.ownerAddressState ?? "").trim();
    if (!effectiveState) warn("ownerAddressState", "Enter your state or province");
    if (!effectiveOwnerNoPostalCode && !effectivePostal) {
      warn("ownerAddressPostal", "Enter a postal code unless your country does not use them");
    }
  }

  if (hasKey("llcDateIncorporated")) {
    const value = typeof body.llcDateIncorporated === "string" ? body.llcDateIncorporated.trim() : "";
    const valid = isRealDateOnly(value);
    data.llcDateIncorporated = valid ? new Date(value) : null;
    draftChanges.llcDateIncorporated = valid ? null : value;
    if (!valid) warn("llcDateIncorporated", FORMATION_DATE_MESSAGE);
  }

  // Allow updating tier directly (the /pricing CTA + /start?tier= flow sets it).
  if (filing.prepaidPaymentRef) {
    // The tier was fixed when it was paid: always Standard on the $99 page, chosen at checkout for a pre-order.
    if (hasKey("tier") && isExtraYearPrepayment(filing)) data.tier = "standard";
  } else if (typeof body.tier === "string" && isTier(body.tier)) {
    data.tier = body.tier;
  }

  // Final short-year return: the LLC was dissolved/closed mid-year, so its tax
  // year has already ended even though the calendar year hasn't. This is the
  // ONLY case in which a filer may report the current year — resolve the flag
  // before the year validation below so this request is judged against the
  // value it is establishing, not the stale stored one.
  const isFinalReturnUpdate =
    typeof body.isFinalReturn === "boolean" ? (body.isFinalReturn as boolean) : undefined;
  const effectiveFinal = isFinalReturnUpdate ?? filing.isFinalReturn;
  if (isFinalReturnUpdate !== undefined) data.isFinalReturn = isFinalReturnUpdate;

  // The dissolution date this PATCH will persist, as a raw YYYY-MM-DD string (or
  // null). A final short year's IRS deadline is keyed to the dissolution month,
  // so the per-year delinquency test below needs it; the same value is validated
  // and converted to a Date in the dissolvedAt block further down. Only a final
  // return carries one — null otherwise so ordinary years use the April-15 rule.
  const dissolvedAtProvided = hasKey("dissolvedAt");
  const rawDissolvedAt = dissolvedAtProvided
    ? body.dissolvedAt as string | null
    : storedDateOnly(filing.dissolvedAt);

  // The LLC's formation date after this patch — the entity step may be setting
  // it in this very request. Both the "no tax year before the LLC existed" check
  // and the dissolution-date ordering check below are keyed to it.
  const effectiveFormedAt = hasKey("llcDateIncorporated")
    ? (data.llcDateIncorporated as Date | null)
    : filing.llcDateIncorporated;
  const formationYear =
    effectiveFormedAt && !Number.isNaN(effectiveFormedAt.getTime())
      ? effectiveFormedAt.getUTCFullYear()
      : null;

  // ─── Form 7004 extension gate ───
  // Whether a return is late is a LEGAL CHARACTERISATION, and this route used
  // to infer it from the calendar alone — which misclassified every validly
  // extended filer as delinquent (live incident 2026-08-25). These four
  // answers are the customer-supplied fact that overrides the inference; we
  // persist the raw INPUTS and re-derive the verdict through the shared
  // helpers, so the record shows what the customer told us and when.
  const extensionTouched = (requestedYears?.length !== 0 || clearedExtensionYear.data !== undefined) && (
    hasKey("extensionFiled") ||
    hasKey("extensionTransmittedAt") ||
    hasKey("extensionMethod") ||
    hasKey("extensionDestination"));

  // ─── A Form 7004 belongs to ONE tax year ───
  // So the stored answers describe max(stored taxYears) and nothing else. When
  // this request moves that latest year — e.g. the customer adds a 2026 final
  // year on top of a 2025 catch-up — the stored "yes, transmitted 2026-04-15"
  // would silently be re-read as an extension of the NEW year, extending a
  // deadline no 7004 ever covered. Detected here, before the effective facts
  // are resolved, so the stale answers never reach the validation, the isDiirsp
  // recompute, or the database.
  //
  const latestYear = (years: number[]) => years.length ? years.reduce((latest, year) => Math.max(latest, year)) : null;
  const storedMaxYear = latestYear(filing.taxYears);
  const requestedMaxYear = requestedYears ? latestYear(requestedYears) : null;
  if (typeof data.llcBusinessCode === "string") {
    const businessCodeYear = requestedMaxYear ?? storedMaxYear ?? new Date().getFullYear() - 1;
    if (!isValidPbaCode(data.llcBusinessCode, businessCodeYear)) {
      warn("llcBusinessCode", "Choose a business activity code from the IRS list.");
    }
  }
  const dissolvedAtTouched = dissolvedAtProvided || isFinalReturnUpdate !== undefined || requestedYears !== null;
  const draftDissolution = draftIntakeFrom(filing.validationIssuesJson).dissolvedAt;
  const proposedDissolution = effectiveFinal
    ? dissolvedAtProvided ? rawDissolvedAt : rawDissolvedAt ?? draftDissolution
    : null;
  const dissolutionDay = proposedDissolution?.trim();
  const dissolutionWarning = effectiveFinal
    ? validateDissolvedAt(proposedDissolution, requestedYears ?? filing.taxYears, effectiveFormedAt)
    : null;
  const effectiveDissolvedAt = !dissolutionWarning && dissolutionDay && isRealDateOnly(dissolutionDay)
    ? dissolutionDay
    : null;
  if (dissolvedAtTouched) {
    if (dissolutionWarning) warn("dissolvedAt", dissolutionWarning);
    data.dissolvedAt = effectiveDissolvedAt ? new Date(effectiveDissolvedAt) : null;
    if (dissolutionWarning || draftDissolution !== undefined) {
      draftChanges.dissolvedAt = dissolutionWarning ? proposedDissolution ?? "" : null;
    }
  }

  // An empty selection suspends the extension's year association. Selecting
  // that year again restores it, while a different latest year needs its own answers.
  const extensionAnswerYear = storedMaxYear ?? savedIntake.extensionAnswerYear ?? null;
  const nextExtensionYear = clearedExtensionYear.data ?? requestedMaxYear;
  const maxYearChanged = nextExtensionYear !== null && nextExtensionYear !== extensionAnswerYear;
  if (requestedYears !== null) {
    const suspendedYear = clearedExtensionYear.data ?? storedMaxYear;
    if (requestedMaxYear === null && suspendedYear !== null) draftChanges.extensionAnswerYear = suspendedYear;
    if (requestedMaxYear !== null && savedIntake.extensionAnswerYear !== undefined) draftChanges.extensionAnswerYear = null;
  }

  // Baseline = what the filing already knows, EXCEPT when the latest year just
  // moved: then the stored answers belong to a year this filing no longer
  // reports as its latest, so they are treated as absent. Anything this request
  // states explicitly still wins — the customer re-answering for the new year
  // set is a fact, not a carry-over.
  const extensionBaselineFiled = maxYearChanged ? null : filing.extensionFiled;
  const extensionBaselineTransmittedAt = maxYearChanged ? null : filing.extensionTransmittedAt;
  const extensionBaselineMethod = maxYearChanged ? null : filing.extensionMethod;
  const extensionBaselineDestination = maxYearChanged ? null : filing.extensionDestination;

  // Effective facts = this request's values where it supplied them, the baseline
  // otherwise. Both the validation below and the isDiirsp recompute judge
  // the state the filing will be in AFTER this patch, never the stale one.
  const effectiveExtensionFiled: string | null = extensionTouched && hasKey("extensionFiled")
    ? radioAnswer("extensionFiled", EXTENSION_ANSWERS, "Answer yes, no, or not sure")
    : extensionBaselineFiled;
  let effectiveExtensionTransmittedAt = extensionBaselineTransmittedAt;
  if (extensionTouched && hasKey("extensionTransmittedAt")) {
    const value = typeof body.extensionTransmittedAt === "string" ? body.extensionTransmittedAt.trim() : "";
    const valid = isRealDateOnly(value);
    effectiveExtensionTransmittedAt = valid ? new Date(value) : null;
    draftChanges.extensionTransmittedAt = valid ? null : value;
    if (value && !valid) warn("extensionTransmittedAt", "Enter a valid Form 7004 transmission date");
  } else if (maxYearChanged && savedIntake.extensionTransmittedAt !== undefined) {
    draftChanges.extensionTransmittedAt = null;
  }
  const effectiveExtensionMethod: string | null = extensionTouched && hasKey("extensionMethod")
    ? radioAnswer("extensionMethod", EXTENSION_METHODS, "Choose how the Form 7004 was sent")
    : extensionBaselineMethod;
  const effectiveExtensionDestination: string | null = extensionTouched && hasKey("extensionDestination")
    ? radioAnswer("extensionDestination", EXTENSION_DESTINATIONS, "Choose where the Form 7004 was sent")
    : extensionBaselineDestination;

  if (extensionTouched || maxYearChanged) {
    // A supplied transmission date must be real, but it is optional. The
    // customer's statement that a Form 7004 was filed is accepted as given.
    // A late-sent 7004 is also a true fact worth recording; it simply fails
    // isExtensionValid and so does not make the return timely.

    if (effectiveExtensionFiled === "yes") {
      data.extensionFiled = "yes";
      // Written from the EFFECTIVE values rather than only the supplied keys:
      // when the latest year just moved, the baseline is already null, so the
      // previous year's date/method/destination are cleared in this same update
      // instead of surviving underneath a freshly re-answered "yes". When the
      // year didn't move the effective value IS the stored one, so this is a
      // no-op write for any field this request left alone.
      data.extensionTransmittedAt = effectiveExtensionTransmittedAt
        ? new Date(effectiveExtensionTransmittedAt as string | Date)
        : null;
      data.extensionMethod = effectiveExtensionMethod;
      data.extensionDestination = effectiveExtensionDestination;
      // The uploaded proof is a copy of ONE year's 7004. A new latest year
      // makes it evidence for a year this filing no longer treats as latest, so
      // it must not sit under the new answer. (The R2 object itself is left in
      // place — the key is what stops the admin view showing it as proof of
      // this filing's extension.)
      if (maxYearChanged) data.extensionProofKey = null;
    } else {
      // null / "no" / "not_sure": the supporting details describe an extension
      // that (as far as this filing now records) doesn't exist. Cleared in the
      // SAME update so a customer who answers "yes", fills in a date, then
      // changes to "no" can't leave a stale 7004 date behind for the
      // accountant — or for effectiveDueDateUtc — to trip over.
      if (draftChanges.extensionTransmittedAt !== undefined ||
          savedIntake.extensionTransmittedAt !== undefined) {
        draftChanges.extensionTransmittedAt = null;
      }
      data.extensionFiled = effectiveExtensionFiled;
      data.extensionTransmittedAt = null;
      data.extensionMethod = null;
      data.extensionDestination = null;
      // The uploaded proof belongs to the answer being cleared. Leaving the key
      // behind would show the admin a 7004 receipt attached to a filing that
      // now says no extension exists — the cascade has to reach it too. The R2
      // object is deliberately not deleted here; only the reference is dropped.
      data.extensionProofKey = null;
    }
  }

  // The facts the delinquency test will use. transmittedAt is only meaningful
  // alongside a "yes", matching what the update above persists.
  const extFacts: ExtensionFacts = {
    filed: effectiveExtensionFiled,
    transmittedAt: effectiveExtensionFiled === "yes" ? effectiveExtensionTransmittedAt : null,
  };

  if ((extensionTouched || dissolvedAtTouched) && extensionAnswerRequired({
    taxYears: requestedYears ?? filing.taxYears,
    isFinalReturn: effectiveFinal,
    dissolvedAt: effectiveDissolvedAt,
    extensionFiled: effectiveExtensionFiled,
  })) {
    warn("extensionFiled", "Tell us if you filed Form 7004 so we can confirm your deadline.");
  }

  // A Form 7004 covers ONE tax year, so on a multi-year catch-up the extension
  // facts apply ONLY to the latest year — every earlier year is judged with no
  // extension at all.
  //
  // "Not sure" collapses to NOT delinquent: defaulting an unknown to "late"
  // would print a delinquency admission on the customer's forms that no fact
  // supports. The order is instead flagged for the accountant (derivable from
  // the stored extensionFiled — deliberately no extra derived column), who
  // already reviews every package before fax.
  const recomputeIsDiirsp = (years: number[]): boolean => {
    if (years.length === 0) return false;
    // NOTE: the "not sure" deferral lives INSIDE isYearDelinquent (per-year),
    // so an unclear latest-year extension never strips the reasonable-cause
    // protection from unambiguously-late earlier years in the same bundle.
    const maxYear = latestYear(years);
    return years.some((y) =>
      isYearDelinquent(y, effectiveDissolvedAt, y === maxYear ? extFacts : null),
    );
  };

  const selectedYears = requestedYears ?? filing.taxYears;
  if (requestedYears !== null || isFinalReturnUpdate !== undefined || hasKey("llcDateIncorporated")) {
    if (selectedYears.length === 0) warn("taxYears", "Select at least one year");
    if (formationYear !== null && selectedYears.some((year) => year < formationYear)) {
      warnings.push({
        field: "taxYears",
        message: "You can't file a tax year before the LLC existed.",
        code: "yearBeforeFormation",
        params: { formationYear },
      });
    }
    if (!effectiveFinal && selectedYears.some((year) => year > maxSelectableTaxYear(false, undefined, !filing.partnerId))) {
      warn("taxYears", "The current tax year can only be filed early as a final return.");
    }
  }
  if (requestedYears !== null) {
    const years = requestedYears.sort((a, b) => a - b);
    data.taxYears = years;
    if (years.length === 0 || draftIntakeFrom(filing.validationIssuesJson).taxYearsCleared) {
      draftChanges.taxYearsCleared = years.length === 0 ? true : null;
    }
    // Per-year delinquency drives DIIRSP. A FINAL short year's deadline is NOT
    // the following April 15 — it's the 15th day of the 4th month after the
    // dissolution month (IRC §6072 applied to the short period), so a final
    // return dissolved early enough in the year can already be late while a
    // full-year return for the same calendar year would still be timely. The
    // shared isYearDelinquent encodes both rules; feed it the dissolution date
    // (null for non-final filings, so those keep the April-15 deadline).
    data.isDiirsp = recomputeIsDiirsp(years);
  }

  // Either pricing input can change independently in a draft.
  if (!filing.prepaidPaymentRef && (data.taxYears !== undefined || data.tier !== undefined)) {
    const tierValue = (data.tier as string) ?? filing.tier;
    const yearCount = ((data.taxYears as number[] | undefined) ?? filing.taxYears).length;
    data.amountPaid = filing.partnerId
      ? partnerTotalPriceCents(tierValue, yearCount)
      : totalPriceCents(tierValue, yearCount);
  }

  // An extension answer ALONE has to be able to flip the classification: the
  // wizard's extension step saves without resending taxYears, and the stored
  // isDiirsp would otherwise keep the pre-extension (delinquent) verdict all
  // the way to the PDF. Equivalent to recomputing against
  // `body.taxYears ?? filing.taxYears` — the array case was just handled above.
  if ((extensionTouched || dissolvedAtTouched) && data.isDiirsp === undefined) {
    data.isDiirsp = recomputeIsDiirsp(filing.taxYears);
  }

  const resolvedYearData: Array<{
    taxYear: number;
    amounts: Partial<Record<AnnualAmountField, number>>;
    otherTransactionsNote: unknown;
    noReportableTransactions: boolean | undefined;
    cleanTransactions: PartVRow[] | undefined;
    replaceReportableTransactions: boolean;
    cleanOwnerPaidCosts: z.infer<ReturnType<typeof makeOwnerPaidCostsSchema>> | undefined;
    cleanZeroConfirmations: z.infer<typeof zeroConfirmationsSchema> | undefined;
    nonCashTransfers: z.infer<typeof nonCashTransferDraftsSchema>;
    rcsWhyMissed: string | null;
    rcsWhyMissedRaw: string | null | undefined;
    rcsWhenLearned: string | null;
    rcsNoIrsNoticeConfirmed: boolean | null;
    hasNonCashTransfers: boolean;
    hasRcsWhyMissed: boolean;
    hasRcsWhenLearned: boolean;
    hasRcsNoIrsNoticeConfirmed: boolean;
  }> = [];
  if (Array.isArray(body.yearData)) {
    const yearDataSchema = makeYearDataSchema(true).extend({
      totalAssetsYearEnd: z.number(),
      contributions: z.number(),
      distributions: z.number(),
      nonCashTransfers: nonCashTransferDraftsSchema.optional().nullable(),
    });
    const seenYears = new Set<number>();
    for (const y of body.yearData) {
      if (!y || typeof y !== "object" || Array.isArray(y)) return invalid("yearData", "Expected an object per year");
      const yHasKey = (k: string) => Object.prototype.hasOwnProperty.call(y, k);
      const yearFields = new Set([
        "taxYear", "totalAssetsYearEnd", "contributions", "distributions", "otherTransactionsNote",
        "noReportableTransactions", "reportableTransactions", "replaceReportableTransactions", "ownerPaidCosts",
        "zeroConfirmations", "nonCashTransfers", "rcsWhyMissed", "rcsWhyMissedRaw", "rcsWhenLearned",
        "rcsNoIrsNoticeConfirmed", "transactionDraft", "annualAmountInputs", "truncatedAmountFields",
      ]);
      const forbiddenYearField = Object.keys(y).find((key) => !yearFields.has(key));
      if (forbiddenYearField) return invalid(`yearData.${forbiddenYearField}`, "This field cannot be edited");
      for (const field of ANNUAL_AMOUNT_FIELDS) {
        if (yHasKey(field) && typeof y[field] !== "number") return invalid(field, "Expected a number");
      }
      if (yHasKey("replaceReportableTransactions") && typeof y.replaceReportableTransactions !== "boolean") {
        return invalid("replaceReportableTransactions", "Expected true or false");
      }
      if (yHasKey("reportableTransactions") && !Array.isArray(y.reportableTransactions)) {
        return invalid("reportableTransactions", "Expected a list");
      }
      const yv = yearDataSchema.safeParse({
        taxYear: y?.taxYear,
        totalAssetsYearEnd: y?.totalAssetsYearEnd ?? 0,
        contributions: y?.contributions ?? 0,
        distributions: y?.distributions ?? 0,
        noReportableTransactions: y?.noReportableTransactions,
        nonCashTransfers: cleanYearRowText(y?.nonCashTransfers),
        rcsNoIrsNoticeConfirmed: y?.rcsNoIrsNoticeConfirmed,
      });
      if (!yv.success) {
        return NextResponse.json(
          {
            error: "Invalid year data",
            issues: yv.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
          },
          { status: 400 },
        );
      }
      const year = yv.data.taxYear;
      for (const field of ["rcsWhyMissed", "rcsWhyMissedRaw", "rcsWhenLearned", "otherTransactionsNote"] as const) {
        if (!yHasKey(field)) continue;
        const value = y[field];
        if (value != null && typeof value !== "string") return invalid(field, "Expected text");
        const text = truncateText(`yearData.${year}.${field}`, value == null ? null : stripNul(value));
        y[field] = text;
        if (text !== null && field !== "rcsWhyMissedRaw" &&
            !(field === "otherTransactionsNote" && y.noReportableTransactions === true) &&
            !isPdfEncodable(text)) warn(field, PDF_TEXT_MESSAGE);
      }
      if (seenYears.has(year)) return invalid("yearData", "Duplicate tax year rows");
      seenYears.add(year);
      const noneReported = yv.data.noReportableTransactions === true;
      const transactionDraft = transactionDraftSchema.nullable().optional().safeParse(y.transactionDraft);
      if (!transactionDraft.success) return invalid("transactionDraft", "Invalid transaction draft");
      if (transactionDraft.data !== undefined) {
        const field = `yearData.${year}.transactionDraft`;
        const draft = transactionDraft.data;
        const truncateDraftText = (text: string, cap?: number) =>
          truncateText(field, text, cap) ?? "";
        textLengthChanges.set(field, false);
        if (draft?.bulkPaste !== undefined) {
          const bulkPaste = replaceAmountNul(draft.bulkPaste);
          if (bulkPaste.length > BULK_PASTE_MAX) draft.bulkPasteTruncated = true;
          draft.bulkPaste = truncateDraftText(bulkPaste, BULK_PASTE_MAX);
        }
        if (draft?.bulkPasteTruncated) textLengthChanges.set(field, true);
        const entry = draft?.manualEntry;
        if (entry) {
          const amountUsd = replaceAmountNul(entry.amountUsd);
          if (amountUsd.length > MAX_AMOUNT_INPUT_LENGTH) entry.amountInputTruncated = true;
          entry.date = truncateDraftText(stripNul(entry.date));
          entry.description = truncateDraftText(stripNul(entry.description));
          entry.amountUsd = truncateDraftText(amountUsd, MAX_AMOUNT_INPUT_LENGTH);
          if (entry.amountInputTruncated) textLengthChanges.set(field, true);
        }
        const previousEntry = savedIntake.transactionDrafts?.[year]?.manualEntry;
        // A resumed draft may send the same shortened text with other edits.
        if (savedIntake.truncatedTextFields?.includes(field) && entry && previousEntry &&
            (["date", "description"] as const).some((key) =>
              entry[key].length >= RCS_TEXT_MAX - 1 && entry[key] === previousEntry[key])) {
          textLengthChanges.set(field, true);
        }
        transactionDrafts[year] = draft;
        for (const message of transactionDraftWarnings(draft ?? {})) {
          warn(field, message);
        }
      }
      // Part V rows are drafts. Normalise them before deriving any annual totals.
      const savedYear = filing.yearData?.find((row) => row.taxYear === year);
      const transactions = customerPartVRowDraftsSchema.optional().parse(cleanYearRowText(y.reportableTransactions));
      const cleanTransactions = transactions?.length
        ? matchCustomerYearRows(transactions, y.reportableTransactions, savedYear?.reportableTransactions, year, "reportableTransactions")
          .map(({ row, previous }) => savePartVRow(row, previous))
        : undefined;
      if (cleanTransactions?.some(hasInvalidLoanAmount)) {
        warn(`yearData.${year}.reportableTransactions`, "Check the loan amount in USD.");
      }
      const replaceReportableTransactions = y.replaceReportableTransactions === true;
      const amountInputs = annualAmountInputsSchema.optional().safeParse(y.annualAmountInputs);
      if (!amountInputs.success) return invalid("annualAmountInputs", "Invalid annual amount text");
      const truncatedAmountFields = z.array(z.enum(ANNUAL_AMOUNT_FIELDS)).max(ANNUAL_AMOUNT_FIELDS.length)
        .optional().safeParse(y.truncatedAmountFields);
      if (!truncatedAmountFields.success) return invalid("truncatedAmountFields", "Invalid shortened annual amount fields");
      const amounts: Partial<Record<AnnualAmountField, number>> = {};
      for (const field of ANNUAL_AMOUNT_FIELDS) {
        const input = amountInputs.data?.[field];
        const clear = noneReported && field !== "totalAssetsYearEnd";
        const hasAmount = yHasKey(field);
        const category = field === "contributions" ? "contribution" : "distribution";
        const rows = field === "totalAssetsYearEnd" || clear
          ? undefined : cleanTransactions?.filter((row) => row.category === category);
        const rowCents = rows?.reduce((sum, row) => sum + Math.abs(row.amountCents ?? 0), 0) ?? 0;
        const deriveFromRows = !hasAmount && !!rows?.length;
        if (!clear && !hasAmount && !deriveFromRows && input === undefined) continue;
        const warningField = `yearData.${year}.${field}`;
        const value = clear ? 0 : deriveFromRows ? rowCents / 100 : yv.data[field];
        const outOfRange = Math.abs(value) > MAX_ANNUAL_AMOUNT;
        const rowTotalOutOfRange = rowCents > MAX_USD_CENTS;
        const rollup = field !== "totalAssetsYearEnd" && (clear || yHasKey("reportableTransactions"));
        if (input !== undefined) {
          const raw = truncateText(warningField, replaceAmountNul(input), RCS_TEXT_MAX, !rowTotalOutOfRange)!;
          if (truncatedAmountFields.data?.includes(field)) {
            textLengthChanges.set(warningField, true);
            if (!rowTotalOutOfRange) warn(warningField, INTAKE_AMOUNT_TRUNCATED_MESSAGE);
          }
          if (savedIntake.truncatedTextFields?.includes(warningField) && raw === savedIntake.annualAmounts?.[year]?.[field] && raw === input) {
            textLengthChanges.set(warningField, true);
          }
          const truncated = textLengthChanges.get(warningField) === true;
          const cents = truncated ? null : raw.trim() ? parseUsdCents(raw) : 0;
          const fallback = rollup && !outOfRange ? value : 0;
          amounts[field] = clear ? 0 : cents !== null && !deriveFromRows ? cents / 100 : fallback;
          (annualAmountDrafts[year] ??= {})[field] = cents === null ? raw : null;
          if (rowTotalOutOfRange) warn(warningField, ANNUAL_AMOUNT_RANGE_MESSAGE);
          else if (cents === null && !truncated) warn(warningField, parseDecimalAmount(raw) === null
            ? INTAKE_AMOUNT_FORMAT_MESSAGE : ANNUAL_AMOUNT_RANGE_MESSAGE);
          else if (cents !== null && cents < 0) warn(warningField, "Confirm the negative amount with our team.");
          continue;
        }
        amounts[field] = outOfRange ? 0 : value;
        // A rollup can replace the filing total without editing the amount draft.
        if (!rollup) {
          textLengthChanges.set(warningField, false);
          (annualAmountDrafts[year] ??= {})[field] = outOfRange ? String(value) : null;
        }
        if (outOfRange || rowTotalOutOfRange) warn(warningField, ANNUAL_AMOUNT_RANGE_MESSAGE);
        else if (value < 0) warn(warningField, "Confirm the negative amount with our team.");
      }
      const matchedTransfers = matchCustomerYearRows(
        yv.data.nonCashTransfers ?? [], y.nonCashTransfers, savedYear?.nonCashTransfers, year, "nonCashTransfers",
      );
      const nonCashTransfers: z.infer<typeof nonCashTransferDraftsSchema> = matchedTransfers.map(({ row, previous: stored }) => {
        const { fairMarketValueInput: amount, ...fields } = row;
        const shortened = NON_CASH_TRANSFER_TEXT_FIELDS.filter((field) => {
          const value = row[field];
          if (typeof value !== "string" || stored?.[field] === value) return false;
          const clipped = clipNonCashTransferText(value);
          fields[field] = clipped.text;
          return clipped.truncated === true;
        });
        const clippedAmount = typeof amount === "string" && stored?.fairMarketValueInput !== amount
          ? clipRowAmountInput(amount) : undefined;
        const fairMarketValueInput = clippedAmount?.text ?? amount;
        const fairMarketValueTruncated = clippedAmount?.truncated ||
          (stored?.fairMarketValueTruncated === true && unchangedYearField(stored, "fairMarketValueInput", amount)) || undefined;
        const transfer = {
          ...fields,
          ...yearTextTruncation(row, stored, NON_CASH_TRANSFER_TEXT_FIELDS, shortened),
          fairMarketValueTruncated,
        };
        if (fairMarketValueTruncated || fairMarketValueInput?.trim()) {
          return { ...transfer, fairMarketValueInput, fairMarketValueCents: null };
        }
        const cents = transfer.fairMarketValueCents;
        if (cents == null || (Number.isSafeInteger(cents) && Math.abs(cents) <= MAX_USD_CENTS)) return transfer;
        return { ...transfer, fairMarketValueCents: null, fairMarketValueInput: String(cents / 100) };
      });
      if (nonCashTransfers.some((transfer) => transfer.textTruncated)) {
        warn(`yearData.${year}.nonCashTransfers`, NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE);
      }
      if (nonCashTransfers.some((transfer) => transfer.fairMarketValueTruncated || transfer.fairMarketValueInput?.trim() ||
          !nonCashTransferSchema.safeParse(transfer).success)) {
        warn(`yearData.${year}.nonCashTransfers`, "Complete the non-cash transfer details when you can.");
      }
      let cleanOwnerPaidCosts: z.infer<ReturnType<typeof makeOwnerPaidCostsSchema>> | undefined;
      if (yHasKey("ownerPaidCosts")) {
        const cv = makeOwnerPaidCostsSchema(yv.data.taxYear).safeParse(cleanYearRowText(y.ownerPaidCosts ?? []));
        if (!cv.success) {
          return NextResponse.json(
            {
              error: "Invalid owner-paid costs",
              issues: cv.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
            },
            { status: 400 },
          );
        }
        cleanOwnerPaidCosts = cv.data;
      }
      let cleanZeroConfirmations: z.infer<typeof zeroConfirmationsSchema> | undefined;
      if (yHasKey("zeroConfirmations")) {
        // The wizard echoes staff's loanSafeHaven back: ignore it, keep the stored one.
        if (y.zeroConfirmations && typeof y.zeroConfirmations === "object") delete y.zeroConfirmations.loanSafeHaven;
        const zv = zeroConfirmationsSchema.safeParse(y.zeroConfirmations ?? {});
        if (!zv.success) {
          return NextResponse.json(
            {
              error: "Invalid zero confirmations",
              issues: zv.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
            },
            { status: 400 },
          );
        }
        cleanZeroConfirmations = keepLoanSafeHaven(zv.data, savedYear?.zeroConfirmations);
      }
      resolvedYearData.push({
        taxYear: yv.data.taxYear,
        amounts,
        otherTransactionsNote: y?.otherTransactionsNote,
        noReportableTransactions: yHasKey("noReportableTransactions") ? noneReported : undefined,
        cleanTransactions,
        replaceReportableTransactions,
        cleanOwnerPaidCosts,
        cleanZeroConfirmations,
        nonCashTransfers,
        rcsWhyMissed: y.rcsWhyMissed?.trim() ?? null,
        // P0-3: preserve the step-5 textarea line breaks.
        rcsWhyMissedRaw: yHasKey("rcsWhyMissedRaw") ? y.rcsWhyMissedRaw || null : undefined,
        rcsWhenLearned: y.rcsWhenLearned?.trim() ?? null,
        rcsNoIrsNoticeConfirmed: yv.data.rcsNoIrsNoticeConfirmed ?? null,
        hasNonCashTransfers: yHasKey("nonCashTransfers"),
        hasRcsWhyMissed: yHasKey("rcsWhyMissed"),
        hasRcsWhenLearned: yHasKey("rcsWhenLearned"),
        hasRcsNoIrsNoticeConfirmed: yHasKey("rcsNoIrsNoticeConfirmed"),
      });
    }
  }

  const email = checkoutEmailSchema.safeParse(body.email);
  if (hasKey("email") && !email.success) warn("email", "Enter a valid email address");
  if (hasKey("reviewEmail")) {
    draftChanges.reviewEmail = body.reviewEmail as string | null;
    if (!checkoutEmailSchema.safeParse(body.reviewEmail).success) {
      warn("reviewEmail", "Enter a valid email address on the payment page for your receipt.");
    }
  }
  const [currentUser, partner] = await Promise.all([getCurrentUser(), getCurrentPartner()]);
  const sessionId = getSessionId();
  const invite = parseInviteCookie(cookies().get(INVITE_COOKIE)?.value);
  const scope: Prisma.FilingWhereInput[] = [];
  if (currentUser) scope.push({ userId: currentUser.id });
  if (sessionId) scope.push({ sessionId });
  if (partner) scope.push({ partnerId: partner.id });
  if (invite?.filingId === filing.id && invite.scope === "edit") scope.push({ inviteExpiresAt: invite.expiresAt });

  const updated = await prisma.$transaction(async (tx) => {
    // A pre-order can be paid while this save is in flight; its tier and owner must not change under it.
    const where = { id: filing.id, status: "DRAFT" as const, prepaidPaymentRef: filing.prepaidPaymentRef ?? null, chargingAt: null, testStatus: filing.testStatus ?? null, OR: scope };
    // Lock before reading the current owner identity. A concurrent edit may
    // have changed the owner since the initial authorization read.
    const checkInheritedSsn = filing.prepaidSourceFilingId && INHERITED_SSN_OWNER_FIELDS.some((field) => hasKey(field));
    const { count } = await tx.filing.updateMany({
      where, data: { ...(checkInheritedSsn ? {} : data), updatedAt: new Date() },
    });
    if (!count) return null;
    if (checkInheritedSsn) {
      const ssn = await clearInheritedSsnOnOwnerChange(tx, filing.id, data, "customer");
      await tx.filing.updateMany({
        where: { ...where, ...(ssn === "cleared" ? NO_PACKAGE_ARTIFACTS : {}) },
        data,
      });
    }

    // The guarded update holds the row lock through the rest of the save.
    // Merge only the intake keys this request touched with the latest values.
    const updates: Prisma.FilingUncheckedUpdateInput = {};
    if (Object.keys(draftChanges).length > 0 || Object.keys(annualAmountDrafts).length > 0 ||
        Object.keys(transactionDrafts).length > 0 || textLengthChanges.size > 0) {
      const current = await tx.filing.findUnique({ where: { id: filing.id } });
      const previous = current?.validationIssuesJson;
      const savedDraft = draftIntakeFrom(previous);
      const annualAmounts = { ...savedDraft.annualAmounts };
      for (const [year, fields] of Object.entries(annualAmountDrafts)) {
        const amounts = { ...annualAmounts[year], ...fields };
        const drafts = Object.fromEntries(Object.entries(amounts).filter(([, value]) => value !== null));
        if (Object.keys(drafts).length > 0) annualAmounts[year] = drafts;
        else delete annualAmounts[year];
      }
      const savedTransactionDrafts = { ...savedDraft.transactionDrafts };
      for (const [year, transactionDraft] of Object.entries(transactionDrafts)) {
        if (transactionDraft && Object.keys(transactionDraft).length) savedTransactionDrafts[year] = transactionDraft;
        else delete savedTransactionDrafts[year];
      }
      const truncatedTextFields = new Set(savedDraft.truncatedTextFields);
      for (const [field, truncated] of Array.from(textLengthChanges)) {
        if (truncated) truncatedTextFields.add(field);
        else truncatedTextFields.delete(field);
      }
      const intake = {
        ...savedDraft,
        ...draftChanges,
        annualAmounts: Object.keys(annualAmounts).length > 0 ? annualAmounts : null,
        transactionDrafts: Object.keys(savedTransactionDrafts).length > 0 ? savedTransactionDrafts : null,
        truncatedTextFields: truncatedTextFields.size > 0 ? Array.from(truncatedTextFields) : null,
      };
      const retained = Object.fromEntries(Object.entries(intake).filter(([, value]) => value !== null));
      if (previous && typeof previous === "object" && !Array.isArray(previous)) {
        updates.validationIssuesJson = { ...previous, [DRAFT_INTAKE_KEY]: retained };
      } else {
        updates.validationIssuesJson = {
          ...(previous != null ? { legacyValidationIssues: previous } : {}),
          [DRAFT_INTAKE_KEY]: retained,
        };
      }
    }
    if (email.success && !(filing.prepaidPaymentRef || filing.prepaidSourceFilingId)) {
      const normalized = email.data.toLowerCase();
      const user = await tx.user.upsert({
        where: { email: normalized },
        update: {},
        create: { email: normalized },
      });
      updates.userId = user.id;
    }
    if (Object.keys(updates).length > 0) {
      await tx.filing.updateMany({ where, data: updates });
    }

    // If yearData payload included, upsert each year.
    if (Array.isArray(body.yearData)) {
      for (const y of resolvedYearData) {
        await tx.filingYearData.upsert({
          where: { filingId_taxYear: { filingId: filing.id, taxYear: y.taxYear } },
          update: {
            ...y.amounts,
            otherTransactionsNote: y.noReportableTransactions
              ? ""
              : typeof y.otherTransactionsNote === "string" ? y.otherTransactionsNote : undefined,
            noReportableTransactions: y.noReportableTransactions,
            // An empty list clears saved detail only with an explicit replace
            // or no-transactions answer. Other steps leave it untouched.
            reportableTransactions: y.noReportableTransactions
              ? []
              : y.replaceReportableTransactions
                ? y.cleanTransactions ?? []
                : y.cleanTransactions ?? undefined,
            ...(y.cleanOwnerPaidCosts !== undefined ? { ownerPaidCosts: y.noReportableTransactions ? [] : y.cleanOwnerPaidCosts } : {}),
            ...(y.cleanZeroConfirmations !== undefined ? { zeroConfirmations: y.cleanZeroConfirmations } : {}),
            ...(y.hasNonCashTransfers ? { nonCashTransfers: y.nonCashTransfers } : {}),
            ...(y.hasRcsWhyMissed ? { rcsWhyMissed: y.rcsWhyMissed } : {}),
            ...(y.rcsWhyMissedRaw !== undefined ? { rcsWhyMissedRaw: y.rcsWhyMissedRaw } : {}),
            ...(y.hasRcsWhenLearned ? { rcsWhenLearned: y.rcsWhenLearned } : {}),
            ...(y.hasRcsNoIrsNoticeConfirmed
              ? { rcsNoIrsNoticeConfirmed: y.rcsNoIrsNoticeConfirmed }
              : {}),
          },
          create: {
            filingId: filing.id,
            taxYear: y.taxYear,
            ...y.amounts,
            otherTransactionsNote: y.noReportableTransactions
              ? ""
              : typeof y.otherTransactionsNote === "string" ? y.otherTransactionsNote : null,
            noReportableTransactions: y.noReportableTransactions,
            reportableTransactions: y.noReportableTransactions ? [] : y.cleanTransactions ?? [],
            ownerPaidCosts: y.noReportableTransactions ? [] : y.cleanOwnerPaidCosts ?? [],
            zeroConfirmations: y.cleanZeroConfirmations ?? {},
            nonCashTransfers: y.nonCashTransfers,
            rcsWhyMissed: y.rcsWhyMissed,
            rcsWhyMissedRaw: y.rcsWhyMissedRaw ?? null,
            rcsWhenLearned: y.rcsWhenLearned,
            rcsNoIrsNoticeConfirmed: y.rcsNoIrsNoticeConfirmed,
          },
        });
      }
    }

    const filingWhere = { id: filing.id };
    if (!resolvedYearData.length) return tx.filing.findUnique({ where: filingWhere });
    const saved = await tx.filing.findUnique({ where: filingWhere, include: { yearData: true } });
    // The wizard uses this response to hydrate later steps.
    return saved && { ...saved, yearData: saved.yearData?.map((year) => ({ ...year, ...hydrateYearRowIds(year) })) };
  });

  // A request can wait for its body while the owner takes over and types.
  // Re-check the same scoped grant before echoing potentially private data.
  const stillOwned = await getOwnedFiling(filing.id, "edit");
  if (stillOwned && !updated && (stillOwned.prepaidPaymentRef ?? null) !== (filing.prepaidPaymentRef ?? null)) {
    return NextResponse.json({ error: "This return changed — please reload." }, { status: 409 });
  }
  if (stillOwned && !updated && stillOwned.chargingAt) {
    return NextResponse.json({ error: "This filing is being paid. Try again in a few minutes." }, { status: 409 });
  }
  if (!stillOwned || (!updated && stillOwned.status === "DRAFT")) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!updated) return NextResponse.json({ error: "Filing is locked" }, { status: 409 });
  return NextResponse.json({ ...withoutSessionId(updated), warnings });
}

// Allow deleting a DRAFT filing only. Paid filings have downstream artifacts
// (Stripe charges, generated PDFs, fax jobs) that shouldn't disappear silently.
// Message rows are protected from DELETE by a Postgres trigger
// (see migration 20260521041330_protect_messages_from_delete). The cascade
// from Filing → Message would otherwise be blocked, so we opt in for this
// transaction only via a session-local config flag.
export async function DELETE(_: Request, { params }: { params: { id: string } }) {
  const filing = await getOwnedFiling(params.id);
  if (!filing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (filing.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only draft filings can be deleted." },
      { status: 400 },
    );
  }

  if (filing.prepaidPaymentRef) {
    return NextResponse.json({ error: "This return is already paid for. Contact us if it needs to change." }, { status: 409 });
  }

  // Read the key-bearing fields/relations BEFORE the delete so we know what to
  // purge from object storage afterward. BankStatement doesn't relate to
  // Filing directly (it hangs off FilingYearData), so it's fetched via
  // yearData and flattened below.
  const filingWithKeys = await prisma.filing.findUnique({
    where: { id: filing.id },
    select: {
      generatedPdfKey: true,
      signedPdfKey: true,
      faxedPdfKey: true,
      faxConfirmationKey: true,
      signaturePngKey: true,
      extensionProofKey: true,
      dissolutionCertKey: true,
      documents: { select: { fileKey: true } },
      messages: { select: { attachmentKey: true } },
      yearData: { select: { bankStatements: { select: { fileKey: true } } } },
    },
  });
  const storageKeys = filingWithKeys
    ? collectFilingStorageKeys({
        generatedPdfKey: filingWithKeys.generatedPdfKey,
        signedPdfKey: filingWithKeys.signedPdfKey,
        faxedPdfKey: filingWithKeys.faxedPdfKey,
        faxConfirmationKey: filingWithKeys.faxConfirmationKey,
        signaturePngKey: filingWithKeys.signaturePngKey,
        extensionProofKey: filingWithKeys.extensionProofKey,
        dissolutionCertKey: filingWithKeys.dissolutionCertKey,
        documents: filingWithKeys.documents,
        bankStatements: filingWithKeys.yearData.flatMap((y) => y.bankStatements),
        messages: filingWithKeys.messages,
      } satisfies FilingWithKeys)
    : [];

  // Fenced on DRAFT at write time: a payment claimed between the status read
  // above and this delete must never lose the paid row.
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL form5472.allow_message_delete = 'true'`);
    return tx.filing.deleteMany({ where: { id: filing.id, status: "DRAFT", prepaidPaymentRef: null, chargingAt: null } });
  });
  if (!deleted.count) {
    return NextResponse.json({ error: "This filing can no longer be deleted." }, { status: 409 });
  }

  // Storage purge runs AFTER the row is gone, so an R2/object-storage outage
  // can never block or fail the delete. Best effort: each key is removed
  // independently, and any failure is logged for manual cleanup rather than
  // surfaced to the caller.
  const results = await Promise.allSettled(storageKeys.map((key) => del(key)));
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      console.error("[filings] storage purge failed", { filingId: filing.id, key: storageKeys[i] });
    }
  });

  return NextResponse.json({ ok: true });
}
