"use client";

import { useWizardText } from "@/components/wizard/useWizardText";

import { isPdfEncodable, PDF_TEXT_MESSAGE } from "@/lib/pdfText";
import { useStepSave, type RegisterStepSave } from "./useStepSave";
import { RCS_TEXT_MAX, rcsTooLongMessage } from "@/lib/schemas";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  WHY_MISSED_OPTIONS,
  composeWhyMissed,
  parseWhyMissed,
  validateWhySelection,
  type WhyMissedSelection,
} from "@/lib/reasonableCauseOptions";

export type ReasonableCauseYearInput = {
  taxYear: number;
  rcsWhyMissed: string;
  /** P0-3: the textarea exactly as typed (line breaks kept); staff may print it word for word. */
  rcsWhyMissedRaw?: string;
  /** No longer asked; an earlier saved answer is passed through unchanged. */
  rcsWhenLearned: string;
  rcsNoIrsNoticeConfirmed: boolean;
};

type FieldErrors = Record<string, string>;
type ReasonableCauseYearPatch = Pick<ReasonableCauseYearInput, "taxYear"> & Partial<ReasonableCauseYearInput>;

export function validateReasonableCauseYears(rows: ReasonableCauseYearInput[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const row of rows) {
    const prefix = String(row.taxYear);
    if (!row.rcsWhyMissed.trim()) {
      errors[`${prefix}.rcsWhyMissed`] = `Explain why the filing for ${row.taxYear} was missed.`;
    }
    for (const field of ["rcsWhyMissed", "rcsWhenLearned"] as const) {
      const length = row[field].trim().length;
      if (length > RCS_TEXT_MAX) errors[`${prefix}.${field}`] = rcsTooLongMessage(length);
      else if (!isPdfEncodable(row[field])) errors[`${prefix}.${field}`] = PDF_TEXT_MESSAGE;
    }
    if (row.rcsNoIrsNoticeConfirmed !== true) {
      errors[`${prefix}.rcsNoIrsNoticeConfirmed`] =
        `Confirm you have not received an IRS notice about this ${row.taxYear} return.`;
    }
  }
  return errors;
}

// P0-3 raw capture: the normalised sentence keeps feeding existing consumers,
// and the textarea value is kept untouched (line breaks and all) beside it.
export function applyWhySelection(row: ReasonableCauseYearInput, sel: WhyMissedSelection): ReasonableCauseYearInput {
  return { ...row, rcsWhyMissed: composeWhyMissed(sel), rcsWhyMissedRaw: sel.detail };
}

// Reopen from the raw text when we have it, so line breaks come back.
export function initialWhySelection(row: ReasonableCauseYearInput): WhyMissedSelection {
  const parsed = parseWhyMissed(row.rcsWhyMissed);
  return row.rcsWhyMissedRaw?.trim() ? { key: parsed.key || "other", detail: row.rcsWhyMissedRaw } : parsed;
}

const FIELD_CLASS =
  "block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm placeholder:text-slate-400 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";

