import assert from 'node:assert/strict';
import test from 'node:test';
import { holeRadius, planInpaintWindows } from './inpaintPlan.ts';

const dot = (id: string, x: number, y: number, r = 6) => ({ id, points: [{ x, y }], r });

test('nearby spots share one window, far spots get their own', () => {
  const wins = planInpaintWindows([dot('a', 500, 500), dot('b', 530, 520), dot('c', 1500, 900)], 2000, 1400);
  assert.equal(wins.length, 2);
  assert.deepEqual(wins[0].strokes.map((s) => s.id), ['a', 'b']);
  assert.deepEqual(wins[1].strokes.map((s) => s.id), ['c']);
});

test('windows stay inside the image and contain the whole hole with context', () => {
  const wins = planInpaintWindows([dot('edge', 5, 5, 10), { id: 'line', points: [{ x: 300, y: 600 }, { x: 900, y: 640 }], r: 20 }], 1200, 800);
  for (const w of wins) {
    assert.ok(w.x >= 0 && w.y >= 0 && w.x + w.w <= 1200 && w.y + w.h <= 800);
    for (const s of w.strokes) {
      const pad = holeRadius(s.r);
      for (const p of s.points) {
        assert.ok(Math.max(0, p.x - pad) >= w.x && Math.min(1200, p.x + pad) <= w.x + w.w + 1);
        assert.ok(Math.max(0, p.y - pad) >= w.y && Math.min(800, p.y + pad) <= w.y + w.h + 1);
      }
    }
  }
  const line = wins.find((w) => w.strokes[0].id === 'line')!;
  assert.ok(line.w > 600 * 1.5, 'long strokes get a wide context window');
});

test('every stroke is planned exactly once', () => {
  const strokes = Array.from({ length: 60 }, (_, i) => dot(`s${i}`, 40 + (i % 10) * 37, 40 + Math.floor(i / 10) * 41, 4));
  const wins = planInpaintWindows(strokes, 600, 400);
  const ids = wins.flatMap((w) => w.strokes.map((s) => s.id)).sort();
  assert.deepEqual(ids, strokes.map((s) => s.id).sort());
  assert.ok(wins.length < 30, 'clusters of spots are batched');
});
