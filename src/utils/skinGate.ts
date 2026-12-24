type Mask = { data: Uint8ClampedArray; width: number; height: number };

/**
 * AI check for auto spots. A skin blemish needs skin at its centre and all around it
 * (body skin = blue of the person mask, face skin = green of the hair mask), which
 * rejects eyes, brows, lips edges, clothes, toys and warm-coloured backdrops.
 */
export function isOnSkin(
  kind: 'skin' | 'backdrop',
  x: number,
  y: number,
  rx: number,
  ry: number,
  person: Mask,
  hair?: Mask
): boolean {
  const sample = (m: Mask, channel: number, nx: number, ny: number) => {
    const px = Math.max(0, Math.min(m.width - 1, Math.floor(nx * m.width)));
    const py = Math.max(0, Math.min(m.height - 1, Math.floor(ny * m.height)));
    return m.data[(py * m.width + px) * 4 + channel];
  };
  if (kind === 'backdrop') return sample(person, 0, x, y) < 60;
  const skin = (nx: number, ny: number) =>
    sample(person, 2, nx, ny) > 140 || (hair ? sample(hair, 1, nx, ny) > 140 : false);
  if (!skin(x, y)) return false;
  let around = 0;
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2;
    if (skin(x + Math.cos(ang) * rx * 2, y + Math.sin(ang) * ry * 2)) around++;
  }
  return around >= 7;
}

/**
 * True when a spot (centre or a ring at 1.4x its radius) touches the Face Mesh
 * feature mask: eyes and lashes, brows, nose wings / nostrils, lips, face outline.
 */
export function touchesFaceFeature(x: number, y: number, rx: number, ry: number, features: Mask): boolean {
  const hit = (nx: number, ny: number) => {
    const px = Math.max(0, Math.min(features.width - 1, Math.floor(nx * features.width)));
    const py = Math.max(0, Math.min(features.height - 1, Math.floor(ny * features.height)));
    return features.data[(py * features.width + px) * 4 + 3] > 40;
  };
  if (hit(x, y)) return true;
  for (let a = 0; a < 12; a++) {
    const ang = (a / 12) * Math.PI * 2;
    if (hit(x + Math.cos(ang) * rx * 1.4, y + Math.sin(ang) * ry * 1.4)) return true;
  }
  return false;
}
