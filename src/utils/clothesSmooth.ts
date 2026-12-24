import { guidedLumaSmoother } from './guidedLuma.ts';
import type { PersonMask } from './retouchCore.ts';

const MAX_SHIFT = 34; // never move brightness more than this, so folds keep some body

/**
 * Softens creases on clothing only (the AI mask's green channel). Works on brightness
 * alone and keeps strong edges, so colours, embroidery and prints stay as they were.
 * `mask` must be aligned with the photo; any size.
 */
export function smoothClothesRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number,
  mask: PersonMask
): boolean {
  const s = Math.max(0, Math.min(1, strength));
  if (s <= 0.02 || w < 16 || h < 16) return false;
  const creases = guidedLumaSmoother(rgba, w, h, 0.01, 22 * 22);
  const folds = guidedLumaSmoother(rgba, w, h, 0.03, 18 * 18);
  const { data, width: mw, height: mh } = mask;

  const clothes = (x: number, y: number) => data[(y * mw + x) * 4 + 1];
  let changed = false;
  for (let y = 0; y < h; y++) {
    const gy = Math.max(0, Math.min(mh - 1.001, ((y + 0.5) * mh) / h - 0.5));
    const y0 = gy | 0;
    const y1 = Math.min(mh - 1, y0 + 1);
    const ty = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.max(0, Math.min(mw - 1.001, ((x + 0.5) * mw) / w - 0.5));
      const x0 = gx | 0;
      const x1 = Math.min(mw - 1, x0 + 1);
      const tx = gx - x0;
      const m =
        (clothes(x0, y0) * (1 - tx) + clothes(x1, y0) * tx) * (1 - ty) +
        (clothes(x0, y1) * (1 - tx) + clothes(x1, y1) * tx) * ty;
      // Soft ramp: the rim of the garment fades out instead of bleeding onto the backdrop
      const weight = Math.max(0, Math.min(1, (m - 110) / 110));
      if (weight <= 0) continue;

      const i = (y * w + x) * 4;
      const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      const flat = folds(x, y, creases(x, y, luma));
      const delta = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, flat - luma)) * s * weight;
      rgba[i] += delta;
      rgba[i + 1] += delta;
      rgba[i + 2] += delta;
      changed = true;
    }
  }
  return changed;
}
