import test from 'node:test';
import assert from 'node:assert/strict';
import { hasFaceAnatomy, meshMatchesCandidate, rankFaces } from './faceGeometry.ts';

const face = { rightEye: { x: 35, y: 40 }, leftEye: { x: 65, y: 40 }, nose: { x: 50, y: 58 }, mouth: { x: 50, y: 75 } };
const rotate = (deg: number) =>
  Object.fromEntries(
    Object.entries(face).map(([k, p]) => {
      const a = (deg * Math.PI) / 180;
      return [k, { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }];
    })
  );

test('accepts upright, tilted, lying and upside-down faces', () => {
  for (const deg of [0, 30, 90, -90, 180]) assert.equal(hasFaceAnatomy(rotate(deg), 100, 110), true, `${deg}`);
});

test('rejects layouts that are not a face', () => {
  assert.equal(hasFaceAnatomy({ ...face, mouth: { x: 90, y: 40 } }, 100, 110), false);
  assert.equal(hasFaceAnatomy({ ...face, nose: { x: 50, y: 20 } }, 100, 110), false);
  assert.equal(hasFaceAnatomy({ ...face, leftEye: { x: 36, y: 40 } }, 100, 110), false);
  assert.equal(hasFaceAnatomy({ rightEye: face.rightEye }, 100, 110), false);
});

test('a mesh far from, or much smaller than, the candidate is refused', () => {
  const mesh = {
    x: 0.5, y: 0.5, rx: 0.1, ry: 0.08,
    rightEye: { x: 0.46, y: 0.47 }, leftEye: { x: 0.54, y: 0.47 },
    nose: { x: 0.5, y: 0.51 }, mouth: { x: 0.5, y: 0.54 },
  };
  assert.equal(meshMatchesCandidate(mesh, mesh, 1000, 1500), true);
  assert.equal(meshMatchesCandidate(mesh, { ...mesh, x: 0.8 }, 1000, 1500), false);
  assert.equal(meshMatchesCandidate(mesh, { ...mesh, rx: 0.4, ry: 0.3 }, 1000, 1500), false);
});

test('a verified face outranks a larger, unverified area', () => {
  const big = { x: 0, y: 0, rx: 0.3, ry: 0.3, score: 0.99 };
  const small = { x: 0, y: 0, rx: 0.05, ry: 0.05, score: 0.6, verified: true };
  assert.equal(rankFaces([big, small])[0], small);
});
