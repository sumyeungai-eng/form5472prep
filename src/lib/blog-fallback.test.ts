import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.hoisted(() => ({ findMany: vi.fn(), findUnique: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { post } }));

import { getAllPosts, getPost } from "./blog";

const slug = "form-5472-deadline-2026";

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("blog database fallback logging", () => {
  it.each([
    ["P1001", { code: "P1001" }],
    ["P1002", { code: "P1002" }],
    ["P2024", { code: "P2024" }],
    ["PrismaClientInitializationError", new Prisma.PrismaClientInitializationError("private@example.test", "test")],
  ])("warns once and renders the file after %s", async (code, error) => {
    post.findUnique.mockRejectedValueOnce(error);
    expect(await getPost(slug)).toMatchObject({ slug });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(`[blog] db-fallback code=${code} op=findUnique slug=${slug}`);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("records the list operation without a slug and keeps listing file posts", async () => {
    post.findMany.mockRejectedValueOnce({ code: "P1001" });
    expect(await getAllPosts()).toContainEqual(expect.objectContaining({ slug }));
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("[blog] db-fallback code=P1001 op=findMany slug=none");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("still logs unexpected database errors at error level", async () => {
    const error = new TypeError("Unexpected failure");
    post.findUnique.mockRejectedValueOnce(error);
    expect(await getPost(slug)).toMatchObject({ slug });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(`[blog] unexpected database error op=findUnique slug=${slug}`, error);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
