import type { DetectedFaceZone } from '../types/studio';

/**
 * Turn Face Mesh landmarks (source pixels) into a face zone, measured along the
 * head's own axes so a tilted or lying face is still covered tightly.
 */
export function zoneFromMesh(
  points: { x: number; y: number }[],
  srcW: number,
  srcH: number,
  score: number
): DetectedFaceZone {
  const mid = (a: number, b: number) => ({
    x: (points[a].x + points[b].x) / 2,
    y: (points[a].y + points[b].y) / 2,
  });
  const norm = (p: { x: number; y: number }) => ({
    x: Math.max(0, Math.min(1, p.x / srcW)),
    y: Math.max(0, Math.min(1, p.y / srcH)),
  });
  const rightEye = mid(33, 133);
  const leftEye = mid(263, 362);
  const angle = Math.atan2(leftEye.y - rightEye.y, leftEye.x - rightEye.x);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of points) {
    const u = p.x * cos + p.y * sin;
    const v = -p.x * sin + p.y * cos;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const w = u1 - u0;
  const h = v1 - v0;
  const u = (u0 + u1) / 2;
  const v = (v0 + v1) / 2 - h * 0.03; // a little extra forehead
  const center = norm({ x: u * cos - v * sin, y: u * sin + v * cos });

  return {
    ...center,
    rx: Math.max(0.032, Math.min(0.46, (w * 0.55) / srcW)),
    ry: Math.max(0.036, Math.min(0.46, (h * 0.57) / srcH)),
    score,
    rightEye: norm(rightEye),
    leftEye: norm(leftEye),
    nose: norm(points[1]),
    mouth: norm(mid(13, 14)),
    tiltRad: Math.abs(angle) > 0.04 ? angle : undefined,
  };
}
