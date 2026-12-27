import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));

import { apiFiling } from "./api";
import { apiExtension } from "./extensions";

const spec = JSON.parse(readFileSync("public/partner-openapi.json", "utf8"));
const ROOT = "src/app/api/partner/v1";

// Every route file, as a pattern for the addresses it answers.
const routes = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("route.ts")).map((file) => ({
  file,
  pattern: new RegExp(`^/${file.replace(/\/route\.ts$/, "").replaceAll(".", "\\.").replaceAll("[id]", "\\{id\\}").replace(/\[\w+\]/g, "[\\w-]+")}$`),
  methods: (readFileSync(`${ROOT}/${file}`, "utf8").match(/(?<=export const )(GET|POST|PATCH|PUT|DELETE)\b/g) ?? []).map((m) => m.toLowerCase()).sort(),
}));

it("describes exactly the calls that exist", () => {
  const used = new Set<string>();
  for (const [path, item] of Object.entries<Record<string, unknown>>(spec.paths)) {
    const route = routes.find((r) => r.pattern.test(path));
    expect(route, path).toBeDefined();
    expect(Object.keys(item).filter((key) => key !== "parameters").sort(), path).toEqual(route!.methods);
    used.add(route!.file);
  }
  expect(Array.from(used).sort()).toEqual(routes.map((r) => r.file).sort());
});

it("lists exactly the fields we return", () => {
  const filing = apiFiling({ status: "DRAFT", taxYears: [], yearData: [], tier: "standard" } as never);
  const order = apiExtension({ status: "PAYMENT_PENDING" } as never);
  expect(Object.keys(spec.components.schemas.Filing.properties).sort()).toEqual(Object.keys(filing).sort());
  expect(Object.keys(spec.components.schemas.Extension.properties).sort()).toEqual(Object.keys(order).sort());
});
