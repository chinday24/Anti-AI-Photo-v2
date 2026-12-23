/** Small, dependency-free color helpers shared by the watermark UI and engine. */

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

/** Normalizes "#abc", "abc", "#aabbcc" to "#AABBCC". Returns null when invalid. */
export function normalizeHex(input: string): string | null {
  const clean = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return (
      '#' +
      clean
        .split('')
        .map((c) => c + c)
        .join('')
        .toUpperCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return '#' + clean.toUpperCase();
  return null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const num = parseInt(normalized.slice(1), 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const part = (n: number) => clamp255(n).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

/**
 * Parses what a user may type into a color field:
 * "#E5A93B", "e5a93b", "#fff", "rgb(229, 169, 59)", "229,169,59", "229 169 59".
 * Returns "#RRGGBB" or null when the text is not a valid color.
 */
export function parseColorInput(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const hex = normalizeHex(text);
  if (hex) return hex;

  const body = text.replace(/^rgba?\(/i, '').replace(/\)$/, '');
  const parts = body
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const channels = parts.slice(0, 3).map((p) => Number(p));
  if (channels.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return rgbToHex({ r: channels[0], g: channels[1], b: channels[2] });
}
