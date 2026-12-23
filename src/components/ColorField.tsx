import { useEffect, useState } from 'react';
import { COLOR_SWATCHES } from '../data/presets';
import { hexToRgb, normalizeHex, parseColorInput } from '../utils/colorUtils';

interface ColorFieldProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  /** Show the quick palette (default true). */
  showSwatches?: boolean;
}

function rgbText(hex: string): string {
  const rgb = hexToRgb(hex);
  return rgb ? `${rgb.r}, ${rgb.g}, ${rgb.b}` : '';
}

/**
 * Quick palette + native color picker + HEX input + RGB input.
 * Typed values are validated; an invalid entry is flagged and reverted on blur.
 */
export function ColorField({
  label,
  value,
  onChange,
  showSwatches = true,
}: ColorFieldProps) {
  const safeValue = normalizeHex(value) ?? '#FFFFFF';
  const [hexDraft, setHexDraft] = useState(safeValue);
  const [rgbDraft, setRgbDraft] = useState(rgbText(safeValue));
  const [hexInvalid, setHexInvalid] = useState(false);
  const [rgbInvalid, setRgbInvalid] = useState(false);

  // Follow external changes (palette click, picker, preset applied...)
  useEffect(() => {
    setHexDraft(safeValue);
    setRgbDraft(rgbText(safeValue));
    setHexInvalid(false);
    setRgbInvalid(false);
  }, [safeValue]);

  const commitHex = () => {
    const parsed = parseColorInput(hexDraft);
    if (!parsed) {
      setHexInvalid(true);
      return;
    }
    setHexInvalid(false);
    if (parsed !== safeValue) onChange(parsed);
    setHexDraft(parsed);
  };

  const commitRgb = () => {
    const parsed = parseColorInput(rgbDraft);
    if (!parsed) {
      setRgbInvalid(true);
      return;
    }
    setRgbInvalid(false);
    if (parsed !== safeValue) onChange(parsed);
    setRgbDraft(rgbText(parsed));
  };

  const inputBase =
    'w-full px-2 py-1 rounded-md bg-[#0B0B0C] border text-[11px] font-mono text-[#F4F3EF] uppercase';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[#A1A1AA]">{label}</span>
        <input
          type="color"
          aria-label={`${label}: bảng chọn màu`}
          value={safeValue}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="w-7 h-6 p-0 bg-transparent border-0 cursor-pointer"
        />
      </div>

      {showSwatches && (
        <div className="flex flex-wrap items-center gap-1.5">
          {COLOR_SWATCHES.map((sw) => {
            const active = safeValue.toLowerCase() === sw.value.toLowerCase();
            return (
              <button
                key={sw.value}
                type="button"
                title={sw.label}
                aria-label={`${label}: ${sw.label}`}
                onClick={() => onChange(sw.value)}
                className={`w-5 h-5 rounded-full border-2 transition-transform cursor-pointer ${
                  active ? 'border-[#E5A93B] scale-110' : 'border-white/20'
                }`}
                style={{ backgroundColor: sw.value }}
              />
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5">
          <span className="block text-[10px] text-[#71717A]">HEX</span>
          <input
            type="text"
            value={hexDraft}
            spellCheck={false}
            onChange={(e) => {
              setHexDraft(e.target.value);
              setHexInvalid(false);
            }}
            onBlur={commitHex}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitHex();
            }}
            placeholder="#FFFFFF"
            className={`${inputBase} ${
              hexInvalid ? 'border-red-500/70' : 'border-white/[0.12]'
            }`}
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-[10px] text-[#71717A]">RGB</span>
          <input
            type="text"
            value={rgbDraft}
            spellCheck={false}
            onChange={(e) => {
              setRgbDraft(e.target.value);
              setRgbInvalid(false);
            }}
            onBlur={commitRgb}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRgb();
            }}
            placeholder="255, 255, 255"
            className={`${inputBase} ${
              rgbInvalid ? 'border-red-500/70' : 'border-white/[0.12]'
            }`}
          />
        </label>
      </div>
      {(hexInvalid || rgbInvalid) && (
        <div className="text-[10px] text-red-400">
          Mã màu chưa đúng. Ví dụ HEX: #E5A93B · RGB: 229, 169, 59
        </div>
      )}
    </div>
  );
}
