import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import StartPage from "./page";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getMessages: async () => ({}),
}));
vi.mock("@/lib/session", () => ({
  getCurrentUser: async () => ({ id: "user-1", email: "owner@example.test" }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { filing: { count: async () => 1, findMany: async () => [] } },
}));
vi.mock("./StartForm", () => ({ StartForm: () => <form /> }));

describe("signed-in start", () => {
  it("links directly to the existing new-filing route", async () => {
    const html = renderToStaticMarkup(await StartPage());

    expect(html).toContain('href="/filings/new"');
    expect(html).toContain("Start a new filing");
    expect(html).not.toContain("<form");
  });
});
