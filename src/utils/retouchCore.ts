import type { DetectedFaceZone } from '../types/studio';
import {
  type DetectedAutoSpot,
  evalBilinearBackdrop,
  fitBilinearBackdropModel,
  isSkinToneRgb,
} from './photoEditLogic';

/**
 * Pure (DOM-free) retouch algorithms: backdrop wrinkle flattening, texture-preserving
 * spot healing and body (arms / legs / neck) spot detection.
 *
 * Backdrop maths runs on a small working copy and is applied to the full image as a smooth
 * field, so the preview and the full resolution export give the same result.
 */

const FIELD_MAX_DIM = 512;
const GRAIN_LIMIT = 9; // fine texture below this amplitude is kept, stronger creases fade out

type Planes = [Float32Array, Float32Array, Float32Array];
type Pt = { x: number; y: number };

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lumOf = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const smooth01 = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
const inOval = (nx: number, ny: number, cx: number, cy: number, rx: number, ry: number) => {
  const dx = (nx - cx) / Math.max(0.001, rx);
  const dy = (ny - cy) / Math.max(0.001, ry);
  return dx * dx + dy * dy <= 1;
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Area-average downsample to float RGB planes. */
function downsample(src: Uint8ClampedArray, w: number, h: number, dw: number, dh: number): Planes {
  const out: Planes = [
    new Float32Array(dw * dh),
    new Float32Array(dw * dh),
    new Float32Array(dw * dh),
  ];
  const count = new Float32Array(dw * dh);
  // 3+ samples per axis and cell are plenty; skipping keeps 24MP+ exports fast
  const stepX = Math.max(1, Math.floor(w / dw / 4));
  const stepY = Math.max(1, Math.floor(h / dh / 4));
  for (let y = 0; y < h; y += stepY) {
    const row = Math.min(dh - 1, Math.floor((y * dh) / h)) * dw;
    for (let x = 0; x < w; x += stepX) {
      const d = row + Math.min(dw - 1, Math.floor((x * dw) / w));
      const i = (y * w + x) * 4;
      out[0][d] += src[i];
      out[1][d] += src[i + 1];
      out[2][d] += src[i + 2];
      count[d]++;
    }
  }
  for (let d = 0; d < count.length; d++) {
    const k = 1 / Math.max(1, count[d]);
    out[0][d] *= k;
    out[1][d] *= k;
    out[2][d] *= k;
  }
  return out;
}

/** Repeated separable box blur (close to a Gaussian). Pixels outside the image count as zero. */
function blurPlane(src: Float32Array, w: number, h: number, radius: number, passes: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const k = 1 / (r * 2 + 1);
  let a = new Float32Array(src);
  let b = new Float32Array(src.length);
  for (let n = 0; n < passes; n++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let acc = 0;
      for (let x = 0; x < Math.min(r, w); x++) acc += a[o + x];
      for (let x = 0; x < w; x++) {
        if (x + r < w) acc += a[o + x + r];
        if (x - r - 1 >= 0) acc -= a[o + x - r - 1];
        b[o + x] = acc * k;
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = 0; y < Math.min(r, h); y++) acc += b[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y + r < h) acc += b[(y + r) * w + x];
        if (y - r - 1 >= 0) acc -= b[(y - r - 1) * w + x];
        a[y * w + x] = acc * k;
      }
    }
  }
  return a;
}

/** Blur that only averages weighted pixels, so subject colours never bleed into the backdrop. */
function weightedBlur(
  planes: Planes,
  weight: Float32Array,
  w: number,
  h: number,
  radius: number,
  passes: number,
  fallback: Planes
): Planes {
  const den = blurPlane(weight, w, h, radius, passes);
  return planes.map((p, c) => {
    const num = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) num[i] = p[i] * weight[i];
    const out = blurPlane(num, w, h, radius, passes);
    for (let i = 0; i < out.length; i++) {
      out[i] = den[i] > 1e-3 ? out[i] / den[i] : fallback[c][i];
    }
    return out;
  }) as Planes;
}

/** Lowers the weight of creases so they do not darken the lighting estimate they are replaced with. */
function withoutCreases(px: Planes, lighting: Planes, weight: Float32Array): Float32Array {
  const out = new Float32Array(weight.length);
  for (let i = 0; i < out.length; i++) {
    const d = lumOf(px[0][i] - lighting[0][i], px[1][i] - lighting[1][i], px[2][i] - lighting[2][i]) / 6;
    out[i] = weight[i] / (1 + d * d);
  }
  return out;
}

/** 1 deep inside the mask, fading to 0 at its edge (image borders do not count as an edge). */
function insideFeather(mask: Float32Array, w: number, h: number): Float32Array {
  const m = blurPlane(mask, w, h, 2, 2);
  const ones = blurPlane(new Float32Array(mask.length).fill(1), w, h, 2, 2);
  const out = new Float32Array(mask.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = mask[i] > 0 ? smooth01((m[i] / Math.max(1e-4, ones[i]) - 0.5) / 0.45) * mask[i] : 0;
  }
  return out;
}

