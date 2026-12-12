import { afterEach, describe, expect, it, vi } from "vitest";
import { TRUSTPILOT_AFS_ADDRESS_DEFAULT, trustpilotInvite } from "./trustpilotInvite";

describe("trustpilotInvite", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the default Trustpilot AFS address and builds a structured snippet", () => {
    vi.stubEnv("TRUSTPILOT_AFS_BCC", undefined);
    const invite = trustpilotInvite({ recipientEmail: "owner@example.test", recipientName: "Ana Silva", referenceId: "filing_1" });
    expect(invite?.to).toBe(TRUSTPILOT_AFS_ADDRESS_DEFAULT);
    expect(invite?.snippet).toContain('type="application/json+trustpilot"');
    const json = invite!.snippet.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
    expect(JSON.parse(json)).toEqual({ recipientEmail: "owner@example.test", recipientName: "Ana Silva", referenceId: "filing_1" });
  });

  it("never invites white-label partner clients", () => {
    vi.stubEnv("TRUSTPILOT_AFS_BCC", undefined);
    expect(trustpilotInvite({ recipientEmail: "c@example.test", brand: { name: "Demo Partner" } })).toBeNull();
  });

  it("can be switched off with an empty env var", () => {
    vi.stubEnv("TRUSTPILOT_AFS_BCC", "");
    expect(trustpilotInvite({ recipientEmail: "c@example.test" })).toBeNull();
  });

  it("cannot break out of the script tag", () => {
    vi.stubEnv("TRUSTPILOT_AFS_BCC", undefined);
    const invite = trustpilotInvite({ recipientEmail: "c@example.test", recipientName: "</script><b>x" });
    expect(invite!.snippet.match(/<\/script>/g)).toHaveLength(1);
  });
});

import { TRUSTPILOT_BCC_ERA_END } from "./trustpilotInvite";
describe("TRUSTPILOT_BCC_ERA_END", () => {
  it("is the split-invite deploy time, never in the future (a future cutoff blocks new invites)", () => {
    expect(TRUSTPILOT_BCC_ERA_END.toISOString()).toBe("2026-12-12T17:25:00.000Z");
    expect(TRUSTPILOT_BCC_ERA_END.getTime()).toBeLessThan(Date.now());
  });
});
