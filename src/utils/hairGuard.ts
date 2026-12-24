/**
 * Stops the auto spot healer from smearing hair: a spot is rejected when the AI hair
 * mask reaches it, or when dark strands sit in the ring the healer would copy from.
 */
export function touchesHair(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  r: number,
  hair?: { data: Uint8ClampedArray; width: number; height: number }
): boolean {
  if (hair) {
    const reach = r * 2;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = Math.floor(((cx + (dx / 2) * reach) / w) * hair.width);
        const y = Math.floor(((cy + (dy / 2) * reach) / h) * hair.height);
        if (x < 0 || y < 0 || x >= hair.width || y >= hair.height) continue;
        if (hair.data[(y * hair.width + x) * 4] > 90) return true;
      }
    }
  }

  const lums: number[] = [];
  for (const k of [1.7, 2.3, 3]) {
    for (let a = 0; a < 24; a++) {
      const x = Math.round(cx + Math.cos((a / 24) * Math.PI * 2) * r * k);
      const y = Math.round(cy + Math.sin((a / 24) * Math.PI * 2) * r * k);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 4;
      lums.push(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
    }
  }
  if (lums.length < 12) return false;
  const bright = [...lums].sort((a, b) => a - b)[Math.floor(lums.length * 0.75)];
  const dark = lums.filter((l) => l < bright * 0.5 && l < 95).length;
  return dark / lums.length > 0.08;
}