/** Least-squares quadratic lighting surface over the masked pixels. */
function fitQuadraticSurface(planes: Planes, mask: Float32Array, w: number, h: number): Planes | null {
  const N = 6;
  const A = Array.from({ length: N }, () => new Float64Array(N + 3));
  const basis = (x: number, y: number) => {
    const u = x / w - 0.5;
    const v = y / h - 0.5;
    return [1, u, v, u * u, u * v, v * v];
  };
  let count = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const p = y * w + x;
      if (mask[p] <= 0.5) continue;
      const f = basis(x, y);
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) A[i][j] += f[i] * f[j];
        for (let c = 0; c < 3; c++) A[i][N + c] += f[i] * planes[c][p];
      }
      count++;
    }
  }
  if (count < 60) return null;
  for (let i = 1; i < N; i++) A[i][i] += count * 2e-4; // ridge keeps unseen areas tame

  for (let i = 0; i < N; i++) {
    let piv = i;
    for (let k = i + 1; k < N; k++) if (Math.abs(A[k][i]) > Math.abs(A[piv][i])) piv = k;
    if (Math.abs(A[piv][i]) < 1e-9) return null;
    [A[i], A[piv]] = [A[piv], A[i]];
    for (let k = 0; k < N; k++) {
      if (k === i) continue;
      const f = A[k][i] / A[i][i];
      for (let j = i; j < N + 3; j++) A[k][j] -= f * A[i][j];
    }
  }
  return [0, 1, 2].map((c) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const f = basis(x, y);
        let v = 0;
        for (let i = 0; i < N; i++) v += (f[i] * A[i][N + c]) / A[i][i];
        out[y * w + x] = clamp(v, 0, 255);
      }
    }
    return out;
  }) as Planes;
}

/**
 * 0 = identical to the reference, >= 1 = different material. Folds mostly change brightness,
 * so brightness gets far more slack than hue.
 */
function materialDistance(
  r: number, g: number, b: number,
  rr: number, rg: number, rb: number,
  lumTol: number,
  chromaTol: number
): number {
  const refLum = Math.max(4, lumOf(rr, rg, rb));
  const lum = lumOf(r, g, b);
  const k = lum / refLum;
  const cr = r - rr * k;
  const cg = g - rg * k;
  const cb = b - rb * k;
  const dl = (lum - refLum) / lumTol;
  return dl * dl + (cr * cr + cg * cg + cb * cb) / (chromaTol * chromaTol);
}

interface SmoothField {
  w: number;
  h: number;
  mask: Float32Array;
  base: Planes; // local colour incl. wrinkles
  smooth: Planes; // wrinkle-free lighting
}

const tolerances = (tolerance: number) => ({ lum: tolerance * 1.5, chroma: tolerance * 0.55 });

/** Applies a low resolution smoothing field to the full resolution pixels in place. */
function compositeField(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  field: SmoothField,
  strength: number,
  tolerance: number
): void {
  const { w: fw, h: fh, mask, base, smooth } = field;
  const tol = tolerances(tolerance);
  const lumTol = tol.lum * 1.5;
  const chromaTol = tol.chroma * 1.7;

  const xi = new Int32Array(w);
  const xt = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const fx = clamp(((x + 0.5) * fw) / w - 0.5, 0, fw - 1);
    xi[x] = Math.min(fw - 2, Math.floor(fx));
    xt[x] = fx - xi[x];
  }

  for (let y = 0; y < h; y++) {
    const fy = clamp(((y + 0.5) * fh) / h - 0.5, 0, fh - 1);
    const y0 = Math.min(fh - 2, Math.floor(fy));
    const ty = fy - y0;
    const row = y0 * fw;
    for (let x = 0; x < w; x++) {
      const a = row + xi[x];
      const c = a + fw;
      if (mask[a] + mask[a + 1] + mask[c] + mask[c + 1] <= 0.004) continue;
      const tx = xt[x];
      const wa = (1 - tx) * (1 - ty);
      const wb = tx * (1 - ty);
      const wc = (1 - tx) * ty;
      const wd = tx * ty;
      const m = mask[a] * wa + mask[a + 1] * wb + mask[c] * wc + mask[c + 1] * wd;
      if (m <= 0.004) continue;

      const p = y * w + x;
      const i = p * 4;
      const sr = smooth[0][a] * wa + smooth[0][a + 1] * wb + smooth[0][c] * wc + smooth[0][c + 1] * wd;
      const sg = smooth[1][a] * wa + smooth[1][a + 1] * wb + smooth[1][c] * wc + smooth[1][c + 1] * wd;
      const sb = smooth[2][a] * wa + smooth[2][a + 1] * wb + smooth[2][c] * wc + smooth[2][c + 1] * wd;

      // Per-pixel lock: hair strands and props crossing the backdrop stay untouched
      const dist = materialDistance(data[i], data[i + 1], data[i + 2], sr, sg, sb, lumTol, chromaTol);
      if (dist >= 1) continue;
      const alpha = strength * m * (1 - smooth01((dist - 0.4) / 0.6));
      if (alpha <= 0.004) continue;

      // Sub-level noise hides banding on large clean gradients
      let n = Math.imul(p + 1, 0x9e3779b1);
      n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
      const dither = (((n ^ (n >>> 13)) >>> 0) / 4294967296 - 0.5) * alpha;

      for (let ch = 0; ch < 3; ch++) {
        const bp = base[ch];
        const v = data[i + ch];
        const d = v - (bp[a] * wa + bp[a + 1] * wb + bp[c] * wc + bp[c + 1] * wd);
        const q = d / GRAIN_LIMIT;
        const target = (ch === 0 ? sr : ch === 1 ? sg : sb) + d / (1 + q * q);
        data[i + ch] = v + (target - v) * alpha + dither;
      }
    }
  }
}

