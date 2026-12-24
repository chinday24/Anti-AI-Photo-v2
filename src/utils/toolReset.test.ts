import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PhotoEditConfig, RetouchBrushTool } from '../types/studio';
import { clonePhotoEdit, hasActivePhotoEdit } from './photoEditLogic';
import { TOOL_KEYS, isToolActive, resetTool, restoreTool } from './toolReset';

const stroke = (id: string, tool: RetouchBrushTool) => ({
  id,
  tool,
  points: [{ x: 0.5, y: 0.5 }],
  radius: 0.02,
  strength: 1,
});

function everything(): PhotoEditConfig {
  const e = clonePhotoEdit(undefined);
  e.rotation = 90;
  e.color.exposure = 10;
  e.autoBackdropSmooth = true;
  e.autoLipEnabled = true;
  e.autoClothesSmooth = true;
  e.strokes = [
    stroke('a', 'spot_heal'),
    stroke('b', 'lip_tint'),
    stroke('c', 'ai_erase'),
    stroke('d', 'wrinkle_smooth'),
  ];
  return e;
}

test('nothing is active on an unedited photo', () => {
  for (const key of TOOL_KEYS) assert.equal(isToolActive(undefined, key), false);
});

test('resetting one tool leaves the other four', () => {
  for (const key of TOOL_KEYS) {
    const next = resetTool(everything(), key);
    for (const other of TOOL_KEYS) assert.equal(isToolActive(next, other), other !== key);
  }
});

test('resetting all tools leaves an unedited photo', () => {
  const next = TOOL_KEYS.reduce((e, key) => resetTool(e, key), everything());
  assert.equal(hasActivePhotoEdit(next), false);
});

test('undo restores one tool in order and keeps later changes', () => {
  for (const key of TOOL_KEYS) {
    const before = everything();
    assert.deepEqual(restoreTool(resetTool(before, key), before, key), before);
  }
  const before = everything();
  const later = resetTool(before, 'lip');
  later.color.exposure = 40;
  later.strokes.push(stroke('e', 'spot_heal'));
  const restored = restoreTool(later, before, 'lip');
  assert.equal(restored.color.exposure, 40);
  assert.deepEqual(restored.strokes.map((s) => s.id), ['a', 'b', 'c', 'd', 'e']);
});
