/** Colours read from CSS text, laid over each other, and compared (WCAG 2 contrast). No dependencies. */

const NAMED = { transparent: [0, 0, 0, 0], white: [255, 255, 255, 1], black: [0, 0, 0, 1] };

const channel = (text, scale = 255) => (text.endsWith("%") ? (parseFloat(text) / 100) * scale : parseFloat(text));

/** `[r, g, b, a]` (0..255, alpha 0..1) of a CSS colour, or null when it is not one this reads. */
export function parseColour(text) {
  const value = text.trim().toLowerCase();
  if (NAMED[value]) {
    return NAMED[value];
  }
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex && hex.length !== 5 && hex.length !== 7) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const at = (i) => parseInt(full.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), full.length === 8 ? at(6) / 255 : 1];
  }
  const call = /^(rgba?|hsla?|oklch)\(([^()]*)\)$/.exec(value);
  if (!call) {
    return null;
  }
  const parts = call[2].split(/[\s,/]+/).filter(Boolean);
  const alpha = parts[3] === undefined ? 1 : channel(parts[3], 1);
  if (call[1].startsWith("rgb")) {
    return [...parts.slice(0, 3).map((p) => channel(p)), alpha];
  }
  if (call[1].startsWith("hsl")) {
    const [h, s, l] = [parseFloat(parts[0]), channel(parts[1], 1), channel(parts[2], 1)];
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return [f(0), f(8), f(4), alpha];
  }
  const [L, C, H] = [channel(parts[0], 1), parseFloat(parts[1]), (parseFloat(parts[2]) * Math.PI) / 180];
  const [a, b] = [C * Math.cos(H), C * Math.sin(H)];
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const encode = (v) => 255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return [
    encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    alpha,
  ];
}

/** `top` laid over the opaque `under`. */
export const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);

const luminance = (c) => {
  const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The WCAG 2 contrast of two opaque colours, 1..21. */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** One spelling per colour, so `#fff`, `#FFFFFF` and `rgb(255,255,255)` count as one. */
export function canonical(text) {
  const c = parseColour(text);
  if (!c) {
    return text;
  }
  const hex = `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  return c[3] === 1 ? hex : c[3] === 0 ? "transparent" : `${hex}/${Math.round(c[3] * 1000) / 10}%`;
}

/** Every colour written out in a piece of CSS (named ones only black and white; `transparent` is no colour). */
export const coloursIn = (text) => (text.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch)\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])/g) ?? [])
  .filter((c) => parseColour(c));