/** Finds the backdrop by growing inwards from the photo borders, and its wrinkle-free lighting. */
function computeBackdropField(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance: number,
  faces: DetectedFaceZone[],
  person?: PersonMask
): SmoothField | null {
  const scale = Math.min(1, FIELD_MAX_DIM / Math.max(width, height));
  const w = Math.max(8, Math.round(width * scale));
  const h = Math.max(8, Math.round(height * scale));
  const size = w * h;
  const px = downsample(rgba, width, height, w, h);
  const lum = new Float32Array(size);
  for (let i = 0; i < size; i++) lum[i] = lumOf(px[0][i], px[1][i], px[2][i]);

  // 0 = free, 1 = near the subject (must match the backdrop closely), 2 = never touched
  const zone = new Uint8Array(size);
  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      let z = 0;
      if (faces.length === 0) {
        if (inOval(nx, ny, 0.5, 0.56, 0.28, 0.38)) z = 1;
      }
      for (const f of faces) {
        if (
          inOval(nx, ny, f.x, f.y - f.ry * 0.12, f.rx * 1.2, f.ry * 1.3) ||
          inOval(nx, ny, f.x, f.y + f.ry * 2.6, f.rx * 0.95, f.ry * 2.0)
        ) {
          z = 2;
          break;
        }
        if (
          inOval(nx, ny, f.x, f.y - f.ry * 0.22, f.rx * 1.75, f.ry * 1.9) ||
          (ny > f.y && inOval(nx, ny, f.x, f.y + f.ry * 2.1, f.rx * 2.6, f.ry * 3.0))
        ) {
          z = 1;
        }
      }
      if (person) {
        const mx = Math.min(person.width - 1, Math.floor(nx * person.width));
        const my = Math.min(person.height - 1, Math.floor(ny * person.height));
        const p = person.data[(my * person.width + mx) * 4];
        if (p > 150) z = 2; // the model says person: never touch
        else if (p > 60) z = Math.max(z, 1); // uncertain edge: be strict
        else if (p < 20 && z === 1) z = 0; // clearly backdrop: smooth right up to the subject
      }
      zone[y * w + x] = z;
    }
  }

  const tol = tolerances(tolerance);
  const distTo = (i: number, ref: Planes, k: number) =>
    materialDistance(
      px[0][i], px[1][i], px[2][i],
      ref[0][i], ref[1][i], ref[2][i],
      tol.lum * k, tol.chroma * k
    );

  const queue = new Int32Array(size);
  const grow = (ref: Planes): { mask: Float32Array; count: number } => {
    const mask = new Float32Array(size);
    let tail = 0;
    const accept = (i: number) =>
      zone[i] !== 2 && distTo(i, ref, zone[i] === 1 ? 0.55 : 1) < 1;
    const seed = (i: number) => {
      if (mask[i] === 0 && accept(i)) {
        mask[i] = 1;
        queue[tail++] = i;
      }
    };
    for (let x = 0; x < w; x++) seed(x);
    for (let y = 0; y < h; y++) {
      seed(y * w);
      seed(y * w + w - 1);
    }
    const stepFree = Math.max(9, tolerance * 0.6);
    for (let head = 0; head < tail; head++) {
      const cur = queue[head];
      const x = cur % w;
      for (let k = 0; k < 4; k++) {
        const nb = k === 0 ? cur - 1 : k === 1 ? cur + 1 : k === 2 ? cur - w : cur + w;
        if ((k === 0 && x === 0) || (k === 1 && x === w - 1) || nb < 0 || nb >= size) continue;
        if (mask[nb] !== 0) continue;
        // A hard edge is a material border, not a fold
        const step = zone[nb] === 1 ? stepFree * 0.5 : stepFree;
        if (Math.abs(lum[nb] - lum[cur]) > step || !accept(nb)) continue;
        mask[nb] = 1;
        queue[tail++] = nb;
      }
    }
    return { mask, count: tail };
  };

  const model = fitBilinearBackdropModel(rgba, width, height);
  let ref: Planes = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = evalBilinearBackdrop(model, x / w, y / h);
      for (let k = 0; k < 3; k++) ref[k][y * w + x] = c[k];
    }
  }

  let region = grow(ref);
  for (let round = 0; round < 2; round++) {
    const surface = fitQuadraticSurface(px, region.mask, w, h);
    if (!surface) break;
    const next = grow(surface);
    if (next.count < region.count * 0.7) break;
    ref = surface;
    region = next;
  }
  if (region.count < size * 0.02) return null;
  const mask = region.mask;

  // Deep creases can be left out as small islands: take them in when they are the same fabric
  const seen = new Uint8Array(size);
  const maxIsland = size * 0.006;
  for (let s = 0; s < size; s++) {
    if (seen[s] || mask[s] > 0) continue;
    let tail = 0;
    let ok = true;
    let sum = 0;
    queue[tail++] = s;
    seen[s] = 1;
    for (let head = 0; head < tail; head++) {
      const cur = queue[head];
      if (zone[cur] !== 0) ok = false;
      sum += distTo(cur, ref, 1.7);
      const x = cur % w;
      for (let k = 0; k < 4; k++) {
        const nb = k === 0 ? cur - 1 : k === 1 ? cur + 1 : k === 2 ? cur - w : cur + w;
        if ((k === 0 && x === 0) || (k === 1 && x === w - 1) || nb < 0 || nb >= size) continue;
        if (seen[nb] || mask[nb] > 0) continue;
        seen[nb] = 1;
        queue[tail++] = nb;
      }
    }
    if (ok && tail <= maxIsland && sum / tail < 1) {
      for (let q = 0; q < tail; q++) mask[queue[q]] = 1;
    }
  }

  const soft = insideFeather(mask, w, h);
  const residual = px.map((p, c) => {
    const out = new Float32Array(size);
    for (let i = 0; i < size; i++) out[i] = p[i] - ref[c][i];
    return out;
  }) as Planes;
  const zero = new Float32Array(size);
  const wide = Math.max(3, Math.max(w, h) * 0.085);
  const first = weightedBlur(residual, soft, w, h, wide, 3, [zero, zero, zero]);
  const even = withoutCreases(residual, first, soft);
  const smooth = weightedBlur(residual, even, w, h, wide, 3, first);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < size; i++) smooth[c][i] += ref[c][i];
  }
  const base = weightedBlur(px, soft, w, h, 1, 2, px);
  return { w, h, mask: soft, base, smooth };
}

