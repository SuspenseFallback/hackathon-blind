// Clothing color: a spoken color name, plus a "signature" (how much of each
// color the torso contains) used to recognize someone who comes back.
// Pure logic: works on raw RGBA pixel arrays.

export const COLOR_NAMES = [
  'black', 'grey', 'white', 'red', 'orange', 'brown', 'yellow', 'green', 'blue', 'dark blue', 'purple', 'pink',
];

/** Name of one pixel's color. r, g, b in 0..255. */
export function colorName(r, g, b) {
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (l < 0.16) return 'black';
  if (s < 0.18 || d < 0.08) return l > 0.8 ? 'white' : l < 0.25 ? 'black' : 'grey';

  let h;
  const R = r / 255, G = g / 255, B = b / 255;
  if (max === R) h = 60 * (((G - B) / d) % 6);
  else if (max === G) h = 60 * ((B - R) / d + 2);
  else h = 60 * ((R - G) / d + 4);
  if (h < 0) h += 360;

  if (h < 15 || h >= 345) return l < 0.3 ? 'brown' : 'red';
  if (h < 40) return l < 0.42 ? 'brown' : 'orange';
  if (h < 65) return l < 0.3 ? 'brown' : 'yellow';
  if (h < 165) return 'green';
  if (h < 250) return l < 0.32 ? 'dark blue' : 'blue';
  if (h < 290) return 'purple';
  return l > 0.55 ? 'pink' : h < 320 ? 'purple' : 'pink';
}

/**
 * Signature from RGBA pixels: fraction of pixels per color name, plus a
 * coarse brightness spread (so a black shirt with a logo differs from plain black).
 */
export function signatureFromPixels(rgba) {
  const counts = Object.fromEntries(COLOR_NAMES.map((n) => [n, 0]));
  const light = [0, 0, 0, 0];
  let total = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    counts[colorName(r, g, b)]++;
    light[Math.min(3, Math.floor(((r + g + b) / 3 / 256) * 4))]++;
    total++;
  }
  if (!total) return null;
  return [...COLOR_NAMES.map((n) => counts[n] / total), ...light.map((v) => (v / total) * 0.25)];
}

/** Blend a new signature into a running one. */
export function blendSignature(a, b, k = 0.3) {
  if (!a) return b.slice();
  return a.map((v, i) => v * (1 - k) + b[i] * k);
}

/** 0..1, how alike two signatures are (histogram intersection). */
export function similarity(a, b) {
  if (!a || !b) return 0;
  let sum = 0, norm = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.min(a[i], b[i]);
    norm += a[i];
  }
  return norm ? sum / norm : 0;
}

/** "black", "blue and white", or null if unclear. */
export function describeColor(sig) {
  if (!sig) return null;
  const ranked = COLOR_NAMES.map((n, i) => [n, sig[i]]).sort((x, y) => y[1] - x[1]);
  const [first, second] = ranked;
  if (first[1] < 0.3) return null; // too mixed (patterned, or bad crop)
  if (second[1] > 0.3) return `${first[0]} and ${second[0]}`;
  return first[0];
}
