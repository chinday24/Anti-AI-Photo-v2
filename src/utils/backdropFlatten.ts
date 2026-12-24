import { guidedLumaGrid } from './guidedLuma.ts';
import type { PersonMask } from './retouchCore.ts';
import type { DetectedFaceZone } from '../types/studio';

const MAX_SHIFT = 42;

/**
 * Second de-wrinkle pass that works on ANY backdrop, printed ones included: every pixel
 * that is not the person has its soft shading (creases, folds) evened out, while strong
 * edges (lettering, flowers, props) are kept. Brightness only, so colours do not change.
 *
 * Hot loop: all per-column / per-row lookups are precomputed and nothing is allocated
 * per pixel, so a 24MP photo costs a single tight pass.
 */
export function flattenBackgroundRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number,
  tolerance: number,
  faces: DetectedFaceZone[],
  person?: PersonMask
): boolean {
  const s = 1 - Math.pow(1 - Math.max(0, Math.min(1, strength)), 2);
  if (s <= 0.02 || w < 16 || h < 16) return false;
  // Without the AI mask and without a face we cannot tell where the person is
  if (!person && faces.length === 0) return false;

  const eps = Math.max(12, Math.min(60, tolerance * 0.85)) ** 2;
  const creases = guidedLumaGrid(rgba, w, h, 0.012, eps);
  const folds = guidedLumaGrid(rgba, w, h, 0.05, eps);
  // Both grids come from the same working size, so they share the interpolation
  const { sw, sh } = creases;
  const cA = creases.ma;
  const cB = creases.mb;
  const fA = folds.ma;
  const fB = folds.mb;

  // Bilinear position of every column on the small grid
  const gx0 = new Int32Array(w);
  const gtx = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.max(0, Math.min(sw - 1.001, ((x + 0.5) * sw) / w - 0.5));
    gx0[x] = gx | 0;
    gtx[x] = gx - gx0[x];
  }

  // Person mask: column / row indices for the 5-tap rim look-up (centre, ±2 cells)
  let pmL: Int32Array | null = null;
  let pmC: Int32Array | null = null;
  let pmR: Int32Array | null = null;
  if (person) {
    pmL = new Int32Array(w);
    pmC = new Int32Array(w);
    pmR = new Int32Array(w);
    const last = person.width - 1;
    for (let x = 0; x < w; x++) {
      const base = Math.floor((x / w) * person.width);
      pmL[x] = Math.max(0, Math.min(last, base - 2));
      pmC[x] = Math.max(0, Math.min(last, base));
      pmR[x] = Math.max(0, Math.min(last, base + 2));
    }
  }

  const oval = (nx: number, ny: number, cx: number, cy: number, rx: number, ry: number) =>
    ((nx - cx) / rx) ** 2 + ((ny - cy) / ry) ** 2;
  const faceKeep = (x: number, y: number): number => {
    const nx = x / w;
    const ny = y / h;
    let k = 1;
    for (const f of faces) {
      const d = Math.min(
        oval(nx, ny, f.x, f.y - f.ry * 0.2, f.rx * 1.6, f.ry * 1.8),
        oval(nx, ny, f.x, f.y + f.ry * 2.8, f.rx * 2.4, f.ry * 3.4)
      );
      k = Math.min(k, Math.max(0, Math.min(1, (d - 1) * 2)));
    }
    return k;
  };

  const pd = person?.data;
  const pw = person?.width ?? 0;
  const pLast = (person?.height ?? 1) - 1;

  for (let y = 0; y < h; y++) {
    const gy = Math.max(0, Math.min(sh - 1.001, ((y + 0.5) * sh) / h - 0.5));
    const y0 = gy | 0;
    const ty = gy - y0;
    const rowBase = y0 * sw;

    let rowU = 0;
    let rowM = 0;
    let rowD = 0;
    if (pd) {
      const base = Math.floor((y / h) * person!.height);
      rowU = Math.max(0, Math.min(pLast, base - 2)) * pw;
      rowM = Math.max(0, Math.min(pLast, base)) * pw;
      rowD = Math.max(0, Math.min(pLast, base + 2)) * pw;
    }

    for (let x = 0; x < w; x++) {
      let weight: number;
      if (pd) {
        const cx = pmC![x];
        let p = pd[(rowM + cx) * 4];
        let q = pd[(rowM + pmL![x]) * 4];
        if (q > p) p = q;
        q = pd[(rowM + pmR![x]) * 4];
        if (q > p) p = q;
        q = pd[(rowU + cx) * 4];
        if (q > p) p = q;
        q = pd[(rowD + cx) * 4];
        if (q > p) p = q;
        weight = 1 - Math.max(0, Math.min(1, (p - 30) / 110));
      } else {
        weight = faceKeep(x, y);
      }
      if (weight <= 0) continue;

      const i = (y * w + x) * 4;
      const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];

      const tx = gtx[x];
      const p0 = rowBase + gx0[x];
      const p1 = p0 + 1;
      const p2 = p0 + sw;
      const p3 = p2 + 1;
      const ux = 1 - tx;
      const uy = 1 - ty;
      const crease =
        ((cA[p0] * ux + cA[p1] * tx) * uy + (cA[p2] * ux + cA[p3] * tx) * ty) * luma +
        ((cB[p0] * ux + cB[p1] * tx) * uy + (cB[p2] * ux + cB[p3] * tx) * ty);
      const flat =
        ((fA[p0] * ux + fA[p1] * tx) * uy + (fA[p2] * ux + fA[p3] * tx) * ty) * crease +
        ((fB[p0] * ux + fB[p1] * tx) * uy + (fB[p2] * ux + fB[p3] * tx) * ty);

      const delta = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, flat - luma)) * s * weight;
      rgba[i] += delta;
      rgba[i + 1] += delta;
      rgba[i + 2] += delta;
    }
  }
  return true;
}
