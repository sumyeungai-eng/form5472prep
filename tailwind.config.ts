import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "Cambria", "serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        accent: {
          // Variables (globals.css) so a partner's client pages can use the
          // partner's colour; see src/lib/partner/accent.ts.
          DEFAULT: "rgb(var(--accent) / <alpha-value>)",
          50: "rgb(var(--accent-50) / <alpha-value>)",
          100: "rgb(var(--accent-100) / <alpha-value>)",
          600: "rgb(var(--accent) / <alpha-value>)",
          700: "rgb(var(--accent-700) / <alpha-value>)",
        },
        // Deep navy-black — hero band background + primary display text.
        ink: {
          DEFAULT: "#0e1b33",
          800: "#132340",
        },
        // Warm off-white "document" surface + its hairline edge. Reinforces the
        // paper/filing-house world without tipping into the cream-template look.
        paper: {
          DEFAULT: "#fbfaf7",
          edge: "#e9e4d8",
        },
        // Muted brass — official-seal / notary-stamp accent. Used only on the
        // fax-receipt "TRANSMISSION OK" stamp and a hairline top rule.
        seal: "#b08d4f",
      },
    },
  },
  plugins: [require("@tailwindcss/typography")],
};
export default config;
