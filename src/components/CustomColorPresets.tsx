import { useState } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import type { ColorAdjustments } from '../types/studio';
import {
  type ColorPresetOption,
  isColorModified,
  isSameColor,
  parseColorPresets,
} from '../utils/photoEditLogic';
import { STORAGE_COLOR_PRESETS_KEY } from '../services/settingsPersist';

interface CustomColorPresetsProps {
  color: ColorAdjustments;
  onApply: (color: ColorAdjustments) => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'warn') => void;
}

function loadPresets(): ColorPresetOption[] {
  try {
    return parseColorPresets(localStorage.getItem(STORAGE_COLOR_PRESETS_KEY));
  } catch {
    return [];
  }
}

/** The user's own colour presets: save the current sliders, re-apply or delete them. */
export function CustomColorPresets({ color, onApply, onNotify }: CustomColorPresetsProps) {
  const [presets, setPresets] = useState<ColorPresetOption[]>(loadPresets);
  const [name, setName] = useState<string | null>(null); // null = name form closed
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const canSave = isColorModified(color);

  const store = (next: ColorPresetOption[]): boolean => {
    try {
      localStorage.setItem(STORAGE_COLOR_PRESETS_KEY, JSON.stringify(next));
    } catch {
      onNotify('Không lưu được preset (bộ nhớ đầy).', 'warn');
      return false;
    }
    setPresets(next);
    return true;
  };

  const save = () => {
    const clean = (name ?? '').trim();
    if (!clean) return;
    // "Auto" white balance belongs to one photo; keep its values as a custom setting
    const saved: ColorAdjustments = {
      ...color,
      ...(color.whiteBalance === 'auto' ? { whiteBalance: 'custom' as const } : {}),
    };
    const same = presets.find((p) => p.name.toLowerCase() === clean.toLowerCase());
    const next = same
      ? presets.map((p) => (p === same ? { ...p, name: clean, color: saved } : p))
      : [...presets, { id: `custom_${Date.now()}`, name: clean, color: saved }];
    if (!store(next)) return;
    setName(null);
    onNotify(same ? `Đã cập nhật preset "${clean}".` : `Đã lưu preset "${clean}".`, 'success');
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-xs font-medium text-[#A1A1AA]">Preset của bạn</div>
        {name === null && (
          <button
            type="button"
            data-testid="save-color-preset-btn"
            disabled={!canSave}
            onClick={() => setName('')}
            title={canSave ? 'Lưu các thông số màu hiện tại' : 'Chỉnh màu trước rồi lưu thành preset'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#E5A93B]/15 hover:bg-[#E5A93B]/25 border border-[#E5A93B]/40 text-[11px] font-semibold text-[#F6D58E] cursor-pointer disabled:opacity-45"
          >
            <Plus className="w-3 h-3" />
            <span>Lưu màu hiện tại</span>
          </button>
        )}
      </div>

      {name !== null && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            autoFocus
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setName(null);
            }}
            placeholder="Tên preset, vd: Studio ấm"
            aria-label="Tên preset màu"
            className="flex-1 min-w-0 py-1.5 px-2 rounded-lg bg-[#19191D] border border-white/[0.12] text-xs text-[#F4F3EF] placeholder:text-[#71717A] focus:border-[#E5A93B] outline-none"
          />
          <button
            type="submit"
            disabled={!name.trim() || !canSave}
            aria-label="Lưu preset"
            className="p-1.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] cursor-pointer disabled:opacity-45"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setName(null)}
            aria-label="Đóng"
            className="p-1.5 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-[#A1A1AA] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {presets.length === 0 ? (
        <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
          Kéo các thanh màu bên dưới, rồi bấm “Lưu màu hiện tại” để dùng lại cho ảnh khác.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((preset) => {
            const active = isSameColor(color, preset.color);
            const confirming = confirmId === preset.id;
            return (
              <div
                key={preset.id}
                onMouseLeave={() => confirming && setConfirmId(null)}
                className={`flex items-center min-w-0 rounded-lg border text-xs transition-colors ${
                  active
                    ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F6D58E] font-medium'
                    : 'bg-[#19191D] hover:bg-[#232329] border-white/[0.08] text-[#E4E4E7]'
                }`}
              >
                <button
                  type="button"
                  title={preset.name}
                  onClick={() => onApply({ ...preset.color })}
                  className="flex-1 min-w-0 py-2 pl-2.5 text-left truncate cursor-pointer"
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  aria-label={confirming ? `Xác nhận xoá ${preset.name}` : `Xoá ${preset.name}`}
                  title={confirming ? 'Bấm lần nữa để xoá' : 'Xoá preset'}
                  onClick={() => {
                    if (!confirming) {
                      setConfirmId(preset.id);
                      return;
                    }
                    setConfirmId(null);
                    if (store(presets.filter((p) => p.id !== preset.id))) {
                      onNotify(`Đã xoá preset "${preset.name}".`, 'info');
                    }
                  }}
                  className={`shrink-0 px-2 py-2 cursor-pointer font-semibold ${
                    confirming ? 'text-[#F87171]' : 'text-[#A1A1AA]'
                  }`}
                >
                  {confirming ? 'Xoá?' : <Trash2 className="w-3 h-3" />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
