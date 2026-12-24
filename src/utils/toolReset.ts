/**
 * Cancel / reset one editor tool without touching the others.
 * Pure data only: nothing here reads pixels or takes part in rendering or export.
 */
import type { PhotoEditConfig, RetouchBrushTool } from '../types/studio';
import { clonePhotoEdit, isColorModified, isCropModified } from './photoEditLogic';

export type ToolKey = 'crop' | 'color' | 'wrinkle' | 'lip' | 'heal';

export const TOOL_KEYS: ToolKey[] = ['crop', 'color', 'wrinkle', 'lip', 'heal'];

/** Edit fields owned by each tab. */
const TOOL_FIELDS: Record<ToolKey, (keyof PhotoEditConfig)[]> = {
  crop: ['crop', 'rotation', 'flipX'],
  color: ['color'],
  wrinkle: ['autoBackdropSmooth', 'autoBackdropStrength', 'autoBackdropTolerance'],
  lip: ['autoLipEnabled', 'autoLipColor', 'autoLipOpacity', 'autoLipGloss'],
  heal: ['autoClothesSmooth', 'autoClothesStrength'],
};

/** Brush strokes owned by each tab. */
const TOOL_STROKES: Record<ToolKey, RetouchBrushTool[]> = {
  crop: [],
  color: [],
  wrinkle: ['wrinkle_smooth', 'ai_erase'],
  lip: ['lip_tint'],
  heal: ['spot_heal'],
};

export function isToolActive(edit: PhotoEditConfig | undefined, key: ToolKey): boolean {
  if (!edit) return false;
  if (edit.strokes.some((s) => TOOL_STROKES[key].includes(s.tool))) return true;
  switch (key) {
    case 'crop':
      return edit.rotation !== 0 || edit.flipX || isCropModified(edit.crop);
    case 'color':
      return isColorModified(edit.color);
    case 'wrinkle':
      return edit.autoBackdropSmooth && edit.autoBackdropStrength > 0.01;
    case 'lip':
      return Boolean(edit.autoLipEnabled) && (edit.autoLipOpacity ?? 0.52) > 0.01;
    case 'heal':
      return Boolean(edit.autoClothesSmooth);
  }
}

function copyFields(target: PhotoEditConfig, source: PhotoEditConfig, key: ToolKey): void {
  for (const field of TOOL_FIELDS[key]) {
    Object.assign(target, { [field]: source[field] });
  }
}

/** Returns a copy of `edit` with only this tool back to its defaults. */
export function resetTool(edit: PhotoEditConfig | undefined, key: ToolKey): PhotoEditConfig {
  const next = clonePhotoEdit(edit);
  copyFields(next, clonePhotoEdit(undefined), key);
  next.strokes = next.strokes.filter((s) => !TOOL_STROKES[key].includes(s.tool));
  return next;
}

/**
 * Undo of a reset: brings this tool back from `previous`, keeping whatever was
 * changed in other tools (or newly drawn) since then. Stroke order is preserved.
 */
export function restoreTool(
  current: PhotoEditConfig | undefined,
  previous: PhotoEditConfig | undefined,
  key: ToolKey
): PhotoEditConfig {
  const next = clonePhotoEdit(current);
  const before = clonePhotoEdit(previous);
  copyFields(next, before, key);
  const currentById = new Map(next.strokes.map((s) => [s.id, s]));
  const beforeIds = new Set(before.strokes.map((s) => s.id));
  next.strokes = [
    ...before.strokes.filter((s) => TOOL_STROKES[key].includes(s.tool) || currentById.has(s.id)),
    ...next.strokes.filter((s) => !beforeIds.has(s.id)),
  ];
  return next;
}
