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
    post.findUnique.mockRejectedValue(error);
    expect(await getPost(slug)).toMatchObject({ slug });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(`[blog] db-fallback code=${code} op=findUnique slug=${slug}`);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("records the list operation without a slug and keeps listing file posts", async () => {
    post.findMany.mockRejectedValue({ code: "P1001" });
    expect(await getAllPosts()).toContainEqual(expect.objectContaining({ slug }));
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("[blog] db-fallback code=P1001 op=findMany slug=none");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("shares a simultaneous read, recovers on retry and sees subsequent edits", async () => {
    post.findUnique.mockRejectedValueOnce({ code: "P1001" }).mockResolvedValueOnce({ deleted: true });
    const results = await Promise.all([getPost(slug), getPost(slug)]);
    expect(results).toEqual([null, null]);
    expect(post.findUnique).toHaveBeenCalledTimes(2);
    expect(console.warn).not.toHaveBeenCalled();
    post.findUnique.mockResolvedValueOnce(null);
    expect(await getPost(slug)).toMatchObject({ slug });
    expect(post.findUnique).toHaveBeenCalledTimes(3);
  });

  it("still logs unexpected database errors at error level", async () => {
    const error = new TypeError("Unexpected failure");
    post.findUnique.mockRejectedValue(error);
    expect(await getPost(slug)).toMatchObject({ slug });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(`[blog] unexpected database error op=findUnique slug=${slug}`, error);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
