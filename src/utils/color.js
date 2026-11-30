// Small color toolkit for the theme editor: parse hex, mix in OKLab (the
// same space themes.css derives its tokens in) and measure WCAG contrast.

const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

export function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

export function parseHex(value) {
  const match = HEX.exec(String(value || '').trim());
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

export function toHex(rgb) {
  return (
    '#' +
    rgb
      .map((c) =>
        Math.round(Math.min(1, Math.max(0, c)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

// Normalizes "#ABC" / "abc123" to "#aabbcc"; null when not a color
export function normalizeHex(value) {
  const rgb = parseHex(value);
  return rgb ? toHex(rgb) : null;
}

const toLinear = (c) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toGamma = (c) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;

function rgbToOklab(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => toGamma(Math.min(1, Math.max(0, c))));
}

const asOklab = (color) =>
  typeof color === 'string' ? rgbToOklab(parseHex(color)) : color;

// color-mix(in oklab, a pct%, b), left unrounded: a and b are hex strings or
// the OKLab result of an inner mix, so a nested mix rounds once, at the end,
// as the browser does when it paints
export function mixOklab(a, pct, b) {
  const A = asOklab(a);
  const B = asOklab(b);
  const p = pct / 100;
  return A.map((v, i) => v * p + B[i] * (1 - p));
}

export function oklabHex(lab) {
  return toHex(oklabToRgb(lab));
}

// color-mix(in oklab, a pct%, b) as hex
export function mixHex(a, pct, b) {
  return oklabHex(mixOklab(a, pct, b));
}

// Distance between two colors in OKLab × 100, the space themes.css mixes in;
// about 2 is the smallest difference people notice side by side
export function deltaE(a, b) {
  const x = rgbToOklab(parseHex(a));
  const y = rgbToOklab(parseHex(b));
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

// How much of a fill's color runs along the accent's hue (in deltaE's
// units); null for an accent without a hue (a gray or near-black one)
export function accentTint(fill, accent) {
  const [, a, b] = rgbToOklab(parseHex(accent));
  const chroma = Math.hypot(a, b);
  if (chroma < 0.05) return null;
  const [, x, y] = rgbToOklab(parseHex(fill));
  return (100 * (x * a + y * b)) / chroma;
}

function luminance(hex) {
  const [r, g, b] = parseHex(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  if (!parseHex(a) || !parseHex(b)) return 0;
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// Whichever of the two candidates reads better on `background`
export function readableOn(background, light = '#ffffff', dark = '#0b0c0f') {
  return contrastRatio(light, background) >= contrastRatio(dark, background)
    ? light
    : dark;
}

// Pulls `color` toward `anchor` until it reaches `min` contrast on
// `background` (an accent too pale to read as text, for instance)
export function ensureContrast(color, background, anchor, min = 4.5) {
  if (contrastRatio(color, background) >= min) return color;
  for (let pct = 90; pct >= 0; pct -= 5) {
    const candidate = mixHex(color, pct, anchor);
    if (contrastRatio(candidate, background) >= min) return candidate;
  }
  return anchor;
}
