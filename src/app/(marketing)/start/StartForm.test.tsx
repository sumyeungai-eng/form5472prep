import type { FormEvent, ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StartForm } from "./StartForm";

const { push, searchParams } = vi.hoisted(() => ({
  push: vi.fn(),
  searchParams: vi.fn<() => URLSearchParams>(),
}));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: unknown) => [initial, vi.fn()],
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: searchParams,
}));
vi.mock("@/components/wizard/useWizardText", () => ({
  useWizardText: () => (text: string) => text,
}));
vi.mock("@/lib/analytics/meta", () => ({
  fireMetaLead: vi.fn(),
  hasMetaMarketingConsent: () => false,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("signed-in start", () => {
  it.each([
    ["tier=%20EXPRESS%20&src=Late-Form_5472!", "express", "late-form5472"],
    ["tier=unsupported&src=%21", null, null],
    ["", null, null],
  ])("starts a filing with query %s", async (query, tier, funnelSource) => {
    searchParams.mockReturnValue(new URLSearchParams(query));
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: "draft-1" }));
    vi.stubGlobal("fetch", fetch);

    const form: ReactElement<{ onSubmit: (event: FormEvent) => Promise<void> }> =
      StartForm({ signedIn: true });
    expect(form.type).toBe("form");
    await form.props.onSubmit({ preventDefault: vi.fn() } as unknown as FormEvent);

    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/filings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ funnelSource, tier, marketingConsent: false }),
    });
    expect(push).toHaveBeenCalledExactlyOnceWith("/filings/draft-1/edit");
  });
});
