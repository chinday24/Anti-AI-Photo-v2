import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expandAndFilterFaceZones } from '../services/faceDetector';
import { acceptFace, hasFaceLayout, mergeCandidates, toFaceZone, type RawFace } from './faceGeometry';

const face = (over: Partial<RawFace> = {}, mouthY = 160): RawFace => ({
  x: 50, y: 50, w: 100, h: 130, score: 0.8,
  points: [{ x: 75, y: 100 }, { x: 125, y: 100 }, { x: 100, y: 130 }, { x: 80, y: mouthY }, { x: 120, y: mouthY }],
  ...over,
});

test('both models must agree; upside-down landmarks are refused', () => {
  assert.equal(acceptFace(0.93, 0.92), true); // child
  assert.equal(acceptFace(0.86, 0.77), false); // toy figurine
  assert.equal(acceptFace(0.9, 0.4), false); // lettering
  assert.equal(acceptFace(0.92, 0.65), true); // turned face
  assert.equal(hasFaceLayout(face()), true);
  assert.equal(hasFaceLayout(face({}, 60)), false);
});

test('overlapping boxes merge, separate faces stay', () => {
  assert.equal(mergeCandidates([face(), face({ x: 55, score: 0.5 }), face({ x: 400 })]).length, 2);
});

test('the people setting is a maximum, never a quota', () => {
  const one = [toFaceZone(face(), 1000, 1000)];
  assert.equal(expandAndFilterFaceZones(one, 6).length, 1);
  assert.equal(expandAndFilterFaceZones([], 6).length, 0);
  assert.equal(expandAndFilterFaceZones([...one, ...one, ...one], 2).length, 2);
});

test('zone covers eyes and mouth', () => {
  const z = expandAndFilterFaceZones([toFaceZone(face(), 1000, 1000)], 1)[0];
  for (const p of [z.rightEye!, z.leftEye!, z.mouth!]) {
    assert.ok(((p.x - z.x) / z.rx) ** 2 + ((p.y - z.y) / z.ry) ** 2 < 1);
  }
});