/** RGBA pixels aligned with the photo (any size): red = person, green = clothes, blue = body skin. */
export interface PersonMask {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Flattens backdrop wrinkles in place. Returns false when no backdrop was found. */
export function flattenBackdropRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number,
  tolerance: number,
  faces: DetectedFaceZone[] = [],
  person?: PersonMask
): boolean {
  const s = 1 - Math.pow(1 - clamp(strength, 0, 1), 2);
  if (s <= 0.02 || w < 16 || h < 16) return false;
  const tol = clamp(tolerance, 8, 80);
  const field = computeBackdropField(rgba, w, h, tol, faces, person);
  if (!field) return false;
  compositeField(rgba, w, h, field, s, tol);
  return true;
}

function distToPolyline(x: number, y: number, pts: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len = vx * vx + vy * vy;
    const t = len > 1e-4 ? clamp(((x - a.x) * vx + (y - a.y) * vy) / len, 0, 1) : 0;
    const dx = x - a.x - vx * t;
    const dy = y - a.y - vy * t;
    const d = dx * dx + dy * dy;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Manual wrinkle brush on a region of pixels. `pts` and `r` are in region pixels. */
export function smoothWrinkleRegion(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  pts: Pt[],
  r: number,
  strength: number,
  tolerance: number
): void {
  if (pts.length === 0 || width < 8 || height < 8) return;
  const scale = Math.min(1, 36 / r, 900 / Math.max(width, height));
  const w = Math.max(4, Math.round(width * scale));
  const h = Math.max(4, Math.round(height * scale));
  const px = downsample(rgba, width, height, w, h);
  const size = w * h;

  const spatial = new Float32Array(size);
  const core: number[][] = [[], [], []];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = distToPolyline(((x + 0.5) * width) / w, ((y + 0.5) * height) / h, pts) / r;
      if (d >= 1) continue;
      const i = y * w + x;
      spatial[i] = 1 - smooth01((d - 0.45) / 0.55);
      if (d < 0.6) for (let c = 0; c < 3; c++) core[c].push(px[c][i]);
    }
  }
  if (core[0].length < 3) return;

  // Fabric under the brush: first a loose match to its median colour, then to its local lighting
  const med = core.map(median);
  const flat = med.map((v) => new Float32Array(size).fill(v)) as Planes;
  const tol = tolerances(tolerance * 1.4);
  const match = (ref: Planes, k: number) => {
    const out = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const d = materialDistance(
        px[0][i], px[1][i], px[2][i],
        ref[0][i], ref[1][i], ref[2][i],
        tol.lum * k, tol.chroma * k
      );
      out[i] = d < 1 ? 1 : 0;
    }
    return out;
  };
  const rad = Math.max(2, r * scale * 0.95); // wide enough to even out broad folds too
  const lighting = weightedBlur(px, match(flat, 1.5), w, h, rad, 2, flat);
  const soft = insideFeather(match(lighting, 1), w, h);
  const first = weightedBlur(px, soft, w, h, rad, 2, lighting);
  const pass = weightedBlur(px, withoutCreases(px, first, soft), w, h, rad, 2, first);
  // Second rejection pass: deep creases no longer drag the estimate towards their own shade
  const smooth = weightedBlur(px, withoutCreases(px, pass, soft), w, h, rad, 2, pass);
  const base = weightedBlur(px, soft, w, h, 1, 2, px);
  for (let i = 0; i < size; i++) soft[i] *= spatial[i];
  const s = 1 - Math.pow(1 - clamp(strength, 0.1, 1), 1.6);
  // The user painted here on purpose, so accept deeper creases than the automatic pass does
  compositeField(rgba, width, height, { w, h, mask: soft, base, smooth }, s, tolerance * 1.4);
}

/**
 * Healing brush: copies real texture from the best matching clean patch nearby and shifts its
 * colour so it meets the surrounding skin exactly on the rim (no flat disc, no visible seam).
 */
