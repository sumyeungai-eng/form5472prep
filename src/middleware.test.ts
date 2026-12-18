import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { middleware } from "./middleware";

it("rejects unsupported homepage POSTs before action dispatch", () => {
  const response = middleware(new NextRequest("https://example.test/?utm_source=test", { method: "POST" }));
  expect(response.status).toBe(405);
  expect(response.headers.get("allow")).toContain("GET");
});

it.each([["GET", "/"], ["HEAD", "/"], ["POST", "/filings"], ["POST", "/api/checkout"]])(
  "preserves %s %s", (method, path) => {
    const response = middleware(new NextRequest("https://example.test" + path, { method }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  },
);
