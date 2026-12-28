import type { DetectedFacePoint, DetectedFaceZone } from '../types/studio';

/** Pure maths behind face detection (no DOM, unit tested). Units are photo pixels. */
export const YUNET_SIZE = 640;

export interface RawFace {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  /** right eye, left eye, nose, right mouth corner, left mouth corner */
  points: DetectedFacePoint[];
  turn?: 0 | 90 | 180 | 270;
  filter?: string;
}

export function decodeYunet(
  out: Record<string, Float32Array>,
  minScore: number,
  size = YUNET_SIZE
): RawFace[] {
  const faces: RawFace[] = [];
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  for (const stride of [8, 16, 32]) {
    const cols = size / stride;
    const cls = out[`cls_${stride}`];
    const obj = out[`obj_${stride}`];
    const box = out[`bbox_${stride}`];
    const kps = out[`kps_${stride}`];
    for (let i = 0; i < cols * cols; i++) {
      const score = Math.sqrt(clamp(cls[i]) * clamp(obj[i]));
      if (score < minScore) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const w = Math.exp(box[i * 4 + 2]) * stride;
      const h = Math.exp(box[i * 4 + 3]) * stride;
      faces.push({
        x: (col + box[i * 4]) * stride - w / 2,
        y: (row + box[i * 4 + 1]) * stride - h / 2,
        w,
        h,
        score,
        points: [0, 1, 2, 3, 4].map((n) => ({
          x: (col + kps[i * 10 + 2 * n]) * stride,
          y: (row + kps[i * 10 + 2 * n + 1]) * stride,
        })),
      });
    }
  }
  return mergeCandidates(faces);
}

export function sameFace(a: RawFace, b: RawFace): boolean {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  const small = Math.min(a.w * a.h, b.w * b.h);
  const large = Math.max(a.w * a.h, b.w * b.h);
  if (inter / (small + large - inter) > 0.3) return true;
  // one box inside the other at a similar size
  return inter / small > 0.7 && small / large > 0.25;
}

/** Non-maximum suppression, most confident first. */
export function mergeCandidates(faces: RawFace[]): RawFace[] {
  const kept: RawFace[] = [];
  for (const f of [...faces].sort((a, b) => b.score - a.score)) {
    if (!kept.some((k) => sameFace(k, f))) kept.push(f);
  }
  return kept;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

/** Head axes: u along the eye line, v towards the chin. */
function measure(f: RawFace) {
  const [re, le, nose, rm, lm] = f.points;
  const iod = Math.max(1e-6, Math.hypot(le.x - re.x, le.y - re.y));
  const u = { x: (le.x - re.x) / iod, y: (le.y - re.y) / iod };
  const eyes = { x: (re.x + le.x) / 2, y: (re.y + le.y) / 2 };
  const mouth = { x: (rm.x + lm.x) / 2, y: (rm.y + lm.y) / 2 };
  return {
    iod,
    u,
    eyes,
    mouth,
    nose,
    eyeToMouth: ((mouth.y - eyes.y) * u.x - (mouth.x - eyes.x) * u.y) / iod,
    noseOffset: Math.abs((nose.x - eyes.x) * u.x + (nose.y - eyes.y) * u.y) / iod,
  };
}

/** Head roll in radians, from the eye line. */
export function rollAngle(f: RawFace): number {
  const { u } = measure(f);
  return Math.atan2(u.y, u.x);
}

/**
 * Both models must agree. A very sure detector (turned or partly hidden faces)
 * needs less support. Toys and lettering score high on at most one of them.
 */
export function acceptFace(detector: number, verifier: number): boolean {
  if (detector < 0.65) return false;
  return verifier >= 0.8 || (detector >= 0.9 && verifier >= 0.6);
}

/** Landmark sanity: the mouth must lie below the eye line. */
export function hasFaceLayout(f: RawFace): boolean {
  return measure(f).eyeToMouth > 0.2;
}

export function toFaceZone(f: RawFace, srcW: number, srcH: number): DetectedFaceZone {
  const m = measure(f);
  let angle = Math.atan2(m.u.y, m.u.x);
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle < -Math.PI / 2) angle += Math.PI;
  // Width / height in the head's own frame (the detector box is axis aligned)
  const lying = f.turn === 90 || f.turn === 270;
  const faceW = lying ? f.h : f.w;
  const faceH = lying ? f.w : f.h;
  const norm = (p: DetectedFacePoint) => ({
    x: Math.max(0, Math.min(1, p.x / srcW)),
    y: Math.max(0, Math.min(1, p.y / srcH)),
  });
  // Shift a little towards the forehead
  const centre = norm({
    x: f.x + f.w / 2 + m.u.y * faceH * 0.03,
    y: f.y + f.h / 2 - m.u.x * faceH * 0.03,
  });
  return {
    ...centre,
    rx: Math.min(0.46, (faceW * 0.42) / srcW),
    ry: Math.min(0.46, (faceH * 0.45) / srcH),
    score: f.score,
    rightEye: norm(f.points[0]),
    leftEye: norm(f.points[1]),
    nose: norm(m.nose),
    mouth: norm(m.mouth),
    tiltRad: Math.abs(angle) > 0.04 ? angle : undefined,
  };
}
