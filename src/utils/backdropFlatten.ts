import { guidedLumaSmoother } from './guidedLuma.ts';
import type { PersonMask } from './retouchCore.ts';
import type { DetectedFaceZone } from '../types/studio';

const MAX_SHIFT = 42;

/**
 * Second de-wrinkle pass that works on ANY backdrop, printed ones included: every pixel
 * that is not the person has its soft shading (creases, folds) evened out, while strong
 * edges (lettering, flowers, props) are kept. Brightness only, so colours do not change.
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
  const creases = guidedLumaSmoother(rgba, w, h, 0.012, eps);
  const folds = guidedLumaSmoother(rgba, w, h, 0.05, eps);

  const oval = (nx: number, ny: number, cx: number, cy: number, rx: number, ry: number) =>
    ((nx - cx) / rx) ** 2 + ((ny - cy) / ry) ** 2;

  const keep = (x: number, y: number): number => {
    if (person) {
      // Look a little around the pixel so the rim of hair and clothes is never touched
      let p = 0;
      for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const mx = Math.max(0, Math.min(person.width - 1, Math.floor((x / w) * person.width) + dx * 2));
        const my = Math.max(0, Math.min(person.height - 1, Math.floor((y / h) * person.height) + dy * 2));
        p = Math.max(p, person.data[(my * person.width + mx) * 4]);
      }
      return 1 - Math.max(0, Math.min(1, (p - 30) / 110));
    }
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

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const weight = keep(x, y);
      if (weight <= 0) continue;
      const i = (y * w + x) * 4;
      const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      const flat = folds(x, y, creases(x, y, luma));
      const delta = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, flat - luma)) * s * weight;
      rgba[i] += delta;
      rgba[i + 1] += delta;
      rgba[i + 2] += delta;
    }
  }
  return true;
}
