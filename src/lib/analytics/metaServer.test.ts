import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = {
  email: "fixture@example.test",
  eventId: "purchase_filing1",
  amountCents: 14900,
  sourceUrl: "https://www.example.test/pricing",
};
const post = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "fixture");
  vi.stubEnv("META_CONVERSIONS_API_TOKEN", "mock-token");
  vi.stubEnv("META_TEST_EVENT_CODE", "TEST_FIXTURE");
  vi.stubGlobal("fetch", post.mockReset());
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("uses the browser event ID and USD value and requires one receipt", async () => {
  post.mockResolvedValue(Response.json({ events_received: 1 }));
  const { sendMetaPurchase } = await import("./metaServer");
  expect(await sendMetaPurchase(fixture)).toEqual({ sent: true });
  expect(post).toHaveBeenCalledOnce();
  const [url, options] = post.mock.calls[0];
  expect(String(url)).toMatch(/\/fixture\/events$/);
  expect(String(url)).not.toContain("mock-token");
  expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer mock-token");
  expect(options?.redirect).toBe("error");
  expect(options?.body).not.toContain(fixture.email);
  expect(JSON.parse(String(options?.body))).toEqual({
    test_event_code: "TEST_FIXTURE",
    data: [{
      event_name: "Purchase", event_id: "purchase_filing1", event_time: expect.any(Number),
      action_source: "website", event_source_url: fixture.sourceUrl,
      custom_data: { currency: "USD", value: 149 },
      user_data: { em: [expect.stringMatching(/^[a-f0-9]{64}$/)] },
    }],
  });
});

it.each(["{}", '{"events_received":0}', "not JSON"])("rejects unconfirmed 200: %s", async (body) => {
  post.mockResolvedValue(new Response(body));
  const { sendMetaPurchase } = await import("./metaServer");
  await expect(sendMetaPurchase(fixture)).rejects.toThrow("did not acknowledge");
});

it("does not copy provider error details to the outbox", async () => {
  post.mockResolvedValue(new Response("sensitive details", { status: 400 }));
  const { sendMetaPurchase } = await import("./metaServer");
  await expect(sendMetaPurchase(fixture)).rejects.toThrow(/^Meta Conversions API failed \(400\)$/);
});

it("skips missing configuration without contacting Meta", async () => {
  vi.stubEnv("META_CONVERSIONS_API_TOKEN", "");
  const { sendMetaPurchase } = await import("./metaServer");
  expect(await sendMetaPurchase(fixture)).toEqual({ sent: false });
  expect(post).not.toHaveBeenCalled();
});
