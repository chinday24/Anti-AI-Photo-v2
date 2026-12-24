/**
 * Fast guided filter on luminance: flattens soft shading (cloth creases) while
 * keeping strong edges (print, lettering, hair, props). Coefficients are computed
 * on a small copy, so it stays quick and light even on 24MP photos.
 */
const WORK_EDGE = 720;

function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const run = (from: Float32Array, to: Float32Array, lines: number, len: number, step: number, line: number) => {
    for (let l = 0; l < lines; l++) {
      const base = l * line;
      let sum = 0;
      let n = 0;
      for (let i = 0; i <= Math.min(r, len - 1); i++) {
        sum += from[base + i * step];
        n++;
      }
      for (let i = 0; i < len; i++) {
        to[base + i * step] = sum / n;
        const add = i + r + 1;
        const drop = i - r;
        if (add < len) {
          sum += from[base + add * step];
          n++;
        }
        if (drop >= 0) {
          sum -= from[base + drop * step];
          n--;
        }
      }
    }
  };
  run(src, tmp, h, w, 1, w);
  run(tmp, out, w, h, w, 1);
  return out;
}

export interface GuidedLumaGrid {
  sw: number;
  sh: number;
  /** smoothed = lerp(ma) * luma + lerp(mb), bilinear on the sw x sh grid */
  ma: Float32Array;
  mb: Float32Array;
}

/** Returns a function giving the smoothed luminance at full-size pixel (x, y). */
export function guidedLumaSmoother(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  radiusFrac: number,
  eps: number
): (x: number, y: number, luma: number) => number {
  const { sw, sh, ma, mb } = guidedLumaGrid(rgba, w, h, radiusFrac, eps);
  return (x, y, luma) => {
    const gx = Math.max(0, Math.min(sw - 1.001, ((x + 0.5) * sw) / w - 0.5));
    const gy = Math.max(0, Math.min(sh - 1.001, ((y + 0.5) * sh) / h - 0.5));
    const x0 = gx | 0;
    const y0 = gy | 0;
    const tx = gx - x0;
    const ty = gy - y0;
    const p = y0 * sw + x0;
    const lerp = (m: Float32Array) =>
      (m[p] * (1 - tx) + m[p + 1] * tx) * (1 - ty) +
      (m[p + sw] * (1 - tx) + m[p + sw + 1] * tx) * ty;
    return lerp(ma) * luma + lerp(mb);
  };
}

/** Raw guided-filter coefficients, for callers that walk every pixel themselves. */
export function guidedLumaGrid(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  radiusFrac: number,
  eps: number
): GuidedLumaGrid {
  const scale = Math.min(1, WORK_EDGE / Math.max(w, h));
  const sw = Math.max(2, Math.round(w * scale));
  const sh = Math.max(2, Math.round(h * scale));
  const small = new Float32Array(sw * sh);
  const sq = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const fy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / sh));
    for (let x = 0; x < sw; x++) {
      const i = (fy * w + Math.min(w - 1, Math.floor(((x + 0.5) * w) / sw))) * 4;
      const l = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      small[y * sw + x] = l;
      sq[y * sw + x] = l * l;
    }
  }
  const r = Math.max(2, Math.round(Math.max(sw, sh) * radiusFrac));
  const mean = boxMean(small, sw, sh, r);
  const meanSq = boxMean(sq, sw, sh, r);
  const a = new Float32Array(sw * sh);
  const b = new Float32Array(sw * sh);
  for (let p = 0; p < a.length; p++) {
    const variance = Math.max(0, meanSq[p] - mean[p] * mean[p]);
    a[p] = variance / (variance + eps);
    b[p] = mean[p] * (1 - a[p]);
  }
  const ma = boxMean(a, sw, sh, r);
  const mb = boxMean(b, sw, sh, r);
  return { sw, sh, ma, mb };
}