export function healStrokeRegion(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  pts: Pt[],
  r: number,
  strength: number
): void {
  const dabs: Pt[] = [];
  for (const p of pts) {
    const last = dabs[dabs.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= Math.max(2, r * 0.55)) dabs.push(p);
  }

  const N = 32;
  const GRID = 16;
  const rimR = r * 1.06 + 1;
  const avgR = Math.min(4, Math.max(1, Math.round(r * 0.08)));
  const cos = Array.from({ length: N }, (_, i) => Math.cos((i / N) * Math.PI * 2));
  const sin = Array.from({ length: N }, (_, i) => Math.sin((i / N) * Math.PI * 2));

  const sampleAvg = (x: number, y: number, out: Float32Array, o: number): boolean => {
    const cx = Math.round(x);
    const cy = Math.round(y);
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) return false;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let n = 0;
    for (let yy = Math.max(0, cy - avgR); yy <= Math.min(h - 1, cy + avgR); yy++) {
      for (let xx = Math.max(0, cx - avgR); xx <= Math.min(w - 1, cx + avgR); xx++) {
        const i = (yy * w + xx) * 4;
        sr += data[i];
        sg += data[i + 1];
        sb += data[i + 2];
        n++;
      }
    }
    out[o] = sr / n;
    out[o + 1] = sg / n;
    out[o + 2] = sb / n;
    return true;
  };

  for (let di = 0; di < dabs.length; di++) {
    const cx = Math.round(dabs[di].x);
    const cy = Math.round(dabs[di].y);

    // 1) Rim colours; hair, shadows and not-yet-healed parts of the stroke barely count
    const rim = new Float32Array(N * 3);
    const weight = new Float32Array(N);
    const lums: number[] = [];
    for (let i = 0; i < N; i++) {
      const x = cx + cos[i] * rimR;
      const y = cy + sin[i] * rimR;
      if (!sampleAvg(x, y, rim, i * 3)) continue;
      weight[i] = 1;
      for (let k = di + 1; k < Math.min(dabs.length, di + 7); k++) {
        if (Math.hypot(x - dabs[k].x, y - dabs[k].y) < r * 0.9) weight[i] = 0.02;
      }
      if (weight[i] === 1) lums.push(lumOf(rim[i * 3], rim[i * 3 + 1], rim[i * 3 + 2]));
    }
    if (lums.length < 5) continue;
    const med = median(lums);
    const mad = median(lums.map((v) => Math.abs(v - med)));
    for (let i = 0; i < N; i++) {
      if (weight[i] === 0) continue;
      const q = (lumOf(rim[i * 3], rim[i * 3 + 1], rim[i * 3 + 2]) - med) / (mad * 3 + 6);
      weight[i] /= 1 + q * q * q * q;
    }

    // 2) Best clean source patch
    let best: { ox: number; oy: number; diff: Float32Array } | null = null;
    let bestCost = 40; // worse than this: plain rim interpolation is safer
    const cand = new Float32Array(N * 3);
    const gridStep = Math.max(1, Math.floor(r / 7));
    const reach = Math.ceil(rimR);
    for (const f of [2.15, 2.75, 3.5]) {
      for (let a = 0; a < 16; a++) {
        const ang = ((a + (f === 2.75 ? 0.5 : 0)) / 16) * Math.PI * 2;
        const ox = Math.round(Math.cos(ang) * r * f);
        const oy = Math.round(Math.sin(ang) * r * f);
        const sx = cx + ox;
        const sy = cy + oy;
        if (sx - reach < 0 || sy - reach < 0 || sx + reach >= w || sy + reach >= h) continue;
        let blocked = false;
        for (let k = di + 1; k < dabs.length && !blocked; k++) {
          blocked = Math.hypot(sx - dabs[k].x, sy - dabs[k].y) < r * 1.8;
        }
        if (blocked) continue;

        const diff = new Float32Array(N * 3);
        const mean = [0, 0, 0];
        let ws = 0;
        for (let i = 0; i < N; i++) {
          if (weight[i] === 0) continue;
          sampleAvg(sx + cos[i] * rimR, sy + sin[i] * rimR, cand, i * 3);
          for (let c = 0; c < 3; c++) {
            diff[i * 3 + c] = rim[i * 3 + c] - cand[i * 3 + c];
            mean[c] += diff[i * 3 + c] * weight[i];
          }
          ws += weight[i];
        }
        let variance = 0;
        for (let c = 0; c < 3; c++) {
          mean[c] /= ws;
          for (let i = 0; i < N; i++) variance += weight[i] * (diff[i * 3 + c] - mean[c]) ** 2;
        }
        variance /= ws * 3;

        let n = 0;
        let sum = 0;
        let sq = 0;
        let lo = 255;
        let hi = 0;
        for (let yy = -r; yy <= r; yy += gridStep) {
          for (let xx = -r; xx <= r; xx += gridStep) {
            if (xx * xx + yy * yy > r * r) continue;
            const i = (Math.round(sy + yy) * w + Math.round(sx + xx)) * 4;
            const l = lumOf(data[i], data[i + 1], data[i + 2]);
            sum += l;
            sq += l * l;
            n++;
            if (l < lo) lo = l;
            if (l > hi) hi = l;
          }
        }
        const m = sum / n;
        const std = Math.sqrt(Math.max(0, sq / n - m * m));
        const cost =
          Math.sqrt(variance) * 1.1 +
          Math.hypot(mean[0], mean[1], mean[2]) * 0.3 +
          std * 0.6 +
          Math.max(m - lo, hi - m) * 0.2 +
          f * 0.6;
        if (cost < bestCost) {
          bestCost = cost;
          best = { ox, oy, diff };
        }
      }
    }

    // 3) Smooth colour correction inside the disc, interpolated from the rim (coarse grid)
    const values = best ? best.diff : rim;
    const G = GRID + 1;
    const corr = new Float32Array(G * G * 3);
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        const x = ((gx / GRID) * 2 - 1) * r;
        const y = ((gy / GRID) * 2 - 1) * r;
        let ws = 0;
        const o = (gy * G + gx) * 3;
        for (let i = 0; i < N; i++) {
          if (weight[i] === 0) continue;
          const d2 = (x - cos[i] * rimR) ** 2 + (y - sin[i] * rimR) ** 2 + r * r * 0.02;
          const k = weight[i] / (d2 * Math.sqrt(d2));
          ws += k;
          for (let c = 0; c < 3; c++) corr[o + c] += values[i * 3 + c] * k;
        }
        for (let c = 0; c < 3; c++) corr[o + c] /= ws;
      }
    }

    const top = Math.max(0, Math.ceil(cy - r));
    const bottom = Math.min(h - 1, Math.floor(cy + r));
    const left = Math.max(0, Math.ceil(cx - r));
    const right = Math.min(w - 1, Math.floor(cx + r));
    for (let y = top; y <= bottom; y++) {
      const gyf = ((y - cy) / r + 1) * 0.5 * GRID;
      const gy = Math.min(GRID - 1, Math.floor(gyf));
      const ty = gyf - gy;
      for (let x = left; x <= right; x++) {
        const d = Math.hypot(x - cx, y - cy) / r;
        if (d > 1) continue;
        const alpha = strength * (1 - smooth01((d - 0.72) / 0.28));
        if (alpha <= 0.003) continue;
        const gxf = ((x - cx) / r + 1) * 0.5 * GRID;
        const gx = Math.min(GRID - 1, Math.floor(gxf));
        const tx = gxf - gx;
        const o = (gy * G + gx) * 3;
        const i = (y * w + x) * 4;
        const si = best ? ((y + best.oy) * w + x + best.ox) * 4 : -1;
        for (let c = 0; c < 3; c++) {
          const m =
            (corr[o + c] * (1 - tx) + corr[o + 3 + c] * tx) * (1 - ty) +
            (corr[o + G * 3 + c] * (1 - tx) + corr[o + G * 3 + 3 + c] * tx) * ty;
          const target = clamp(si >= 0 ? data[si + c] + m : m, 0, 255);
          data[i + c] = data[i + c] + (target - data[i + c]) * alpha;
        }
      }
    }
  }
}

