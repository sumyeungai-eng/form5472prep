"use client";

import { useMemo, useRef, useState } from "react";
import { FilingWizard, patchFiling, type FilingWizardHandle, type StepKey } from "@/components/wizard/FilingWizard";
import { Sidebar, type SidebarStepDef } from "./Sidebar";
import { computeStatuses, computeProgressPct, type StepStatus } from "./status";
import {
  PreflightStep,
  EMPTY_PREFLIGHT_ANSWERS,
  preflightStatus,
  type PreflightAnswers,
} from "./PreflightStep";
import { SaveForLater } from "./SaveForLater";
import type { SaveForLaterMode } from "@/lib/saveForLater";
import { requiresReasonableCause } from "@/lib/completeness";
import { isPreorderOrder } from "@/lib/preorder";
import { draftIntakeFrom } from "@/lib/schemas";
import { useWizardText } from "@/components/wizard/useWizardText";
import { wizardIntakeWarnings } from "@/components/wizard/intakeWarnings";

// Wraps the existing FilingWizard with a left sidebar matching the
// competitor's design. The wizard keeps ALL its current logic (validation,
// save endpoints, per-step components, DIIRSP branching) — we just hide its
// inline top stepper and feed it controlled step state from the parent.
//
// v3 extends the wizard's StepKey with a synthetic "preflight" key. When the
// user is on "preflight" we render the eligibility component; otherwise we
// hand stepKey through to FilingWizard which runs the real form.
type V3StepKey = "preflight" | StepKey;

const ALL_STEPS: SidebarStepDef[] = [
  {
    key: "preflight" as StepKey, // synthetic; sidebar treats it like any other key
    number: 1,
    title: "Pre-flight check",
    formSection: null,
    subtitle: "Quick eligibility check before you start.",
  },
  {
    key: "entity",
    number: 2,
    title: "Entity",
    formSection: "Form 5472 Part I",
    subtitle: "U.S. LLC name, EIN, address, and business activity.",
  },
  {
    key: "owner",
    number: 3,
    title: "Foreign owner",
    formSection: "Form 5472 Part II",
    subtitle: "Direct owner identity, address, and country information.",
  },
  {
    key: "years",
    number: 4,
    title: "Tax years",
    formSection: null,
    subtitle: "Pick the tax year(s) you're filing for.",
  },
  {
    key: "rcs",
    number: 5,
    title: "Reasonable cause",
    formSection: "Reasonable-cause statement",
    subtitle: "Late-filing reasonable cause statement.",
  },
  {
    key: "transactions",
    number: 6,
    title: "Transactions",
    formSection: "Form 5472 Parts IV-VI",
    subtitle: "Yearly totals and any Part V reportable items.",
  },
  {
    key: "review",
    number: 7,
    title: "Review & pay",
    formSection: null,
    subtitle: "Confirm details, pay, and we generate the forms.",
  },
];

type WizardFiling = React.ComponentProps<typeof FilingWizard>["filing"];

function hasStartedFiling(f: WizardFiling): boolean {
  const st = computeStatuses(f);
  return (["entity", "owner", "years", "transactions"] as StepKey[]).some((k) => st[k] !== "untouched");
}

export function initialPreflightAnswers(f: WizardFiling): PreflightAnswers {
  return draftIntakeFrom(f.validationIssuesJson).eligibilityAnswers ?? {
    ...EMPTY_PREFLIGHT_ANSWERS,
    isMultiMember: f.llcMemberCount === 1 ? false : f.llcMemberCount === 2 ? true : null,
  };
}

function resumeStep(f: WizardFiling): V3StepKey {
  const st = computeStatuses(f);
  if (!hasStartedFiling(f)) return "preflight";
  const needsReasonableCause = requiresReasonableCause({
    taxYears: f.taxYears,
    isFinalReturn: f.isFinalReturn,
    dissolvedAt: f.dissolvedAt,
    extensionFiled: f.extensionFiled,
    extensionTransmittedAt: f.extensionTransmittedAt,
  });
  const order: StepKey[] = needsReasonableCause
    ? ["entity", "owner", "years", "rcs", "transactions", "review"]
    : ["entity", "owner", "years", "transactions", "review"];
  return order.find((k) => st[k] !== "complete") ?? "review";
}

