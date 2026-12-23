import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STORAGE_INSPECTOR_PREFS_KEY } from '../services/settingsPersist';
import {
  BookmarkPlus,
  ChevronRight,
  Download,
  Grid3x3,
  Image as ImageIcon,
  Lock,
  ScanFace,
  ShieldAlert,
  Smile,
  Stamp,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  ANTI_AI_LEVEL_CONFIG,
  FACE_ZONE_PRESETS,
  GRADIENT_PRESETS,
} from '../data/presets';
import { warmupFaceDetector } from '../services/faceDetector';
import { hexToRgb } from '../utils/colorUtils';
import { ColorField } from './ColorField';
import { ResizeControls } from './ResizeControls';
import type {
  AntiAiLevel,
  ContentMode,
  FaceZonePreset,
  PatternMode,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
  WatermarkFontFamily,
  WatermarkGridStyle,
  WatermarkPreset,
} from '../types/studio';
import {
  DEFAULT_CORNER_FONT_SIZE,
  DEFAULT_SUB_FONT_SCALE,
  DEFAULT_TRACKING_FONT_SCALE,
  WATERMARK_FONT_OPTIONS,
} from '../utils/watermarkEngine';

interface InspectorPanelProps {
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  presets: WatermarkPreset[];
  showFaceGuide: boolean;
  onToggleFaceGuide: (show: boolean) => void;
  onChangeWatermark: (patch: Partial<WatermarkConfig>) => void;
  onChangeProtection: (patch: Partial<ProtectionConfig>) => void;
  onApplyPreset: (preset: WatermarkPreset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  samplePhoto?: PhotoItem | null;
  targetPhotos?: PhotoItem[];
  onOpenExportView: () => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'warn') => void;
  /** Pinned below the scroll area (bottom-right of the workspace). */
  footer?: ReactNode;
}

const PATTERN_OPTIONS: Array<{ id: PatternMode; label: string }> = [
  { id: 'tile', label: 'Chéo đều' },
  { id: 'stagger', label: 'Xen kẽ' },
  { id: 'crosshatch', label: 'Chữ X kép' },
  { id: 'center_tile', label: 'Giữa + Chéo' },
];

const DEFAULT_OPEN_SECTIONS = {
  presets: true,
  content: true,
  layout: true,
  grid: false,
  face: true,
  style: false,
  wmText: true,
  wmColor: true,
  wmEffects: false,
};

function isDarkHex(hex: string): boolean {
  const rgb = hexToRgb(hex);
  if (!rgb) return false;
  return 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b < 128;
}

