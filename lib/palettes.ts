// Colour themes. The colours themselves live in app/palettes.css; this list drives the picker in
// Settings and the early theme script. Safe to import on the server and in the browser.

export type PaletteId = "spruce" | "ocean" | "sage" | "plum" | "graphite";
export const DEFAULT_PALETTE: PaletteId = "spruce";

type Swatch = { bg: string; card: string; line: string; brand: string; soft: string; softText: string; accent: string; text: string };
export type Palette = { id: PaletteId; name: string; description: string; preview: { light: Swatch; dark: Swatch } };

export const PALETTES: Palette[] = [
  {
    id: "spruce",
    name: "Spruce",
    description: "Teal and mango (the original)",
    preview: {
      light: { bg: "#f5f7f7", card: "#ffffff", line: "#d9dfdf", brand: "#14736e", soft: "#edf8f7", softText: "#134a48", accent: "#f7860f", text: "#1c2222" },
      dark: { bg: "#111515", card: "#1c2222", line: "#2c3333", brand: "#14736e", soft: "#1c2f2e", softText: "#73c6bf", accent: "#f7860f", text: "#ebefef" },
    },
  },
  {
    id: "ocean",
    name: "Ocean",
    description: "Deep blue with mango",
    preview: {
      light: { bg: "#f5f7f9", card: "#ffffff", line: "#d9dee4", brand: "#2c64ab", soft: "#eff6ff", softText: "#20416e", accent: "#f7860f", text: "#1c2127" },
      dark: { bg: "#111418", card: "#1c2127", line: "#2c3239", brand: "#2c64ab", soft: "#1f2c3b", softText: "#7eb8ff", accent: "#f7860f", text: "#ebeef3" },
    },
  },
  {
    id: "sage",
    name: "Sage",
    description: "Garden green on warm stone",
    preview: {
      light: { bg: "#f7f6f5", card: "#ffffff", line: "#e0ddd9", brand: "#447147", soft: "#f0f8f1", softText: "#2e482d", accent: "#ed8e00", text: "#23201c" },
      dark: { bg: "#161411", card: "#23201c", line: "#34312c", brand: "#447147", soft: "#292d23", softText: "#90c498", accent: "#ed8e00", text: "#f0eeeb" },
    },
  },
  {
    id: "plum",
    name: "Plum",
    description: "Violet with honey gold",
    preview: {
      light: { bg: "#f7f6f8", card: "#ffffff", line: "#dfdce1", brand: "#754f9c", soft: "#f7f3ff", softText: "#4c3463", accent: "#ea9000", text: "#221f24" },
      dark: { bg: "#151316", card: "#221f24", line: "#333035", brand: "#754f9c", soft: "#2f2736", softText: "#c6a1f4", accent: "#ea9000", text: "#efedf0" },
    },
  },
  {
    id: "graphite",
    name: "Graphite",
    description: "Calm slate, almost monochrome",
    preview: {
      light: { bg: "#f6f7f7", card: "#ffffff", line: "#dcdedf", brand: "#54657e", soft: "#f0f6ff", softText: "#364152", accent: "#f7860f", text: "#202122" },
      dark: { bg: "#131415", card: "#202122", line: "#303133", brand: "#54657e", soft: "#292c30", softText: "#a3b6d2", accent: "#f7860f", text: "#edeeef" },
    },
  },
];

export const isPaletteId = (v: unknown): v is PaletteId => PALETTES.some((p) => p.id === v);

/** Page background per theme and mode, for the phone's status bar colour. */
export const PAGE_BACKGROUNDS = Object.fromEntries(
  PALETTES.map((p) => [p.id, { light: p.preview.light.bg, dark: p.preview.dark.bg }]),
) as Record<PaletteId, { light: string; dark: string }>;
