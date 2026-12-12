import { describe, expect, it } from "vitest";
import { initialPreflightAnswers } from "./FilingWizardV3";
import { preflightBlocked, preflightStatus } from "./PreflightStep";

type F = Parameters<typeof initialPreflightAnswers>[0];

// Synthetic drafts. Anything not listed is "not filled in yet".
function draft(overrides: Record<string, unknown>): F {
  return new Proxy({ taxYears: [], yearData: [], isFinalReturn: false, ...overrides } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : null),
  }) as unknown as F;
}

describe("pre-flight status after Save and exit", () => {
  it("restores the recorded answers including an explicit don't know", () => {
    const saved = { isForeignOwnedSmllc: false, isMultiMember: "not_sure", hasEin: null };
    const answers = initialPreflightAnswers(draft({
      llcName: "Synthetic Test LLC",
      validationIssuesJson: { customerDraft: { eligibilityAnswers: saved } },
    }));
    expect(answers).toEqual(saved);
    expect(preflightStatus(answers)).toBe("missing");
  });

  it("leaves unrecorded answers open on older drafts with existing entity data", () => {
    expect(preflightStatus(initialPreflightAnswers(draft({ llcName: "Synthetic Test LLC" })))).toBe("untouched");
  });

  it("starts blank on a brand-new draft", () => {
    expect(preflightStatus(initialPreflightAnswers(draft({})))).toBe("untouched");
    expect(initialPreflightAnswers(draft({ llcMemberCount: 1 }))).toEqual({
      isForeignOwnedSmllc: null,
      isMultiMember: false,
      hasEin: null,
    });
  });

  it("still flags a saved multi-member LLC", () => {
    const answers = initialPreflightAnswers(draft({ llcMemberCount: 2, llcName: "Synthetic Test LLC" }));
    expect(preflightBlocked(answers).code).toBe("multi-member");
  });
});
