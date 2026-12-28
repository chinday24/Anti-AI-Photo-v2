import type { DetectedFaceZone } from '../types/studio';

/** Pure rules that decide whether a candidate really is a face. All distances are in pixels. */

type Pt = { x: number; y: number };

/** An unconfirmed candidate (strong profile, very tiny) survives only above this score. */
export const UNCONFIRMED_MIN_SCORE = 0.85;
/** Used only when Face Mesh cannot be loaded at all. */
export const NO_MESH_MIN_SCORE = 0.6;

/**
 * Eyes, nose and mouth must be laid out like a face, measured along the head's own
 * axes (so tilted, lying and upside-down heads pass too).
 */
export function hasFaceAnatomy(
  k: { rightEye?: Pt; leftEye?: Pt; nose?: Pt; mouth?: Pt },
  faceWidth: number,
  faceHeight: number
): boolean {
  const { rightEye, leftEye, nose, mouth } = k;
  if (!rightEye || !leftEye || !nose || !mouth) return false;
  const size = Math.max(faceWidth, faceHeight);
  const dx = leftEye.x - rightEye.x;
  const dy = leftEye.y - rightEye.y;
  const eyeDist = Math.hypot(dx, dy);
  if (size <= 0 || eyeDist < size * 0.08 || eyeDist > size * 0.85) return false;
  const ex = (leftEye.x + rightEye.x) / 2;
  const ey = (leftEye.y + rightEye.y) / 2;
  const mx = mouth.x - ex;
  const my = mouth.y - ey;
  const eyeMouth = Math.hypot(mx, my);
  if (eyeMouth < size * 0.12 || eyeMouth > size * 0.85) return false;
  // The mouth sits across the eye line, not beside the eyes
  if (Math.abs(mx * dx + my * dy) / (eyeMouth * eyeDist) > 0.6) return false;
  // The nose lies between the eye line and the mouth
  const t = ((nose.x - ex) * mx + (nose.y - ey) * my) / (eyeMouth * eyeMouth);
  return t > 0.05 && t < 0.98;
}

const toPixels = (p: Pt | undefined, w: number, h: number) => p && { x: p.x * w, y: p.y * h };

/** Face Mesh result must have face proportions and describe the same face as the candidate. */
export function meshMatchesCandidate(
  mesh: DetectedFaceZone,
  cand: DetectedFaceZone,
  srcW: number,
  srcH: number
): boolean {
  const ratio = Math.max(mesh.rx * srcW, mesh.ry * srcH) / Math.max(cand.rx * srcW, cand.ry * srcH);
  if (ratio < 0.45 || ratio > 1.7) return false;
  const dx = (mesh.x - cand.x) / Math.max(0.01, cand.rx);
  const dy = (mesh.y - cand.y) / Math.max(0.01, cand.ry);
  if (dx * dx + dy * dy >= 0.72) return false;
  return hasFaceAnatomy(
    {
      rightEye: toPixels(mesh.rightEye, srcW, srcH),
      leftEye: toPixels(mesh.leftEye, srcW, srcH),
      nose: toPixels(mesh.nose, srcW, srcH),
      mouth: toPixels(mesh.mouth, srcW, srcH),
    },
    mesh.rx * srcW * 2,
    mesh.ry * srcH * 2
  );
}

/** Verified faces first, then detector confidence; size only breaks near-ties. */
export function rankFaces<T extends DetectedFaceZone & { verified?: boolean }>(zones: T[]): T[] {
  const bucket = (z: T) => Math.round((z.score ?? 0) * 20);
  return [...zones].sort(
    (a, b) =>
      Number(Boolean(b.verified)) - Number(Boolean(a.verified)) ||
      bucket(b) - bucket(a) ||
      b.rx * b.ry - a.rx * a.ry
  );
}
