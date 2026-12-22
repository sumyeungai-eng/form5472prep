// A partner's brand colour as the CSS variables behind Tailwind's `accent`
// (tailwind.config.ts, defaults in globals.css). Only digits reach the page.
type Rgb = [number, number, number];

const mix = (c: Rgb, to: number, amount: number): Rgb => c.map((v) => Math.round(v + (to - v) * amount)) as Rgb;

function contrastWithWhite(c: Rgb): number {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

// Buttons put white text on the accent, so a light colour is darkened until
// that text is readable (WCAG AA, 4.5:1).
export function readableAccent(hex: string | null): Rgb | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "");
  if (!m) return null;
  let base = m.slice(1).map((h) => parseInt(h, 16)) as Rgb;
  while (contrastWithWhite(base) < 4.5) base = mix(base, 0, 0.08);
  return base;
}

export function accentCss(hex: string | null): string | null {
  const base = readableAccent(hex);
  if (!base) return null;
  const vars = { "": base, "-50": mix(base, 255, 0.93), "-100": mix(base, 255, 0.84), "-700": mix(base, 0, 0.3) };
  return `html:root{${Object.entries(vars).map(([k, c]) => `--accent${k}:${c.join(" ")}`).join(";")}}`;
}