export function FilingWizardV3({
  filing: initial,
  plaidEnabled = false,
  saveForLater,
  defaultEmail,
  viewer = "retail",
  partnerName = null,
}: {
  filing: WizardFiling;
  plaidEnabled?: boolean;
  saveForLater: SaveForLaterMode;
  defaultEmail?: string | null;
  viewer?: "retail" | "partner" | "client";
  partnerName?: string | null;
}) {
  const w = useWizardText();
  // Fresh drafts land on the pre-flight check; returning users resume on the
  // first step they haven't completed (see resumeStep). Lazy initializer so it
  // runs once from the server-provided filing.
  const [stepKey, setStepKey] = useState<V3StepKey>(() => resumeStep(initial));
  const [filing, setFiling] = useState(initial);
  const [preflightAnswers, setPreflightAnswers] = useState<PreflightAnswers>(() =>
    initialPreflightAnswers(initial),
  );
  const wizardRef = useRef<FilingWizardHandle>(null);
  const latestAnswers = useRef(preflightAnswers);
  const persistedAnswers = useRef(preflightAnswers);
  const [preflightSaveError, setPreflightSaveError] = useState(false);
  const preflightSaving = useRef<Promise<boolean> | null>(null);

  async function savePreflight() {
    if (preflightSaving.current) return preflightSaving.current;
    if (persistedAnswers.current === latestAnswers.current) return true;
    setPreflightSaveError(false);
    const save = async () => {
      try {
        let submitted: PreflightAnswers;
        let saved: WizardFiling;
        do {
          submitted = latestAnswers.current;
          const updated = await patchFiling(initial.id, { eligibilityAnswers: submitted });
          saved = { ...filing, ...updated, yearData: filing.yearData };
        } while (submitted !== latestAnswers.current);
        setFiling(saved);
        persistedAnswers.current = latestAnswers.current = initialPreflightAnswers(saved);
        setPreflightAnswers(latestAnswers.current);
        return true;
      } catch {
        setPreflightSaveError(true);
        return false;
      } finally {
        preflightSaving.current = null;
      }
    };
    preflightSaving.current = save();
    return preflightSaving.current;
  }

  const prepaid = !!filing.prepaidPaymentRef;
  const preorder = !prepaid && isPreorderOrder(filing);

  // RCS step only shown when the live filing facts require it. Mirror FilingWizard's logic.
  const visibleSteps = useMemo<SidebarStepDef[]>(() => {
    const needsReasonableCause = requiresReasonableCause({
      taxYears: filing.taxYears,
      isFinalReturn: filing.isFinalReturn,
      dissolvedAt: filing.dissolvedAt,
      extensionFiled: filing.extensionFiled,
      extensionTransmittedAt: filing.extensionTransmittedAt,
    });
    return ALL_STEPS
      .filter((s) => s.key !== "rcs" || needsReasonableCause)
      // A partner's client never pays: no "pay" wording in the step list.
      .map((s) =>
        viewer === "client" && s.key === "review"
          ? { ...s, title: "Review", subtitle: "Confirm details and send to your provider." }
          : prepaid && s.key === "review"
            ? { ...s, title: "Review & submit", subtitle: "You have already paid. Confirm details and submit." }
          : preorder && s.key === "review"
            ? { ...s, subtitle: "Confirm details. We prepare the forms after you submit your final figures." }
            : s,
      )
      // Re-number sequentially so badges always read "Step 1..N".
      .map((s, i) => ({ ...s, number: i + 1 }));
  }, [
    filing.dissolvedAt,
    filing.extensionFiled,
    filing.extensionTransmittedAt,
    filing.isFinalReturn,
    filing.taxYears,
    preorder,
    prepaid,
    viewer,
  ]);

  // Status calc: pre-flight uses its own derivation; other steps reuse the
  // wizard-data-based status helper.
  const dataStatuses = useMemo(() => {
    const next = computeStatuses(filing);
    for (const { step } of wizardIntakeWarnings(filing, viewer === "retail" && !filing.partnerId)) {
      if (next[step] === "complete" || step === "review") next[step] = "check";
    }
    if (next.review === "complete" && Object.values(next).includes("check")) next.review = "check";
    return next;
  }, [filing, viewer]);
  const legacyEligibilityComplete = hasStartedFiling(initial) &&
    draftIntakeFrom(filing.validationIssuesJson).eligibilityAnswers === undefined;
  const eligibilityStatus = legacyEligibilityComplete ? "complete" : preflightStatus(preflightAnswers);
  const statuses = useMemo<Record<StepKey, StepStatus>>(
    () => ({ ...dataStatuses, [("preflight" as StepKey)]: eligibilityStatus }),
    [dataStatuses, eligibilityStatus],
  );
  const progressPct = useMemo(
    () => computeProgressPct(statuses, visibleSteps.map((s) => s.key)),
    [statuses, visibleSteps],
  );

  async function saveCurrentStep() {
    return stepKey === "preflight"
      ? savePreflight()
      : (await wizardRef.current?.saveCurrentStep()) ?? false;
  }

  async function jumpTo(k: V3StepKey) {
    if (k === stepKey) return;
    if (!(await saveCurrentStep())) return;
    setStepKey(k);
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-accent-50/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex gap-6 items-start">
          <Sidebar
            steps={visibleSteps}
            current={stepKey as StepKey}
            statuses={statuses}
            progressPct={progressPct}
            onJump={jumpTo}
            preorder={preorder}
            prepaid={prepaid}
          />
          <div className="flex-1 min-w-0">
            <div className="mb-4">
              <SaveForLater
                filingId={initial.id}
                mode={saveForLater}
                partnerName={partnerName}
                defaultEmail={defaultEmail}
                onBeforeLeave={saveCurrentStep}
              />
            </div>
            {stepKey === "preflight" ? (
              <>
                {preflightSaveError && <p role="alert">{w("We could not save your eligibility answers. Try again.")}</p>}
                <PreflightStep
                  answers={preflightAnswers}
                  onAnswers={(answers) => {
                    latestAnswers.current = answers;
                    setPreflightAnswers(answers);
                    void savePreflight();
                  }}
                  onContinue={() => void jumpTo("entity")}
                  hidePrices={viewer === "client"}
                />
              </>
            ) : (
              <FilingWizard
                ref={wizardRef}
                filing={filing}
                plaidEnabled={plaidEnabled}
                step={stepKey as StepKey}
                onStepChange={(next) => setStepKey(next)}
                hideTopStepper
                bareLayout
                onFilingChange={setFiling}
                viewer={viewer}
                partnerName={partnerName}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
