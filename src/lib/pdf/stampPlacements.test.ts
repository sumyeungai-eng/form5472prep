import { PDFDocument, PDFPage } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { parsePlacements, stampPlacements } from "@/lib/pdf/stampPlacements";

describe("stampPlacements", () => {
  it("rejects malformed placement bodies", () => {
    expect(parsePlacements(null)).toEqual({ ok: false, error: "placements array required" });
    expect(parsePlacements({})).toEqual({ ok: false, error: "placements array required" });
    expect(parsePlacements({ placements: [] })).toEqual({ ok: false, error: "placements array required" });
    expect(parsePlacements({ placements: [null] })).toEqual({ ok: false, error: "placement entry must be an object" });
    expect(parsePlacements({ placements: [{ page: 0, x: 10, y: 10, width: 100, height: 40 }] })).toEqual({
      ok: false,
      error: "bad page 0",
    });
    expect(parsePlacements({ placements: [{ page: 1, x: "x", y: 10, width: 100, height: 40 }] })).toEqual({
      ok: false,
      error: "x/y must be numbers",
    });
    expect(parsePlacements({ placements: [{ page: 1, x: 10, y: 10, width: 0, height: 40 }] })).toEqual({
      ok: false,
      error: "signature width/height out of range",
    });
    expect(parsePlacements({ placements: [{ kind: "date", page: 1, x: 10, y: 10, text: "", fontSize: 10 }] })).toEqual({
      ok: false,
      error: "date placement requires non-empty text",
    });
  });

  it("accepts and normalizes valid placements", () => {
    expect(
      parsePlacements({
        placements: [
          { page: 1.2, x: 10, y: 20, width: 100, height: 35 },
          { kind: "date", page: 1, x: 40, y: 50, text: "  09/19/2026  ", fontSize: 11 },
          { kind: "text", page: 1, x: 60, y: 70, text: "Approved", fontSize: 9 },
        ],
      }),
    ).toEqual({
      ok: true,
      placements: [
        { kind: "signature", page: 1, x: 10, y: 20, width: 100, height: 35 },
        { kind: "date", page: 1, x: 40, y: 50, text: "09/19/2026", fontSize: 11 },
        { kind: "text", page: 1, x: 60, y: 70, text: "Approved", fontSize: 9 },
      ],
    });
  });

  it("stamps a generated PDF and keeps the page count", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 200]);
    const pdfBytes = await pdf.save();
    const pngBytes = new Uint8Array(
      await sharp({
        create: {
          width: 4,
          height: 4,
          channels: 4,
          background: { r: 20, g: 20, b: 20, alpha: 1 },
        },
      })
        .png()
        .toBuffer(),
    );

    const stamped = await stampPlacements(pdfBytes, pngBytes, [
      { kind: "signature", page: 1, x: 10, y: 20, width: 80, height: 24 },
      { kind: "date", page: 1, x: 100, y: 20, text: "09/19/2026", fontSize: 10 },
      { kind: "text", page: 2, x: 10, y: 10, text: "Skipped", fontSize: 10 },
    ]);

    const loaded = await PDFDocument.load(stamped);
    expect(loaded.getPageCount()).toBe(1);
  });

  it.each([
    { boxWidth: 200, boxHeight: 32, width: 120, height: 32, offsetX: 40, offsetY: 0 },
    { boxWidth: 180, boxHeight: 45, width: 168.75, height: 45, offsetX: 5.625, offsetY: 0 },
    { boxWidth: 150, boxHeight: 40, width: 150, height: 40, offsetX: 0, offsetY: 0 },
    { boxWidth: 150, boxHeight: 80, width: 150, height: 40, offsetX: 0, offsetY: 20 },
  ])("contains and centres all three image kinds in a $boxWidth x $boxHeight box", async ({
    boxWidth, boxHeight, width, height, offsetX, offsetY,
  }) => {
    const pdf = await PDFDocument.create();
    pdf.addPage([612, 792]);
    const pdfBytes = await pdf.save();
    const pngBytes = new Uint8Array(await sharp({
      create: { width: 600, height: 160, channels: 4, background: "#123456" },
    }).png().toBuffer());
    const draw = vi.spyOn(PDFPage.prototype, "drawImage");
    try {
      await stampPlacements(pdfBytes, pngBytes, [
        { kind: "signature", page: 1, x: 17, y: 29, width: boxWidth, height: boxHeight },
        { kind: "preparerSignature", page: 1, x: 17, y: 29, width: boxWidth, height: boxHeight },
        { kind: "preparerName", page: 1, x: 17, y: 29, width: boxWidth, height: boxHeight },
      ], pngBytes, pngBytes);

      expect(draw).toHaveBeenCalledTimes(3);
      for (const [, options] of draw.mock.calls) {
        expect(options).toEqual({ x: 17 + offsetX, y: 29 + offsetY, width, height });
      }
    } finally {
      draw.mockRestore();
    }
  });

  it("only accepts preparer signatures where the caller allows them", () => {
    const body = { placements: [{ kind: "preparerSignature", page: 1, x: 5, y: 5, width: 90, height: 30 }] };
    expect(parsePlacements(body)).toEqual({ ok: false, error: "preparer signatures are not supported here" });
    expect(parsePlacements(body, { allowPreparerSignature: true })).toEqual({
      ok: true,
      placements: [{ kind: "preparerSignature", page: 1, x: 5, y: 5, width: 90, height: 30 }],
    });
  });

  it("stamps the client and preparer signatures as two separate images", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 200]);
    const pdfBytes = await pdf.save();
    const png = async (shade: number) =>
      new Uint8Array(
        await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: shade, g: shade, b: shade, alpha: 1 } } })
          .png()
          .toBuffer(),
      );
    const countImages = async (bytes: Uint8Array) => {
      const doc = await PDFDocument.load(bytes);
      return doc.context
        .enumerateIndirectObjects()
        .filter(([, obj]) => String((obj as { dict?: { get?: (k: unknown) => unknown } }).dict?.get?.(doc.context.obj("Subtype")) ?? "") === "/Image").length;
    };

    const clientOnly = await stampPlacements(pdfBytes, await png(20), [
      { kind: "signature", page: 1, x: 10, y: 20, width: 80, height: 24 },
    ]);
    const both = await stampPlacements(
      pdfBytes,
      await png(20),
      [
        { kind: "signature", page: 1, x: 10, y: 20, width: 80, height: 24 },
        { kind: "preparerSignature", page: 1, x: 10, y: 120, width: 80, height: 24 },
      ],
      await png(60),
    );
    // Missing images are rejected, never silently replaced by the client image.
    await expect(stampPlacements(pdfBytes, await png(20), [
      { kind: "signature", page: 1, x: 10, y: 20, width: 80, height: 24 },
      { kind: "preparerSignature", page: 1, x: 10, y: 120, width: 80, height: 24 },
    ])).rejects.toThrow("Missing image for preparerSignature placement");

    const base = await countImages(clientOnly);
    expect(base).toBeGreaterThan(0);
    expect(await countImages(both)).toBeGreaterThan(base);
  });

  it("only accepts handwritten preparer names on the 5472/1120 route", () => {
    const placement = { kind: "preparerName", page: 1, x: 5, y: 5, width: 200, height: 32 };
    expect(parsePlacements({ placements: [placement] })).toEqual({ ok: false, error: "preparer names are not supported here" });
    expect(parsePlacements({ placements: [placement] }, { allowPreparerSignature: true })).toEqual({ ok: true, placements: [placement] });
    for (const width of [0, -1, 613, NaN]) {
      expect(parsePlacements({ placements: [{ ...placement, width }] }, { allowPreparerSignature: true }).ok).toBe(false);
    }
  });

  it("stamps each drawing with only its own image, including a name-only placement", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const pdf = await doc.save();
    const png = async (width: number) => new Uint8Array(await sharp({
      create: { width, height: 2, channels: 4, background: "#123456" },
    }).png().toBuffer());
    const [client, signature, name] = await Promise.all([png(3), png(5), png(7)]);
    const draw = vi.spyOn(PDFPage.prototype, "drawImage");
    try {
      const placement = { page: 1, x: 10, y: 10, width: 200, height: 32 };
      await stampPlacements(pdf, client, [
        { ...placement, kind: "signature" },
        { ...placement, kind: "preparerSignature" },
        { ...placement, kind: "preparerName" },
      ], signature, name);
      expect(draw.mock.calls.map(([image]) => image.width)).toEqual([3, 5, 7]);
      draw.mockClear();
      await stampPlacements(pdf, client, [{ ...placement, kind: "preparerName" }], signature, name);
      expect(draw.mock.calls.map(([image]) => image.width)).toEqual([7]);
      await expect(stampPlacements(pdf, client, [{ ...placement, kind: "preparerName" }], signature))
        .rejects.toThrow("Missing image for preparerName placement");
      await expect(stampPlacements(pdf, null, [{ ...placement, kind: "signature" }], signature, name))
        .rejects.toThrow("Missing image for signature placement");
    } finally {
      draw.mockRestore();
    }
  });
});
