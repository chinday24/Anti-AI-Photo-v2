/**
 * Pure (DOM-free) planning for AI inpainting (LaMa, 512x512 input).
 * Strokes are grouped into windows: each window holds the holes plus enough clean
 * surroundings for the model to copy texture from, and nearby spots share one run.
 */

export interface PlanStroke {
  id: string;
  points: Array<{ x: number; y: number }>; // working-canvas pixels
  r: number; // brush radius, working-canvas pixels
}

export interface InpaintWindow {
  x: number;
  y: number;
  w: number;
  h: number;
  strokes: PlanStroke[];
}

const MIN_SIDE = 256;
const CONTEXT = 2.6; // window side vs hole size
const MAX_HOLE_SHARE = 0.3; // total hole area per window

/** Radius of the opaque part of the blend mask. */
export const alphaRadius = (r: number) => r * 1.12 + 1;
/** Soft edge width of the blend mask. */
export const featherOf = (r: number) => Math.max(1.5, r * 0.18);
/** Radius the model must repaint: covers the full soft edge so no ghost is left. */
export const holeRadius = (r: number) => alphaRadius(r) + featherOf(r) * 2 + 2;

function strokeBox(s: PlanStroke) {
  const pad = holeRadius(s.r);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s.points) {
    x0 = Math.min(x0, p.x - pad);
    y0 = Math.min(y0, p.y - pad);
    x1 = Math.max(x1, p.x + pad);
    y1 = Math.max(y1, p.y + pad);
  }
  return { x0, y0, x1, y1 };
}

/** Rough hole area: stroke length x width plus the round caps. */
function holeArea(s: PlanStroke): number {
  const hr = holeRadius(s.r);
  let len = 0;
  for (let i = 1; i < s.points.length; i++) {
    len += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
  }
  return len * hr * 2 + Math.PI * hr * hr;
}

export function planInpaintWindows(strokes: PlanStroke[], width: number, height: number): InpaintWindow[] {
  const boxes = strokes.map(strokeBox);
  const used = new Array<boolean>(strokes.length).fill(false);
  const windows: InpaintWindow[] = [];

  for (let i = 0; i < strokes.length; i++) {
    if (used[i] || strokes[i].points.length === 0) continue;
    const b = boxes[i];
    const side = Math.max(MIN_SIDE, Math.max(b.x1 - b.x0, b.y1 - b.y0) * CONTEXT);
    const w = Math.min(width, Math.ceil(side));
    const h = Math.min(height, Math.ceil(side));
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const x = Math.round(Math.max(0, Math.min(width - w, cx - w / 2)));
    const y = Math.round(Math.max(0, Math.min(height - h, cy - h / 2)));

    const members = [strokes[i]];
    used[i] = true;
    let holes = holeArea(strokes[i]);
    // Neighbours that sit well inside this window are repaired in the same run
    const mx = w * 0.12;
    const my = h * 0.12;
    for (let j = i + 1; j < strokes.length; j++) {
      if (used[j] || strokes[j].points.length === 0) continue;
      const o = boxes[j];
      if (o.x0 < x + mx || o.y0 < y + my || o.x1 > x + w - mx || o.y1 > y + h - my) continue;
      const a = holeArea(strokes[j]);
      if (holes + a > w * h * MAX_HOLE_SHARE) continue;
      holes += a;
      used[j] = true;
      members.push(strokes[j]);
    }
    windows.push({ x, y, w, h, strokes: members });
  }
  return windows;
}