export interface BodySpotOptions {
  sensitivity?: number; // 0..100
  maxSpots?: number;
  aiMask?: PersonMask; // from the segmentation model, aligned with the photo
}

/**
 * Finds small moles, marks and scabs on arms, legs, neck and shoulders.
 * Skin is matched to the person's own face colour, and spot size is limited relative to the face
 * so anatomy (nipples, navel), nails, buttons and jewellery are left alone. Without a detected
 * face nothing is returned: an unrecognised profile could otherwise lose a nostril or an eye.
 */
export function detectBodySpotsInRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  faces: DetectedFaceZone[],
  options: BodySpotOptions = {}
): DetectedAutoSpot[] {
  if (w < 48 || h < 48 || faces.length === 0) return [];
  const sensitivity = clamp(options.sensitivity ?? 55, 0, 100);
  const maxSpots = options.maxSpots ?? 60;
  const threshold = 22 - sensitivity * 0.16;
  const size = w * h;

  // Each person's skin colour, measured on the face
  const tones: Array<{ cb: number; cr: number; lum: number }> = [];
  for (const f of faces) {
    const cbs: number[] = [];
    const crs: number[] = [];
    const ls: number[] = [];
    const x0 = Math.max(0, Math.floor((f.x - f.rx * 0.6) * w));
    const x1 = Math.min(w - 1, Math.ceil((f.x + f.rx * 0.6) * w));
    const y0 = Math.max(0, Math.floor((f.y - f.ry * 0.5) * h));
    const y1 = Math.min(h - 1, Math.ceil((f.y + f.ry * 0.6) * h));
    const step = Math.max(1, Math.floor((x1 - x0) / 40));
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        const i = (y * w + x) * 4;
        const r = rgba[i];
        const g = rgba[i + 1];
        const b = rgba[i + 2];
        if (!isSkinToneRgb(r, g, b)) continue;
        cbs.push(128 - 0.168736 * r - 0.331264 * g + 0.5 * b);
        crs.push(128 + 0.5 * r - 0.418688 * g - 0.081312 * b);
        ls.push(lumOf(r, g, b));
      }
    }
    if (ls.length < 30) continue;
    // Shadow, midtone and highlight samples: lit skin is far paler than the same skin in shade
    const order = ls.map((_, k) => k).sort((p, q) => ls[p] - ls[q]);
    for (const [from, to] of [[0.1, 0.4], [0.4, 0.75], [0.75, 0.97]]) {
      const part = order.slice(Math.floor(order.length * from), Math.ceil(order.length * to));
      tones.push({
        cb: median(part.map((k) => cbs[k])),
        cr: median(part.map((k) => crs[k])),
        lum: median(part.map((k) => ls[k])),
      });
    }
  }
  if (tones.length === 0) return [];

  // Skin map on a small copy: start from face-coloured skin, then follow continuous skin into
  // brighter or darker light. Backdrop and anything out of the person's reach is excluded.
  const cellScale = Math.min(1, FIELD_MAX_DIM / Math.max(w, h));
  const cw = Math.max(8, Math.round(w * cellScale));
  const ch = Math.max(8, Math.round(h * cellScale));
  const cells = cw * ch;
  const px = downsample(rgba, w, h, cw, ch);
  const backdrop = computeBackdropField(rgba, w, h, 36, faces);
  const cLum = new Float32Array(cells);
  const cCb = new Float32Array(cells);
  const cCr = new Float32Array(cells);
  const skinCells = new Uint8Array(cells);
  const allowed = new Uint8Array(cells);
  const queue = new Int32Array(cells);
  let tail = 0;
  for (let i = 0; i < cells; i++) {
    const r = px[0][i];
    const g = px[1][i];
    const b = px[2][i];
    const l = lumOf(r, g, b);
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    cLum[i] = l;
    cCb[i] = cb;
    cCr[i] = cr;
    const ai = options.aiMask;
    if (ai) {
      const mx = Math.min(ai.width - 1, Math.floor((((i % cw) + 0.5) / cw) * ai.width));
      const my = Math.min(ai.height - 1, Math.floor(((Math.floor(i / cw) + 0.5) / ch) * ai.height));
      const at = (my * ai.width + mx) * 4;
      if (ai.data[at + 1] > 170 && ai.data[at + 2] < 40) continue; // clothes: never patch
      if (ai.data[at + 2] > 180) {
        // The model is sure this is body skin, even in deep shade or odd light
        allowed[i] = 1;
        skinCells[i] = 1;
        queue[tail++] = i;
        continue;
      }
    }
    if (backdrop && backdrop.mask[i] > 0.2) continue;
    if (!isSkinToneRgb(r, g, b) || r - g < 8) continue;
    // Skin only turns paler where it is also brighter; beige fabric and furniture do not follow this
    const plausible = tones.some((t) => {
      const lit = Math.max(0, l - t.lum);
      return (
        cr > t.cr - 9 - lit * 0.22 && cr < t.cr + 9 && cb > t.cb - 9 && cb < t.cb + 9 + lit * 0.18
      );
    });
    if (!plausible) continue;
    const nx = ((i % cw) + 0.5) / cw;
    const ny = (Math.floor(i / cw) + 0.5) / ch;
    const reachable = faces.some((f) => {
      const dx = Math.abs(nx - f.x) / f.rx;
      const dy = (ny - f.y) / f.ry;
      return dx < 7 && dy > -4 && dy < 14;
    });
    if (!reachable) continue;
    allowed[i] = 1;
    const seed = tones.some(
      (t) => Math.abs(cb - t.cb) <= 11 && Math.abs(cr - t.cr) <= 11 && l > t.lum * 0.6 && l < t.lum * 1.4
    );
    if (seed) {
      skinCells[i] = 1;
      queue[tail++] = i;
    }
  }
  for (let head = 0; head < tail; head++) {
    const cur = queue[head];
    const x = cur % cw;
    for (let k = 0; k < 4; k++) {
      const nb = k === 0 ? cur - 1 : k === 1 ? cur + 1 : k === 2 ? cur - cw : cur + cw;
      if ((k === 0 && x === 0) || (k === 1 && x === cw - 1) || nb < 0 || nb >= cells) continue;
      if (skinCells[nb] || !allowed[nb]) continue;
      if (Math.abs(cLum[nb] - cLum[cur]) > 16) continue;
      if (Math.abs(cCb[nb] - cCb[cur]) > 5 || Math.abs(cCr[nb] - cCr[cur]) > 5) continue;
      skinCells[nb] = 1;
      queue[tail++] = nb;
    }
  }
  // The rim of a mole blends with skin on the small copy: close such pinholes
  const grown = skinCells.slice();
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const i = y * cw + x;
      if (grown[i]) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += grown[i + dy * cw + dx];
      if (n >= 3) skinCells[i] = 1;
    }
  }

  // Integral images: constant-time box means at every scale
  const W = w + 1;
  const lum = new Float32Array(size);
  const red = new Float32Array(size);
  const iLum = new Float64Array(W * (h + 1));
  const iRed = new Float64Array(W * (h + 1));
  const iSkin = new Uint32Array(W * (h + 1));
  const skin = new Uint8Array(size);
  const cellX = Int32Array.from({ length: w }, (_, x) => Math.min(cw - 1, Math.floor((x * cw) / w)));
  for (let y = 0; y < h; y++) {
    const cellRow = Math.min(ch - 1, Math.floor((y * ch) / h)) * cw;
    let sl = 0;
    let sr = 0;
    let ss = 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const r = rgba[p * 4];
      const g = rgba[p * 4 + 1];
      const b = rgba[p * 4 + 2];
      const l = lumOf(r, g, b);
      lum[p] = l;
      red[p] = r - g;
      if (skinCells[cellRow + cellX[x]] && isSkinToneRgb(r, g, b)) skin[p] = 1;
      sl += l;
      sr += r - g;
      ss += skin[p];
      const q = (y + 1) * W + x + 1;
      iLum[q] = iLum[q - W] + sl;
      iRed[q] = iRed[q - W] + sr;
      iSkin[q] = iSkin[q - W] + ss;
    }
  }
  const box = (I: Float64Array | Uint32Array, x: number, y: number, r: number) =>
    I[(y + r + 1) * W + x + r + 1] - I[(y - r) * W + x + r + 1] - I[(y + r + 1) * W + x - r] + I[(y - r) * W + x - r];

  const biggestFace = Math.max(...faces.map((f) => f.rx * w));
  const maxRadiusFor = (facePx: number) => Math.max(1.3, facePx * 0.06);
  const topR = maxRadiusFor(biggestFace);
  const scales = [1, 2, 3, 4, 6, 8, 11, 15].filter((s, i) => i === 0 || s <= topR * 1.2);
  const inFace = (nx: number, ny: number) =>
    faces.some((f) => inOval(nx, ny, f.x, f.y, f.rx * 1.12, f.ry * 1.15));

  // Multi-scale centre-vs-surround response on skin
  const score = new Float32Array(size);
  const margin = scales[scales.length - 1] * 2 + 3;
  for (const r of scales) {
    const inner = r + 1;
    const outer = r * 2 + 2;
    const nC = (2 * r + 1) ** 2;
    const nI = (2 * inner + 1) ** 2;
    const nO = (2 * outer + 1) ** 2;
    const nR = nO - nI;
    for (let y = margin; y < h - margin; y++) {
      for (let x = margin; x < w - margin; x++) {
        if (box(iSkin, x, y, outer) - box(iSkin, x, y, inner) < nR * 0.9) continue;
        const dark = (box(iLum, x, y, outer) - box(iLum, x, y, inner)) / nR - box(iLum, x, y, r) / nC;
        if (dark < 1) continue;
        const redder = box(iRed, x, y, r) / nC - (box(iRed, x, y, outer) - box(iRed, x, y, inner)) / nR;
        const s = dark + Math.max(0, redder) * 0.6;
        const p = y * w + x;
        if (s > threshold && s > score[p]) score[p] = s;
      }
    }
  }

  const peaks: number[] = [];
  for (let y = margin; y < h - margin; y++) {
    for (let x = margin; x < w - margin; x++) {
      const p = y * w + x;
      const s = score[p];
      if (s <= 0 || inFace(x / w, y / h)) continue;
      let peak = true;
      for (let dy = -2; dy <= 2 && peak; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (score[p + dy * w + dx] > s) {
            peak = false;
            break;
          }
        }
      }
      if (peak) peaks.push(p);
    }
  }
  peaks.sort((a, b) => score[b] - score[a]);

  const maxDim = Math.max(w, h);
  const picked: DetectedAutoSpot[] = [];
  for (const peak of peaks.slice(0, 1500)) {
    if (picked.length >= maxSpots) break;
    const cx = peak % w;
    const cy = (peak - cx) / w;
    if (picked.some((q) => Math.hypot(q.x * w - cx, q.y * h - cy) < q.radius * maxDim * 1.3)) continue;

    let facePx = biggestFace;
    let nearest = Infinity;
    for (const f of faces) {
      const d = Math.hypot((f.x - cx / w) * w, (f.y - cy / h) * h);
      if (d < nearest) {
        nearest = d;
        facePx = f.rx * w;
      }
    }
    const maxR = maxRadiusFor(facePx);
    const limit = Math.ceil(maxR * 2 + 2);
    if (cx - limit < 0 || cy - limit < 0 || cx + limit >= w || cy + limit >= h) continue;

    // Shape: grow the mark itself; folds, hair and outlines run on past the limit
    const far = Math.min(Math.ceil(limit * 1.5), cx, cy, w - 1 - cx, h - 1 - cy);
    const mids: number[] = [];
    const reds: number[] = [];
    let cc = 0;
    let ss = 0;
    let cs = 0;
    let dc = 0;
    let ds = 0;
    for (let a = 0; a < 12; a++) {
      const c = Math.cos((a / 12) * Math.PI);
      const s = Math.sin((a / 12) * Math.PI);
      const ox = Math.round(c * far);
      const oy = Math.round(s * far);
      const p1 = (cy + oy) * w + cx + ox;
      const p2 = (cy - oy) * w + cx - ox;
      if (!skin[p1] || !skin[p2]) continue;
      mids.push((lum[p1] + lum[p2]) / 2);
      reds.push((red[p1] + red[p2]) / 2);
      const slope = (lum[p1] - lum[p2]) / (2 * far);
      cc += c * c;
      ss += s * s;
      cs += c * s;
      dc += slope * c;
      ds += slope * s;
    }
    if (mids.length < 6) continue;
    const refL = median(mids);
    const refRed = median(reds);
    const det = cc * ss - cs * cs;
    const gx = det > 0.5 ? (dc * ss - ds * cs) / det : 0;
    const gy = det > 0.5 ? (ds * cc - dc * cs) / det : 0;
    const shade = (x: number, y: number) => refL + gx * (x - cx) + gy * (y - cy);
    const dev = (q: number) => {
      const x = q % w;
      return shade(x, (q - x) / w) - lum[q] + Math.max(0, red[q] - refRed) * 0.6;
    };
    let start = peak;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const q = peak + dy * w + dx;
        if (dev(q) > dev(start)) start = q;
      }
    }
    const contrast = dev(start);
    // Real marks stand out relative to the skin tone; faint weave or grain does not
    if (contrast < Math.max(threshold, refL * (0.28 - sensitivity * 0.0015))) continue;

    const seen = new Set<number>([start]);
    const list = [start];
    let minX = cx;
    let maxX = cx;
    let minY = cy;
    let maxY = cy;
    let open = false;
    for (let k = 0; k < list.length && !open; k++) {
      const q = list[k];
      const x = q % w;
      const y = (q - x) / w;
      if (Math.abs(x - cx) >= limit || Math.abs(y - cy) >= limit) {
        open = true;
        break;
      }
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (const nb of [q - 1, q + 1, q - w, q + w]) {
        if (!seen.has(nb) && dev(nb) > contrast * 0.42) {
          seen.add(nb);
          list.push(nb);
        }
      }
    }
    if (open) continue;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (Math.sqrt(list.length / Math.PI) > maxR) continue;
    if ((Math.max(bw, bh) + 1) / (Math.min(bw, bh) + 1) > 2) continue;
    if (list.length < bw * bh * 0.5) continue;

    // Surroundings must be even, clean skin
    const mx = (minX + maxX) / 2;
    const my = (minY + maxY) / 2;
    const half = Math.max(bw, bh) / 2;
    const ringR = half * 1.6 + 2;
    let clean = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const x = clamp(Math.round(mx + Math.cos(ang) * ringR), 1, w - 2);
      const y = clamp(Math.round(my + Math.sin(ang) * ringR), 1, h - 2);
      if (skin[y * w + x]) clean++;
      const l = box(iLum, x, y, 1) / 9 - shade(x, y);
      if (l < lo) lo = l;
      if (l > hi) hi = l;
    }
    if (clean < 15 || hi - lo > Math.max(8, contrast * 0.8)) continue;

    picked.push({
      x: (mx + 0.5) / w,
      y: (my + 0.5) / h,
      radius: Math.max(3, (half + 1) / 0.72) / maxDim,
      kind: 'skin',
      score: score[peak],
    });
  }
  return picked;
}
