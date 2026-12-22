import { describe, expect, it } from "vitest";
import type { Rewrite } from "next/dist/lib/load-custom-routes";
import nextConfig from "../../next.config.mjs";

// RSC payloads must never be indexed (Google picked other Next.js sites as the
// canonical of 11 pages, 2026-10-26). The rule must match only `RSC: 1`
// requests so normal HTML pages stay indexable.
describe("next.config headers: X-Robots-Tag on RSC payloads", () => {
  it("adds noindex only when the RSC: 1 request header is present", async () => {
    const rules = await nextConfig.headers!();
    const noindex = rules.filter((r) => r.headers.some((h) => h.key === "X-Robots-Tag"));
    const rsc = noindex.filter((r) => r.has?.[0].type !== "host"); // the others: partner portals, below
    expect(rsc).toHaveLength(1);
    expect(rsc[0].source).toBe("/:path*");
    expect(rsc[0].has).toEqual([{ type: "header", key: "rsc", value: "1" }]);
    expect(rsc[0].headers).toEqual([{ key: "X-Robots-Tag", value: "noindex" }]);
  });

  it("every other noindex rule and every portal rewrite needs a partner host, never ours", async () => {
    const rules = [...(await nextConfig.headers!()), ...((await nextConfig.rewrites!()) as { beforeFiles: Rewrite[] }).beforeFiles]
      .filter((r) => r.has?.[0].type === "host");
    expect(rules).toHaveLength(4);
    for (const r of rules) {
      const host = new RegExp(`^${r.has![0].value}$`);
      expect(host.test("sign.firm.com")).toBe(true);
      for (const ours of ["www.form5472prep.com", "form5472prep.com", "form5472prep-git-main-x.vercel.app"]) {
        expect(host.test(ours)).toBe(false);
      }
    }
  });
});