export function ReasonableCauseStep({
  years,
  onSubmit,
  onSaveReady,
  onContinue,
  onBack,
  saving,
}: {
  years: ReasonableCauseYearInput[];
  onSubmit: (years: ReasonableCauseYearPatch[]) => Promise<void>;
  onSaveReady?: RegisterStepSave;
  onContinue?: () => Promise<void>;
  onBack: () => void;
  saving: boolean;
}) {
  const w = useWizardText();
  const [rows, setRows] = useState<ReasonableCauseYearInput[]>(years);
  const [selections, setSelections] = useState<Record<number, WhyMissedSelection>>(() =>
    Object.fromEntries(years.map((row) => [row.taxYear, initialWhySelection(row)])),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const sortedRows = useMemo(() => rows.slice().sort((a, b) => a.taxYear - b.taxYear), [rows]);

  function clearErrors(taxYear: number, keys: string[]) {
    setErrors((current) => {
      const next = { ...current };
      for (const key of keys) delete next[`${taxYear}.${key}`];
      return next;
    });
  }

  function setSelection(taxYear: number, next: WhyMissedSelection) {
    setSelections((current) => ({ ...current, [taxYear]: next }));
    setRows((current) =>
      current.map((row) =>
        row.taxYear === taxYear ? applyWhySelection(row, next) : row,
      ),
    );
    clearErrors(taxYear, ["rcsWhyMissed"]);
  }

  function updateWhy(taxYear: number, patch: Partial<WhyMissedSelection>) {
    setSelection(taxYear, { ...selections[taxYear], ...patch });
  }

  function copyFrom(fromYear: number, toYear: number) {
    setSelection(toYear, { ...selections[fromYear] });
  }

  function update(taxYear: number, patch: Partial<ReasonableCauseYearInput>) {
    setRows((current) =>
      current.map((row) => (row.taxYear === taxYear ? { ...row, ...patch } : row)),
    );
    clearErrors(taxYear, Object.keys(patch));
  }

  const save = useStepSave(() => rows, rows, async (values, previous) => {
    const changes = values.flatMap((row) => {
      const saved = previous.find((item) => item.taxYear === row.taxYear);
      const fields = Object.entries(row).filter(([field, value]) =>
        field !== "taxYear" && value !== saved?.[field as keyof ReasonableCauseYearInput],
      );
      return fields.length ? [{ taxYear: row.taxYear, ...Object.fromEntries(fields) }] : [];
    });
    await onSubmit(changes);
  }, onSaveReady);

  async function submit() {
    const selectionErrors = Object.assign(
      {},
      ...rows.map((row) => validateWhySelection(row.taxYear, selections[row.taxYear])),
    ) as FieldErrors;
    setErrors({ ...validateReasonableCauseYears(rows), ...selectionErrors });
    await (onContinue ?? save)();
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">{w("Reasonable cause statement")}</h2>
        <p className="text-sm text-slate-700 mt-1">{w("Pick a reason for each missed year, or choose “Other” to write your own.")}</p>
        <p className="text-sm text-slate-500 mt-2">{w("The statement asks the IRS for penalty relief; the IRS decides. The IRS Delinquent International Information Return Submission Procedures (DIIRSP) apply only if the IRS hasn't contacted you about these returns and you aren't under IRS civil examination or criminal investigation. We cover years without an IRS penalty notice, not notice responses, appeals or penalty negotiations. If an error in our own preparation causes a penalty, we write the follow-up response to the IRS at no charge, for you to sign and send.")}</p>
      </div>

      <div className="space-y-4">
        {sortedRows.map((row, index) => {
          const prefix = String(row.taxYear);
          const sel = selections[row.taxYear];
          const whyOption = WHY_MISSED_OPTIONS.find((o) => o.key === sel.key);
          const previousYear = index > 0 ? sortedRows[index - 1].taxYear : null;
          return (
            <section
              key={row.taxYear}
              className="rounded-md border border-slate-200 bg-white p-4"
              aria-labelledby={`rcs-heading-${row.taxYear}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`rcs-heading-${row.taxYear}`} className="text-sm font-semibold text-slate-900">
                  {w("Tax year ")}{row.taxYear}
                </h3>
                {previousYear !== null && (
                  <button
                    type="button"
                    onClick={() => copyFrom(previousYear, row.taxYear)}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    {w("Use the same answers as ")}{previousYear}
                  </button>
                )}
              </div>
              <div className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor={`rcs-why-${row.taxYear}`}
                    className="block text-sm font-medium text-slate-700"
                  >
                    {w("Why was the filing for ")}{row.taxYear} {w(" missed?")}</label>
                  <select
                    id={`rcs-why-${row.taxYear}`}
                    value={sel.key}
                    onChange={(e) =>
                      updateWhy(row.taxYear, { key: e.target.value as WhyMissedSelection["key"] })
                    }
                    className={`mt-1 ${FIELD_CLASS}`}
                  >
                    <option value="" disabled>
                      {w("Choose a reason…")}</option>
                    {WHY_MISSED_OPTIONS.map((o) => (
                      <option key={o.key} value={o.key}>
                        {w(o.label)}
                      </option>
                    ))}
                  </select>
                  {whyOption && (
                    <div className="mt-2">
                      <label
                        htmlFor={`rcs-why-detail-${row.taxYear}`}
                        className="block text-xs font-medium text-slate-600"
                      >
                        {whyOption.key === "other"
                          ? w("Write your own explanation.")
                          : whyOption.detailRequired
                            ? w("Briefly describe what happened")
                            : w("Add details (optional)")}
                      </label>
                      <textarea
                        id={`rcs-why-detail-${row.taxYear}`}
                        rows={whyOption.detailRequired ? 3 : 2}
                        value={sel.detail}
                        onChange={(e) => updateWhy(row.taxYear, { detail: e.target.value })}
                        placeholder={
                          whyOption.key === "other"
                            ? w("E.g. I moved countries that year and my mail was not forwarded.")
                            : whyOption.key === "hardship"
                              ? w("E.g. I was in hospital from March to June 2024.")
                              : w("Anything the IRS should know about your situation.")
                        }
                        className={`mt-1 ${FIELD_CLASS}`}
                      />
                      <p className="mt-1 text-xs text-slate-500">
                        {w("Our team reviews it and may use it word for word in your signed statement.")}</p>
                      {sel.detail.trim() && (
                        <p
                          className={`mt-1 text-xs ${
                            row.rcsWhyMissed.length > RCS_TEXT_MAX ? "text-red-600" : "text-slate-500"
                          }`}
                        >
                          {row.rcsWhyMissed.length.toLocaleString("en-US")} /{" "}
                          {RCS_TEXT_MAX.toLocaleString("en-US")} {w(" characters")}</p>
                      )}
                    </div>
                  )}
                  {!isPdfEncodable(years.find((year) => year.taxYear === row.taxYear)?.rcsWhenLearned ?? "") && (
                    <label className="block text-xs text-slate-700">
                      {w("When you learned about the filing requirement (saved answer)")}<textarea
                        value={row.rcsWhenLearned}
                        onChange={(e) => update(row.taxYear, { rcsWhenLearned: e.target.value })}
                        className={FIELD_CLASS}
                      />
                      <span className="text-red-600">{w(errors[`${prefix}.rcsWhenLearned`] ?? "")}</span>
                    </label>
                  )}
                  {errors[`${prefix}.rcsWhyMissed`] && (
                    <p className="mt-1 text-xs text-red-600">{w(errors[`${prefix}.rcsWhyMissed`])}</p>
                  )}
                </div>

                {whyOption && (!whyOption.detailRequired || sel.detail.trim()) && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                    <p className="font-medium">{w("That's all we need for ")}{row.taxYear}.</p>
                    <p className="mt-1 text-emerald-800">
                      {w("Our team reviews your answer and either writes your reasonable-cause statement from it or uses your own words as written. You check and sign the statement before anything is submitted.")}</p>
                  </div>
                )}

                <label className="flex items-start gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={row.rcsNoIrsNoticeConfirmed}
                    onChange={(e) =>
                      update(row.taxYear, { rcsNoIrsNoticeConfirmed: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                  />
                  <span>
                    {w("I confirm I have not received an IRS notice about this ")}{row.taxYear} {w(" return.")}</span>
                </label>
                {errors[`${prefix}.rcsNoIrsNoticeConfirmed`] && (
                  <p className="text-xs text-red-600">
                    {w(errors[`${prefix}.rcsNoIrsNoticeConfirmed`])}
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <div className="flex justify-between">
        <Button type="button" variant="outline" onClick={onBack}>
          {w("Back")}</Button>
        <Button onClick={() => void submit().catch(() => undefined)} disabled={saving}>
          {saving ? w("Saving...") : w("Continue")}
        </Button>
      </div>
    </div>
  );
}