function loadInspectorPrefs(): {
  tab: 'watermark' | 'antiai' | 'export';
  openSections: typeof DEFAULT_OPEN_SECTIONS;
} {
  const defaults = { tab: 'watermark' as const, openSections: { ...DEFAULT_OPEN_SECTIONS } };
  try {
    const raw = localStorage.getItem(STORAGE_INSPECTOR_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as {
      tab?: string;
      openSections?: Partial<Record<keyof typeof DEFAULT_OPEN_SECTIONS, unknown>>;
    };
    const tab =
      parsed.tab === 'watermark' || parsed.tab === 'antiai' || parsed.tab === 'export'
        ? parsed.tab
        : defaults.tab;
    const openSections = { ...DEFAULT_OPEN_SECTIONS };
    for (const key of Object.keys(DEFAULT_OPEN_SECTIONS) as Array<keyof typeof DEFAULT_OPEN_SECTIONS>) {
      const v = parsed.openSections?.[key];
      if (typeof v === 'boolean') openSections[key] = v;
    }
    return { tab, openSections };
  } catch {
    return defaults;
  }
}

const ANTI_AI_LEVELS_PRIMARY: AntiAiLevel[] = ['off', 'medium', 'strong'];
const ANTI_AI_LEVELS_HIGH: AntiAiLevel[] = ['max', 'extreme'];

export function InspectorPanel({
  watermark,
  protection,
  presets,
  showFaceGuide,
  onToggleFaceGuide,
  onChangeWatermark,
  onChangeProtection,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  samplePhoto = null,
  targetPhotos,
  onOpenExportView,
  onNotify,
  footer,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<'watermark' | 'antiai' | 'export'>(
    () => loadInspectorPrefs().tab
  );
  const [presetName, setPresetName] = useState('');
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [showFavSave, setShowFavSave] = useState(false);
  const [openSections, setOpenSections] = useState(
    () => loadInspectorPrefs().openSections
  );

  // Remember the last tab & open sections for next time
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_INSPECTOR_PREFS_KEY,
        JSON.stringify({ tab, openSections })
      );
    } catch {
      // ignore storage errors
    }
  }, [tab, openSections]);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleLogoUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChangeWatermark({
          logoDataUrl: reader.result,
          contentMode:
            watermark.contentMode === 'text' ? 'both' : watermark.contentMode,
        });
        onNotify('Đã nạp logo watermark thành công.', 'success');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSavePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = presetName.trim();
    if (!cleaned) return;
    onSavePreset(cleaned);
    setPresetName('');
    setShowSavePreset(false);
  };

  const applyAntiAiLevel = (level: AntiAiLevel) => {
    const preset = ANTI_AI_LEVEL_CONFIG[level];
    onChangeProtection({
      antiAiLevel: level,
      antiAiNoise: preset.antiAiNoise,
      antiAiNoiseIntensity: preset.antiAiNoiseIntensity,
      antiInpaintGrid: preset.antiInpaintGrid,
      antiInpaintIntensity: preset.antiInpaintIntensity,
      antiAiMicroDots: preset.antiAiMicroDots,
      antiAiDualPolarity: preset.antiAiDualPolarity,
    });
    onNotify(`Đã chuyển chế độ Anti-AI sang mức "${preset.label}".`, 'info');
  };

  const handleSaveFavoriteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = presetName.trim();
    if (!cleaned) return;
    onSavePreset(cleaned);
    setPresetName('');
    setShowFavSave(false);
  };

  // Single Watermark editor: content, color and effects. Everything is stored in
  // the one WatermarkConfig that the live preview and every export render from.
  const renderWatermarkSettings = () => {
    const isGradient = watermark.colorMode === 'gradient';
    const mainWeight =
      watermark.fontWeightValue ?? (watermark.fontWeight === 'bold' ? 700 : 500);
    const subWeight = watermark.subFontWeightValue ?? 500;
    const showSub = watermark.showSubtext !== false;
    const autoContrast = isDarkHex(watermark.color) ? '#FFFFFF' : '#000000';
    const subLetterDefault = Math.max(1, Math.round(watermark.letterSpacing * 0.65 * 2) / 2);
    const favorites = presets.filter((p) => p.isCustom);

    return (
      <section id="wm-settings" className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-[#F4F3EF]">
              Thiết lập Watermark
            </h3>
            <p className="text-[11px] text-[#71717A] mt-0.5 leading-relaxed">
              Mọi thay đổi hiện trực tiếp trên ảnh xem trước và giống ảnh xuất.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowFavSave((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[#E5A93B] hover:text-[#F0B84F] cursor-pointer whitespace-nowrap shrink-0"
          >
            <BookmarkPlus className="w-3 h-3" />
            <span>Lưu mẫu yêu thích</span>
          </button>
        </div>

        {showFavSave && (
          <form onSubmit={handleSaveFavoriteSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Tên mẫu yêu thích..."
              className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.14] text-xs text-[#F4F3EF] placeholder:text-[#71717A]"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-md bg-[#E5A93B] text-[#0B0B0C] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Lưu
            </button>
          </form>
        )}

        {favorites.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {favorites.map((preset) => (
              <div
                key={preset.id}
                className="inline-flex items-center rounded-full bg-[#19191D] border border-white/[0.08] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  title={`Áp dụng mẫu "${preset.name}"`}
                  className="pl-2.5 pr-1.5 py-1 text-[11px] text-[#E4E4E7] hover:text-[#E5A93B] cursor-pointer max-w-[140px] truncate"
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  aria-label={`Xoá mẫu ${preset.name}`}
                  onClick={() => onDeletePreset(preset.id)}
                  className="pr-2 pl-0.5 py-1 text-[#71717A] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Text content */}
        <CollapsibleSection
          title="Nội dung chữ"
          open={openSections.wmText}
          onToggle={() => toggleSection('wmText')}
          icon={<Type className="w-3.5 h-3.5 text-[#E5A93B]" />}
        >
          <div className="space-y-1">
            <label className="block text-xs text-[#A1A1AA]">Dòng chữ chính</label>
            <input
              type="text"
              value={watermark.text}
              onChange={(e) => onChangeWatermark({ text: e.target.value })}
              placeholder="© Tên Studio của bạn"
              className="w-full px-3 py-2 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-sm text-[#F4F3EF] placeholder:text-[#71717A]"
            />
          </div>

          <div className="space-y-1">
            <label className="flex items-center justify-between gap-2 text-xs text-[#A1A1AA] cursor-pointer">
              <span>Dòng chữ phụ</span>
              <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
                <input
                  type="checkbox"
                  checked={showSub}
                  onChange={(e) =>
                    onChangeWatermark({ showSubtext: e.target.checked ? undefined : false })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>Hiện</span>
              </span>
            </label>
            <input
              type="text"
              value={watermark.subtext}
              disabled={!showSub}
              onChange={(e) => onChangeWatermark({ subtext: e.target.value })}
              placeholder="Bản xem trước · Không sao chép"
              className="w-full px-3 py-2 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs text-[#F4F3EF] placeholder:text-[#71717A] disabled:opacity-40"
            />
          </div>

          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
              <input
                type="checkbox"
                checked={watermark.uppercase}
                onChange={(e) => onChangeWatermark({ uppercase: e.target.checked })}
                className="accent-[#E5A93B]"
              />
              <span>Chữ in hoa</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(watermark.fontItalic)}
                onChange={(e) => onChangeWatermark({ fontItalic: e.target.checked })}
                className="accent-[#E5A93B]"
              />
              <span>In nghiêng</span>
            </label>
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-[#A1A1AA]">Phông chữ (hỗ trợ tiếng Việt)</label>
            <select
              value={watermark.fontFamily ?? 'jakarta'}
              onChange={(e) =>
                onChangeWatermark({ fontFamily: e.target.value as WatermarkFontFamily })
              }
              className="w-full px-3 py-2 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs text-[#F4F3EF] cursor-pointer"
            >
              {WATERMARK_FONT_OPTIONS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>

          <div className="pt-1 text-[11px] font-semibold text-[#D4D4D8]">Dòng chính</div>
          <SliderRow
            label="Kích thước"
            value={watermark.fontSize}
            min={10}
            max={96}
            step={1}
            display={`${watermark.fontSize} px`}
            onChange={(v) => onChangeWatermark({ fontSize: v })}
          />
          <SliderRow
            label="Độ đậm (Font Weight)"
            value={mainWeight}
            min={100}
            max={900}
            step={100}
            display={`${mainWeight}`}
            onChange={(v) =>
              onChangeWatermark({
                fontWeightValue: v,
                fontWeight: v >= 600 ? 'bold' : 'normal',
              })
            }
          />
          <SliderRow
            label="Khoảng cách ký tự"
            value={watermark.letterSpacing}
            min={0}
            max={12}
            step={0.5}
            display={`${watermark.letterSpacing}`}
            onChange={(v) => onChangeWatermark({ letterSpacing: v })}
          />

          <div className={`space-y-2.5 ${showSub ? '' : 'opacity-40 pointer-events-none'}`}>
            <div className="pt-1 text-[11px] font-semibold text-[#D4D4D8]">Dòng phụ</div>
            <SliderRow
              label="Kích thước (so với dòng chính)"
              value={watermark.subFontScale ?? DEFAULT_SUB_FONT_SCALE}
              min={0.2}
              max={1.2}
              step={0.02}
              display={`${Math.round((watermark.subFontScale ?? DEFAULT_SUB_FONT_SCALE) * 100)}%`}
              onChange={(v) => onChangeWatermark({ subFontScale: v })}
            />
            <SliderRow
              label="Độ đậm (Font Weight)"
              value={subWeight}
              min={100}
              max={900}
              step={100}
              display={`${subWeight}`}
              onChange={(v) => onChangeWatermark({ subFontWeightValue: v })}
            />
            <SliderRow
              label="Khoảng cách ký tự"
              value={watermark.subLetterSpacing ?? subLetterDefault}
              min={0}
              max={12}
              step={0.5}
              display={`${watermark.subLetterSpacing ?? subLetterDefault}`}
              onChange={(v) => onChangeWatermark({ subLetterSpacing: v })}
            />
          </div>

          <SliderRow
            label="Khoảng cách giữa hai dòng"
            value={watermark.lineSpacing ?? 0}
            min={-0.5}
            max={2}
            step={0.05}
            display={`${(watermark.lineSpacing ?? 0) > 0 ? '+' : ''}${(watermark.lineSpacing ?? 0).toFixed(2)}`}
            onChange={(v) => onChangeWatermark({ lineSpacing: v })}
          />
        </CollapsibleSection>

        {/* Color */}
        <CollapsibleSection
          title="Màu sắc & độ trong suốt"
          open={openSections.wmColor}
          onToggle={() => toggleSection('wmColor')}
          badge={isGradient ? 'Gradient' : watermark.color.toUpperCase()}
        >
          <SliderRow
            label="Độ trong suốt"
            value={watermark.opacity}
            min={0.06}
            max={0.9}
            step={0.01}
            display={`${Math.round(watermark.opacity * 100)}%`}
            onChange={(v) => onChangeWatermark({ opacity: v })}
          />

          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0B0B0C] border border-white/[0.06]">
            {[
              { id: false, label: 'Màu đơn' },
              { id: true, label: 'Gradient' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() =>
                  onChangeWatermark(
                    opt.id
                      ? {
                          colorMode: 'gradient',
                          gradientColor: watermark.gradientColor ?? '#E5A93B',
                        }
                      : { colorMode: undefined }
                  )
                }
                className={`py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                  isGradient === opt.id
                    ? 'bg-[#222227] text-[#F4F3EF]'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <ColorField
            label={isGradient ? 'Màu đầu' : 'Màu chữ'}
            value={watermark.color}
            onChange={(hex) => onChangeWatermark({ color: hex })}
          />

          {isGradient && (
            <>
              <ColorField
                label="Màu cuối"
                value={watermark.gradientColor ?? '#E5A93B'}
                onChange={(hex) => onChangeWatermark({ gradientColor: hex })}
              />
              <div className="flex flex-wrap gap-1.5">
                {GRADIENT_PRESETS.map((g) => (
                  <button
                    key={g.label}
                    type="button"
                    title={g.label}
                    onClick={() =>
                      onChangeWatermark({
                        colorMode: 'gradient',
                        color: g.from,
                        gradientColor: g.to,
                      })
                    }
                    className="h-6 px-2 rounded-full border border-white/20 text-[10px] font-semibold text-black/80 cursor-pointer"
                    style={{
                      backgroundImage: `linear-gradient(90deg, ${g.from}, ${g.to})`,
                    }}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Hướng chuyển màu"
                value={watermark.gradientAngle ?? 0}
                min={0}
                max={360}
                step={5}
                display={`${watermark.gradientAngle ?? 0}°`}
                onChange={(v) => onChangeWatermark({ gradientAngle: v })}
              />
            </>
          )}

          <div className={`space-y-2 ${showSub ? '' : 'opacity-40 pointer-events-none'}`}>
            <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(watermark.subColor)}
                onChange={(e) =>
                  onChangeWatermark({
                    subColor: e.target.checked ? watermark.color : undefined,
                  })
                }
                className="accent-[#E5A93B]"
              />
              <span>Dòng phụ dùng màu riêng</span>
            </label>
            {watermark.subColor && (
              <ColorField
                label="Màu dòng phụ"
                value={watermark.subColor}
                onChange={(hex) => onChangeWatermark({ subColor: hex })}
              />
            )}
          </div>
        </CollapsibleSection>

        {/* Effects: each one switches on/off independently */}
        <CollapsibleSection
          title="Viền & đổ bóng"
          open={openSections.wmEffects}
          onToggle={() => toggleSection('wmEffects')}
          badge={`${watermark.useStroke ? 'Viền' : '—'} · ${watermark.useShadow ? 'Bóng' : '—'}`}
        >
          <label className="flex items-center gap-2 text-xs text-[#F4F3EF] cursor-pointer">
            <input
              type="checkbox"
              checked={watermark.useStroke}
              onChange={(e) => onChangeWatermark({ useStroke: e.target.checked })}
              className="accent-[#E5A93B]"
            />
            <span>Viền chữ</span>
          </label>
          {watermark.useStroke && (
            <div className="space-y-2.5 pl-1">
              <ColorField
                label="Màu viền"
                value={watermark.strokeColor ?? autoContrast}
                onChange={(hex) => onChangeWatermark({ strokeColor: hex })}
                showSwatches={false}
              />
              <SliderRow
                label="Độ dày viền"
                value={watermark.strokeWidth ?? 1.5}
                min={0.5}
                max={8}
                step={0.5}
                display={`${(watermark.strokeWidth ?? 1.5).toFixed(1)} px`}
                onChange={(v) => onChangeWatermark({ strokeWidth: v })}
              />
            </div>
          )}

          <hr className="border-white/[0.06]" />

          <label className="flex items-center gap-2 text-xs text-[#F4F3EF] cursor-pointer">
            <input
              type="checkbox"
              checked={watermark.useShadow}
              onChange={(e) => onChangeWatermark({ useShadow: e.target.checked })}
              className="accent-[#E5A93B]"
            />
            <span>Đổ bóng</span>
          </label>
          {watermark.useShadow && (
            <div className="space-y-2.5 pl-1">
              <ColorField
                label="Màu bóng"
                value={watermark.shadowColor ?? autoContrast}
                onChange={(hex) => onChangeWatermark({ shadowColor: hex })}
                showSwatches={false}
              />
              <SliderRow
                label="Độ mờ bóng"
                value={watermark.shadowBlur ?? 6}
                min={0}
                max={30}
                step={1}
                display={`${watermark.shadowBlur ?? 6} px`}
                onChange={(v) => onChangeWatermark({ shadowBlur: v })}
              />
              <SliderRow
                label="Khoảng cách bóng"
                value={watermark.shadowDistance ?? 1.5}
                min={0}
                max={24}
                step={0.5}
                display={`${(watermark.shadowDistance ?? 1.5).toFixed(1)} px`}
                onChange={(v) => onChangeWatermark({ shadowDistance: v })}
              />
              <SliderRow
                label="Hướng bóng (0° phải · 90° xuống)"
                value={watermark.shadowAngle ?? 90}
                min={0}
                max={360}
                step={5}
                display={`${watermark.shadowAngle ?? 90}°`}
                onChange={(v) => onChangeWatermark({ shadowAngle: v })}
              />
            </div>
          )}
          {protection.antiAiDualPolarity && (
            <div className="text-[10.5px] text-[#71717A] leading-relaxed">
              Lớp Anti-AI &quot;Watermark hai cực sáng / tối&quot; đang bật: nó vẫn tự thêm viền
              và bóng đối nghịch riêng, độc lập với các tuỳ chọn trên.
            </div>
          )}
        </CollapsibleSection>
      </section>
    );
  };

  return (
    <aside className="flex flex-col shrink-0 lg:w-[344px] border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#111113] overflow-hidden">
      {/* Header & 3 Segmented Tabs */}
      <div className="p-3 border-b border-white/[0.08] space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-[13px] font-semibold text-[#F4F3EF]">
            Tuỳ chỉnh
          </span>
          <span className="text-[11px] font-mono text-[#E5A93B] truncate">
            Anti-AI: {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 p-2 rounded-xl bg-[#09090B] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setTab('watermark')}
            className={`flex items-center justify-center gap-1.5 h-10 min-w-0 px-1 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'watermark'
                ? 'bg-[#1F1F25] text-[#F4F3EF] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.04]'
            }`}
          >
            <Stamp
              className={`w-3.5 h-3.5 shrink-0 ${
                tab === 'watermark' ? 'text-[#E5A93B]' : 'text-[#71717A]'
              }`}
            />
            <span>Watermark</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('antiai')}
            className={`flex items-center justify-center gap-1.5 h-10 min-w-0 px-1 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'antiai'
                ? 'bg-[#1F1F25] text-[#F4F3EF] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.04]'
            }`}
          >
            <ShieldAlert
              className={`w-3.5 h-3.5 shrink-0 ${
                tab === 'antiai' ? 'text-[#E5A93B]' : 'text-[#71717A]'
              }`}
            />
            <span>Anti-AI</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`flex items-center justify-center gap-1.5 h-10 min-w-0 px-1 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'export'
                ? 'bg-[#1F1F25] text-[#F4F3EF] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.04]'
            }`}
          >
            <Download
              className={`w-3.5 h-3.5 shrink-0 ${
                tab === 'export' ? 'text-[#E5A93B]' : 'text-[#71717A]'
              }`}
            />
            <span>Resize</span>
          </button>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-5">
        {tab === 'watermark' && (
          <>
            {/* Presets */}
            {/* 1. Presets */}
            <CollapsibleSection
              title="Mẫu nhanh"
              open={openSections.presets}
              onToggle={() => toggleSection('presets')}
              rightSlot={
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!openSections.presets) toggleSection('presets');
                    setShowSavePreset((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[#E5A93B] hover:text-[#F0B84F] cursor-pointer whitespace-nowrap"
                >
                  <BookmarkPlus className="w-3 h-3" />
                  <span>Lưu mẫu</span>
                </button>
              }
            >
              {showSavePreset && (
                <form
                  onSubmit={handleSavePresetSubmit}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Tên mẫu mới..."
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.14] text-xs text-[#F4F3EF] placeholder:text-[#71717A]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-md bg-[#E5A93B] text-[#0B0B0C] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Lưu
                  </button>
                </form>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                {presets.map((preset) => (
                  <div key={preset.id} className="relative group">
                    <button
                      type="button"
                      onClick={() => onApplyPreset(preset)}
                      className="w-full text-left px-2.5 py-2 rounded-md bg-[#19191D] hover:bg-[#232329] border border-white/[0.06] text-xs font-medium text-[#E4E4E7] transition-colors cursor-pointer truncate pr-6"
                    >
                      {preset.name}
                    </button>
                    {preset.isCustom && (
                      <button
                        type="button"
                        aria-label={`Xoá mẫu ${preset.name}`}
                        onClick={() => onDeletePreset(preset.id)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </CollapsibleSection>

            {/* 2. Content mode */}
            <CollapsibleSection
              title="Nội dung dấu"
              open={openSections.content}
              onToggle={() => toggleSection('content')}
              badge={
                watermark.contentMode === 'both'
                  ? 'Chữ + Logo'
                  : watermark.contentMode === 'logo'
                    ? 'Logo'
                    : 'Chữ'
              }
            >
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0B0B0C] border border-white/[0.06]">
                {(
                  [
                    { id: 'text', label: 'Chữ', icon: Type },
                    { id: 'logo', label: 'Logo', icon: ImageIcon },
                    { id: 'both', label: 'Cả hai', icon: Stamp },
                  ] as Array<{
                    id: ContentMode;
                    label: string;
                    icon: typeof Type;
                  }>
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onChangeWatermark({ contentMode: item.id })}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        watermark.contentMode === item.id
                          ? 'bg-[#222227] text-[#F4F3EF]'
                          : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {(watermark.contentMode === 'text' ||
                watermark.contentMode === 'both') && (
                <div className="px-2.5 py-2 rounded-lg bg-[#0D0D10] border border-white/[0.06] text-[11px] text-[#A1A1AA] leading-relaxed space-y-1.5">
                  <div>
                    Chữ chính / phụ, phông, màu sắc và hiệu ứng được chỉnh tại{' '}
                    <strong className="text-[#F4F3EF]">Thiết lập Watermark</strong> (ngay bên
                    dưới, cuối tab này). Ảnh xem trước cập nhật ngay.
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById('wm-settings')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    className="text-[#E5A93B] hover:text-[#F0B84F] font-semibold cursor-pointer"
                  >
                    Xuống Thiết lập Watermark ↓
                  </button>
                </div>
              )}

              {(watermark.contentMode === 'logo' ||
                watermark.contentMode === 'both') && (
                <div className="space-y-2.5 pt-1">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/svg+xml,image/webp,image/jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleLogoUpload(f);
                      e.target.value = '';
                    }}
                  />
                  {watermark.logoDataUrl ? (
                    <div className="flex items-center justify-between gap-2 p-2 rounded-md bg-[#19191D] border border-white/[0.08]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={watermark.logoDataUrl}
                          alt="Logo watermark"
                          className="w-9 h-9 object-contain bg-black/40 rounded p-1"
                        />
                        <button
                          type="button"
                          onClick={() => logoInputRef.current?.click()}
                          className="text-xs text-[#E5A93B] hover:underline cursor-pointer"
                        >
                          Đổi logo
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onChangeWatermark({ logoDataUrl: null })}
                        className="p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                        aria-label="Gỡ logo"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="w-full py-2.5 px-3 rounded-md bg-[#19191D] hover:bg-[#232329] border border-dashed border-white/[0.16] text-xs text-[#D4D4D8] cursor-pointer"
                    >
                      Tải logo PNG trong suốt
                    </button>
                  )}
                  <SliderRow
                    label="Tỉ lệ logo"
                    value={watermark.logoScale}
                    min={0.5}
                    max={2.2}
                    step={0.05}
                    display={`${Math.round(watermark.logoScale * 100)}%`}
                    onChange={(v) => onChangeWatermark({ logoScale: v })}
                  />
                </div>
              )}
            </CollapsibleSection>

            {/* 3. Pattern & Geometry */}
            <CollapsibleSection
              title="Bố cục phủ chéo"
              open={openSections.layout}
              onToggle={() => toggleSection('layout')}
              badge={
                watermark.crossEnabled === false
                  ? 'Tắt'
                  : `${watermark.angle}° · ${Math.round(watermark.opacity * 100)}%`
              }
            >
              <label className="flex items-center gap-2.5 text-xs text-[#F4F3EF] cursor-pointer">
                <input
                  type="checkbox"
                  checked={watermark.crossEnabled !== false}
                  onChange={(e) => onChangeWatermark({ crossEnabled: e.target.checked })}
                  className="accent-[#E5A93B]"
                />
                <span>Bật phủ chéo</span>
              </label>

              {watermark.crossEnabled !== false && (
              <>
              <div className="grid grid-cols-2 gap-1.5">
                {PATTERN_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeWatermark({ pattern: opt.id })}
                    className={`py-2 px-2.5 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      watermark.pattern === opt.id
                        ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                        : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2.5 pt-1">
                <SliderRow
                  label="Góc xoay chéo"
                  value={watermark.angle}
                  min={-60}
                  max={60}
                  step={1}
                  display={`${watermark.angle}°`}
                  onChange={(v) => onChangeWatermark({ angle: v })}
                />
                <SliderRow
                  label="Giãn ngang"
                  value={watermark.spacingX}
                  min={1.05}
                  max={3.0}
                  step={0.05}
                  display={`${watermark.spacingX.toFixed(2)}×`}
                  onChange={(v) => onChangeWatermark({ spacingX: v })}
                />
                <SliderRow
                  label="Giãn dọc"
                  value={watermark.spacingY}
                  min={0.95}
                  max={3.2}
                  step={0.05}
                  display={`${watermark.spacingY.toFixed(2)}×`}
                  onChange={(v) => onChangeWatermark({ spacingY: v })}
                />
              </div>
              </>
              )}
            </CollapsibleSection>

            {/* 4. Grid overlay protection (NEW) */}
            <CollapsibleSection
              title="Lưới bảo vệ"
              open={openSections.grid}
              onToggle={() => toggleSection('grid')}
              icon={<Grid3x3 className="w-3.5 h-3.5 text-[#E5A93B]" />}
              badge={watermark.gridEnabled ? 'Bật' : 'Tắt'}
            >
              <label className="flex items-center gap-2.5 text-xs text-[#F4F3EF] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(watermark.gridEnabled)}
                  onChange={(e) =>
                    onChangeWatermark({ gridEnabled: e.target.checked })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>Phủ lưới bảo vệ lên ảnh</span>
              </label>

              {watermark.gridEnabled && (
                <div className="space-y-2.5 pt-1">
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'diagonal', label: 'Chéo X' },
                        { id: 'square', label: 'Ô vuông' },
                        { id: 'lines', label: 'Sọc chéo' },
                      ] as Array<{ id: WatermarkGridStyle; label: string }>
                    ).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => onChangeWatermark({ gridStyle: g.id })}
                        className={`py-1.5 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                          (watermark.gridStyle || 'diagonal') === g.id
                            ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                            : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>

                  <SliderRow
                    label="Khoảng cách ô lưới"
                    value={watermark.gridSpacing || 64}
                    min={24}
                    max={160}
                    step={4}
                    display={`${watermark.gridSpacing || 64} px`}
                    onChange={(v) => onChangeWatermark({ gridSpacing: v })}
                  />
                  <SliderRow
                    label="Độ mờ lưới"
                    value={watermark.gridOpacity ?? 0.2}
                    min={0.05}
                    max={0.75}
                    step={0.01}
                    display={`${Math.round((watermark.gridOpacity ?? 0.2) * 100)}%`}
                    onChange={(v) => onChangeWatermark({ gridOpacity: v })}
                  />
                  <SliderRow
                    label="Độ dày nét lưới"
                    value={watermark.gridLineWidth || 1}
                    min={0.5}
                    max={4}
                    step={0.5}
                    display={`${(watermark.gridLineWidth || 1).toFixed(1)} px`}
                    onChange={(v) => onChangeWatermark({ gridLineWidth: v })}
                  />

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-xs text-[#A1A1AA]">Màu lưới</span>
                    <div className="flex items-center gap-1.5">
                      {['#FFFFFF', '#000000', '#E5A93B', '#EF4444'].map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => onChangeWatermark({ gridColor: c })}
                          className={`w-5 h-5 rounded-full border cursor-pointer ${
                            (watermark.gridColor || '#FFFFFF').toLowerCase() ===
                            c.toLowerCase()
                              ? 'border-[#E5A93B] scale-110'
                              : 'border-white/25'
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                      <input
                        type="color"
                        value={watermark.gridColor || '#FFFFFF'}
                        onChange={(e) =>
                          onChangeWatermark({ gridColor: e.target.value })
                        }
                        className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              )}
            </CollapsibleSection>

            {/* 5. Face Safe-Zone Mask (Avoid Face) */}
            <CollapsibleSection
              title="Né vùng khuôn mặt"
              open={openSections.face}
              onToggle={() => toggleSection('face')}
              icon={<Smile className="w-3.5 h-3.5 text-[#E5A93B]" />}
              badge={
                watermark.avoidFaceEnabled
                  ? watermark.avoidFaceAutoDetect !== false
                    ? `Auto · ${watermark.avoidFaceMaxPeople ?? 2} người`
                    : 'Thủ công'
                  : 'Tắt'
              }
            >
              <label className="flex items-start gap-2.5 text-xs text-[#F4F3EF] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(watermark.avoidFaceEnabled)}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    onChangeWatermark({
                      avoidFaceEnabled: enabled,
                      ...(enabled && watermark.avoidFaceAutoDetect === undefined
                        ? {
                            avoidFaceAutoDetect: true,
                            avoidFaceMaxPeople: 2,
                            avoidFacePadding: 1.28,
                          }
                        : {}),
                    });
                    if (enabled) {
                      onToggleFaceGuide(true);
                      if (watermark.avoidFaceAutoDetect !== false) {
                        warmupFaceDetector();
                      }
                    }
                  }}
                  className="mt-0.5 accent-[#E5A93B]"
                />
                <span>
                  Chừa sáng tự nhiên vùng mặt (né Watermark)
                  <span className="block text-[11px] text-[#71717A] mt-0.5">
                    {watermark.avoidFaceAutoDetect !== false
                      ? 'Tự dò mặt offline ngay trên máy (hỗ trợ 2+ người), không che mặt khi xuất.'
                      : 'Kéo trực tiếp khung elip trên ảnh xem trước để căn đúng mặt.'}
                  </span>
                </span>
              </label>

              {watermark.avoidFaceEnabled && (
                <div className="space-y-3 pt-1">
                  {/* Segmented Auto / Manual mode switch */}
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#09090B] border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        warmupFaceDetector();
                        onChangeWatermark({ avoidFaceAutoDetect: true });
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                        watermark.avoidFaceAutoDetect !== false
                          ? 'bg-[#1F1F25] text-[#F5E6C4] shadow-sm'
                          : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      <ScanFace
                        className={`w-3.5 h-3.5 ${
                          watermark.avoidFaceAutoDetect !== false
                            ? 'text-[#E5A93B]'
                            : 'text-[#71717A]'
                        }`}
                      />
                      <span>Tự động</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeWatermark({ avoidFaceAutoDetect: false })
                      }
                      className={`py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                        watermark.avoidFaceAutoDetect === false
                          ? 'bg-[#1F1F25] text-[#F5E6C4] shadow-sm'
                          : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      Thủ công
                    </button>
                  </div>

                  {watermark.avoidFaceAutoDetect !== false ? (
                    <div className="space-y-2.5">
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[#A1A1AA]">
                          Số người tự nhận tối đa
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {[
                            { value: 1, label: '1 người' },
                            { value: 2, label: '2 người' },
                            { value: 6, label: 'Nhóm (6)' },
                            { value: 12, label: 'Đông (12)' },
                          ].map((opt) => {
                            const active =
                              (watermark.avoidFaceMaxPeople ?? 2) === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  onChangeWatermark({
                                    avoidFaceMaxPeople: opt.value,
                                  })
                                }
                                className={`py-1.5 px-1 rounded text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                                  active
                                    ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                                    : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <SliderRow
                        label="Độ rộng vùng né"
                        value={watermark.avoidFacePadding ?? 1.28}
                        min={0.95}
                        max={1.75}
                        step={0.05}
                        display={`${Math.round((watermark.avoidFacePadding ?? 1.28) * 100)}%`}
                        onChange={(v) =>
                          onChangeWatermark({ avoidFacePadding: v })
                        }
                      />

                      <div className="flex flex-col gap-1.5 pt-0.5">
                        <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showFaceGuide}
                            onChange={(e) => onToggleFaceGuide(e.target.checked)}
                            className="accent-[#E5A93B]"
                          />
                          <span>Hiện khung nhận diện khi chỉnh (không in ra ảnh)</span>
                        </label>
                        <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(watermark.avoidFaceFallbackManual)}
                            onChange={(e) =>
                              onChangeWatermark({
                                avoidFaceFallbackManual: e.target.checked,
                              })
                            }
                            className="accent-[#E5A93B]"
                          />
                          <span>Ảnh không thấy mặt → dùng vùng thủ công</span>
                        </label>
                      </div>

                      <div className="px-2.5 py-2 rounded-lg bg-[#0D0D10] border border-white/[0.06] text-[10px] text-[#A1A1AA] leading-relaxed">
                        Quét đa tầng offline (512px + chia ô 2×2 cho ảnh nhóm + tự tăng sáng ảnh ngược sáng), tự xoay vùng né theo góc nghiêng khuôn mặt.
                        <br />
                        Vùng né chỉ áp dụng cho chữ và logo Watermark. Lưới và các lớp Anti-AI vẫn phủ toàn bộ ảnh, kể cả khuôn mặt.
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          Object.keys(FACE_ZONE_PRESETS) as FaceZonePreset[]
                        ).map((key) => {
                          const preset = FACE_ZONE_PRESETS[key];
                          const active =
                            (watermark.avoidFacePreset || 'baby_seated') === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                onChangeWatermark({
                                  avoidFacePreset: key,
                                  ...(key !== 'custom'
                                    ? {
                                        avoidFaceX: preset.avoidFaceX,
                                        avoidFaceY: preset.avoidFaceY,
                                        avoidFaceRadiusX: preset.avoidFaceRadiusX,
                                        avoidFaceRadiusY: preset.avoidFaceRadiusY,
                                      }
                                    : {}),
                                })
                              }
                              className={`py-1.5 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                                  : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-col gap-1.5 pt-0.5">
                        <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showFaceGuide}
                            onChange={(e) => onToggleFaceGuide(e.target.checked)}
                            className="accent-[#E5A93B]"
                          />
                          <span>Hiện khung hướng dẫn khi chỉnh (không in ra ảnh)</span>
                        </label>
                      </div>

                      <SliderRow
                        label="Vị trí ngang (X)"
                        value={watermark.avoidFaceX ?? 0.5}
                        min={0.12}
                        max={0.88}
                        step={0.01}
                        display={`${Math.round((watermark.avoidFaceX ?? 0.5) * 100)}%`}
                        onChange={(v) =>
                          onChangeWatermark({
                            avoidFaceX: v,
                            avoidFacePreset: 'custom',
                          })
                        }
                      />
                      <SliderRow
                        label="Vị trí dọc (Y)"
                        value={watermark.avoidFaceY ?? 0.42}
                        min={0.12}
                        max={0.88}
                        step={0.01}
                        display={`${Math.round((watermark.avoidFaceY ?? 0.42) * 100)}%`}
                        onChange={(v) =>
                          onChangeWatermark({
                            avoidFaceY: v,
                            avoidFacePreset: 'custom',
                          })
                        }
                      />
                      <SliderRow
                        label="Độ rộng vùng mặt"
                        value={watermark.avoidFaceRadiusX ?? 0.19}
                        min={0.08}
                        max={0.42}
                        step={0.01}
                        display={`${Math.round((watermark.avoidFaceRadiusX ?? 0.19) * 100)}%`}
                        onChange={(v) =>
                          onChangeWatermark({
                            avoidFaceRadiusX: v,
                            avoidFacePreset: 'custom',
                          })
                        }
                      />
                      <SliderRow
                        label="Độ cao vùng mặt"
                        value={watermark.avoidFaceRadiusY ?? 0.14}
                        min={0.08}
                        max={0.4}
                        step={0.01}
                        display={`${Math.round((watermark.avoidFaceRadiusY ?? 0.14) * 100)}%`}
                        onChange={(v) =>
                          onChangeWatermark({
                            avoidFaceRadiusY: v,
                            avoidFacePreset: 'custom',
                          })
                        }
                      />
                    </div>
                  )}

                  <SliderRow
                    label="Độ mềm viền chuyển"
                    value={watermark.avoidFaceFeather ?? 0.55}
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    display={`${Math.round((watermark.avoidFaceFeather ?? 0.55) * 100)}%`}
                    onChange={(v) => onChangeWatermark({ avoidFaceFeather: v })}
                  />
                  <SliderRow
                    label="Độ sạch vùng mặt"
                    value={watermark.avoidFaceClearStrength ?? 0.96}
                    min={0.3}
                    max={1}
                    step={0.02}
                    display={`${Math.round((watermark.avoidFaceClearStrength ?? 0.96) * 100)}%`}
                    onChange={(v) =>
                      onChangeWatermark({ avoidFaceClearStrength: v })
                    }
                  />
                </div>
              )}
            </CollapsibleSection>

            <hr className="border-white/[0.07]" />

            {renderWatermarkSettings()}
          </>
        )}

        {tab === 'antiai' && (
          <>

            {/* Quick Anti-AI Strength Selector */}
            <section className="space-y-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[#F4F3EF]">
                  Mức độ bảo vệ Anti-AI
                </h3>
                <p className="text-xs text-[#71717A] mt-0.5 leading-relaxed">
                  {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].description}
                </p>
              </div>
              <div className="p-1 rounded-lg bg-[#0B0B0C] border border-white/[0.06] space-y-1">
                <div className="grid grid-cols-3 gap-1">
                  {ANTI_AI_LEVELS_PRIMARY.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => applyAntiAiLevel(lvl)}
                      className={`py-2 px-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        protection.antiAiLevel === lvl
                          ? 'bg-[#E5A93B] text-[#0B0B0C]'
                          : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {ANTI_AI_LEVEL_CONFIG[lvl].label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {ANTI_AI_LEVELS_HIGH.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => applyAntiAiLevel(lvl)}
                      className={`py-2 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        protection.antiAiLevel === lvl
                          ? lvl === 'extreme'
                            ? 'bg-[#E5A93B] text-[#0B0B0C] ring-1 ring-[#F5E6C4]/50'
                            : 'bg-[#E5A93B] text-[#0B0B0C]'
                          : lvl === 'extreme'
                            ? 'text-[#E5A93B]/85 hover:text-[#F5E6C4] hover:bg-white/[0.04]'
                            : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {ANTI_AI_LEVEL_CONFIG[lvl].label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <hr className="border-white/[0.07]" />

            {/* 4 Individual Anti-AI Layers */}
            <section className="space-y-3.5">
              <h3 className="text-[13px] font-semibold text-[#F4F3EF]">
                Các lớp chống xoá dấu bằng AI
              </h3>

              <div className="space-y-2">
                <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={protection.antiAiNoise}
                    onChange={(e) =>
                      onChangeProtection({ antiAiNoise: e.target.checked })
                    }
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <span>
                    <strong className="text-[#F4F3EF] block">
                      Nhiễu điểm ảnh đối kháng (RGB)
                    </strong>
                    <span className="text-[#71717A]">
                      Làm nhiễu vi mô cấu trúc pixel, phá khả năng AI phục hồi hoặc xoá nền.
                    </span>
                  </span>
                </label>
                {protection.antiAiNoise && (
                  <div className="pl-6">
                    <SliderRow
                      label="Cường độ nhiễu"
                      value={protection.antiAiNoiseIntensity}
                      min={1}
                      max={24}
                      step={1}
                      display={`${protection.antiAiNoiseIntensity}`}
                      onChange={(v) =>
                        onChangeProtection({ antiAiNoiseIntensity: v })
                      }
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={protection.antiInpaintGrid}
                    onChange={(e) =>
                      onChangeProtection({ antiInpaintGrid: e.target.checked })
                    }
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <span>
                    <strong className="text-[#F4F3EF] block">
                      Lưới sóng chéo chống Inpainting
                    </strong>
                    <span className="text-[#71717A]">
                      Đường chéo mảnh hai chiều gây lỗi vá vùng khi AI xoá chữ.
                    </span>
                  </span>
                </label>
                {protection.antiInpaintGrid && (
                  <div className="pl-6">
                    <SliderRow
                      label="Độ rõ lưới"
                      value={protection.antiInpaintIntensity}
                      min={0.02}
                      max={0.22}
                      step={0.005}
                      display={`${Math.round(protection.antiInpaintIntensity * 100)}%`}
                      onChange={(v) =>
                        onChangeProtection({ antiInpaintIntensity: v })
                      }
                    />
                  </div>
                )}
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.antiAiMicroDots}
                  onChange={(e) =>
                    onChangeProtection({ antiAiMicroDots: e.target.checked })
                  }
                  className="mt-0.5 accent-[#E5A93B]"
                />
                <span>
                  <strong className="text-[#F4F3EF] block">
                    Ma trận chấm tần số cao
                  </strong>
                  <span className="text-[#71717A]">
                    Giảm độ chính xác của công cụ AI tách chữ và nâng nét (Upscale).
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.antiAiDualPolarity}
                  onChange={(e) =>
                    onChangeProtection({ antiAiDualPolarity: e.target.checked })
                  }
                  className="mt-0.5 accent-[#E5A93B]"
                />
                <span>
                  <strong className="text-[#F4F3EF] block">
                    Watermark hai cực sáng / tối
                  </strong>
                  <span className="text-[#71717A]">
                    Viền đối nghịch quanh chữ giúp không thể lọc tách dấu theo màu.
                  </span>
                </span>
              </label>
            </section>

            <hr className="border-white/[0.07]" />

            {/* Tracking & Stamp */}
            <section className="space-y-3">
              <h3 className="text-[13px] font-semibold text-[#F4F3EF]">
                Truy vết &amp; nhãn bản quyền
              </h3>

              <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.clientTrackingEnabled}
                  onChange={(e) =>
                    onChangeProtection({
                      clientTrackingEnabled: e.target.checked,
                    })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>Xen kẽ tên khách hàng với Watermark</span>
              </label>
              {protection.clientTrackingEnabled && (
                <input
                  type="text"
                  value={protection.clientTrackingText}
                  onChange={(e) =>
                    onChangeProtection({ clientTrackingText: e.target.value })
                  }
                  placeholder="Gửi riêng: Chị Lan - 0987***210"
                  className="w-full px-3 py-2 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs text-[#F4F3EF]"
                />
              )}
              {protection.clientTrackingEnabled && (
                <SliderRow
                  label="Cỡ chữ tên khách"
                  value={watermark.trackingFontScale ?? DEFAULT_TRACKING_FONT_SCALE}
                  min={0.2}
                  max={1.2}
                  step={0.02}
                  display={`${Math.round((watermark.trackingFontScale ?? DEFAULT_TRACKING_FONT_SCALE) * 100)}%`}
                  onChange={(v) => onChangeWatermark({ trackingFontScale: v })}
                />
              )}

              <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={watermark.showCornerStamp}
                  onChange={(e) =>
                    onChangeWatermark({ showCornerStamp: e.target.checked })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>Hiện dòng bản quyền góc dưới</span>
              </label>
              {watermark.showCornerStamp && (
                <input
                  type="text"
                  value={watermark.cornerText}
                  onChange={(e) =>
                    onChangeWatermark({ cornerText: e.target.value })
                  }
                  className="w-full px-3 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs text-[#F4F3EF]"
                />
              )}

              <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={watermark.showPhotoCode}
                  onChange={(e) =>
                    onChangeWatermark({ showPhotoCode: e.target.checked })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>In mã ảnh gốc (vd: DSC_0001) để khách báo chọn</span>
              </label>
              {watermark.showPhotoCode && (
                <div className="text-[11px] text-[#71717A] -mt-1.5 pl-6">
                  Lấy theo tên file gốc, bỏ đuôi mở rộng. Hiện ở góc dưới bên phải ảnh và
                  giống nhau trên xem trước, lưu máy và xuất Drive.
                </div>
              )}

              {watermark.showCornerStamp && (
                <SliderRow
                  label="Cỡ chữ dòng bản quyền"
                  value={watermark.cornerFontSize ?? DEFAULT_CORNER_FONT_SIZE}
                  min={8}
                  max={48}
                  step={1}
                  display={`${watermark.cornerFontSize ?? DEFAULT_CORNER_FONT_SIZE} px`}
                  onChange={(v) => onChangeWatermark({ cornerFontSize: v })}
                />
              )}
              {watermark.showPhotoCode && (
                <SliderRow
                  label="Cỡ chữ mã ảnh gốc"
                  value={
                    watermark.photoCodeFontSize ??
                    watermark.cornerFontSize ??
                    DEFAULT_CORNER_FONT_SIZE
                  }
                  min={8}
                  max={48}
                  step={1}
                  display={`${
                    watermark.photoCodeFontSize ??
                    watermark.cornerFontSize ??
                    DEFAULT_CORNER_FONT_SIZE
                  } px`}
                  onChange={(v) => onChangeWatermark({ photoCodeFontSize: v })}
                />
              )}

              <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.addProofBorder}
                  onChange={(e) =>
                    onChangeProtection({ addProofBorder: e.target.checked })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>Đóng khung tối bảo vệ quanh ảnh</span>
              </label>
            </section>
          </>
        )}

        {tab === 'export' && (
          <>
            {/* Export Resolution & Compression */}
            <section className="space-y-3">
              <ResizeControls
                protection={protection}
                onChangeProtection={onChangeProtection}
                watermark={watermark}
                samplePhoto={samplePhoto}
                targetPhotos={targetPhotos}
              />
              <div className="text-[11px] text-[#71717A]">
                EXIF, GPS và thông số máy ảnh luôn được xoá sạch tự động khi xuất.
              </div>
            </section>

            <hr className="border-white/[0.07]" />

            {/* Viewer Protection */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-[#E5A93B]" />
                <h3 className="text-[13px] font-semibold text-[#F4F3EF]">
                  Khoá bảo vệ khi khách xem
                </h3>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.blockRightClick}
                  onChange={(e) =>
                    onChangeProtection({ blockRightClick: e.target.checked })
                  }
                  className="mt-0.5 accent-[#E5A93B]"
                />
                <span>Chặn chuột phải, kéo thả và lưu ảnh</span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.blockShortcuts}
                  onChange={(e) =>
                    onChangeProtection({ blockShortcuts: e.target.checked })
                  }
                  className="mt-0.5 accent-[#E5A93B]"
                />
                <span>Chặn Ctrl+S, Ctrl+P, Ctrl+U và cảnh báo PrintScreen</span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={protection.blurOnFocusLoss}
                  onChange={(e) =>
                    onChangeProtection({ blurOnFocusLoss: e.target.checked })
                  }
                  className="mt-0.5 accent-[#E5A93B]"
                />
                <span>Tự làm mờ khi rời cửa sổ / chụp màn hình</span>
              </label>
            </section>

            <hr className="border-white/[0.07]" />

            <button
              type="button"
              onClick={onOpenExportView}
              className="w-full py-2.5 px-4 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold transition-colors cursor-pointer"
            >
              Mở xuất Link Google Drive
            </button>
          </>
        )}
      </div>
      {footer}
    </aside>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#A1A1AA]">{label}</span>
        <span className="font-mono tabular-nums text-[#E4E4E7]">{display}</span>
      </div>
      <input
        type="range"
        className="studio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}

interface CollapsibleSectionProps {
  title: string;
  open: boolean;
  onToggle: () => void;
  icon?: React.ReactNode;
  badge?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}

function CollapsibleSection({
  title,
  open,
  onToggle,
  icon,
  badge,
  rightSlot,
  children,
}: CollapsibleSectionProps) {
  return (
    <section className="rounded-lg bg-[#141416] border border-white/[0.08] overflow-hidden">
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
        className="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03] transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <ChevronRight
            className={`w-3.5 h-3.5 text-[#A1A1AA] shrink-0 transition-transform duration-150 ${
              open ? 'rotate-90 text-[#E5A93B]' : ''
            }`}
          />
          {icon}
          <h3 className="text-[12.5px] font-semibold text-[#F4F3EF] truncate">
            {title}
          </h3>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {rightSlot}
          {badge && (
            <span className="section-badge text-[10px] font-mono text-[#A1A1AA] px-1.5 py-0.5 rounded bg-black/40 border border-white/[0.06]">
              {badge}
            </span>
          )}
        </div>
      </div>
      {open && (
        <div className="px-3 pb-3 pt-2 border-t border-white/[0.06] space-y-2.5">
          {children}
        </div>
      )}
    </section>
  );
}
