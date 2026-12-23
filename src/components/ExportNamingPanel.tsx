import { useMemo } from 'react';
import { Folder, FileImage } from 'lucide-react';
import type { PhotoItem } from '../types/studio';
import {
  formatDateStamp,
  planExportPaths,
  resolveFolderName,
  type ExportNamingConfig,
} from '../utils/exportNaming';

interface Props {
  naming: ExportNamingConfig;
  onChange: (patch: Partial<ExportNamingConfig>) => void;
  photos: PhotoItem[];
  albumTitle?: string;
  keepOriginalExt: boolean;
}

const inputCls =
  'w-full py-1.5 px-2 rounded-lg bg-[#19191D] border border-white/[0.08] text-xs text-[#E4E4E7] outline-none focus:border-[#E5A93B]/60 disabled:opacity-45';

function extOf(photo: PhotoItem, keepOriginalExt: boolean): string {
  const m = (photo.name || '').match(/\.(jpe?g|png|webp)$/i);
  return keepOriginalExt && m ? m[1].toLowerCase() : 'jpg';
}

export function ExportNamingPanel({ naming, onChange, photos, albumTitle, keepOriginalExt }: Props) {
  const plan = useMemo(
    () => (photos.length ? planExportPaths(photos, naming, { albumTitle }) : []),
    [photos, naming, albumTitle]
  );

  const folderPreview = resolveFolderName(naming.folderName, { albumTitle });
  const disabled = !naming.enabled;

  const rows = plan.map((p, i) => ({
    folder: p.folder,
    file: `${p.baseName}.${extOf(photos[i], keepOriginalExt)}`,
  }));
  const shown = rows.length > 6 ? [...rows.slice(0, 4), null, rows[rows.length - 1]] : rows;

  // Group by folder for the structure preview
  const folderCount = new Set(rows.map((r) => r.folder)).size;

  return (
    <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
      <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
        <span className="text-sm font-semibold text-[#F4F3EF]">Tuỳ chỉnh tên file & thư mục xuất</span>
        <input
          type="checkbox"
          checked={naming.enabled}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          className="accent-[#E5A93B]"
        />
      </label>
      {disabled && (
        <p className="text-[11px] text-[#71717A]">Đang tắt: giữ nguyên cách đặt tên và cấu trúc thư mục hiện tại.</p>
      )}

      <fieldset disabled={disabled} className={`space-y-4 ${disabled ? 'opacity-50' : ''}`}>
        {/* File name */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#F6D58E]">Tên file</div>
          <div className="grid grid-cols-2 gap-2">
            {(['original', 'custom'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChange({ nameMode: m })}
                className={`py-1.5 rounded-lg border text-xs cursor-pointer ${
                  naming.nameMode === m
                    ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F6D58E]'
                    : 'bg-[#19191D] border-white/[0.08] text-[#E4E4E7]'
                }`}
              >
                {m === 'original' ? 'Giữ tên gốc' : 'Đặt tên mới'}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px] text-[#A1A1AA]">
              Tiền tố
              <input className={inputCls} value={naming.prefix} placeholder="vd: Anh" onChange={(e) => onChange({ prefix: e.target.value })} />
            </label>
            <label className="space-y-1 text-[11px] text-[#A1A1AA]">
              Tên chính {naming.nameMode === 'original' && '(dùng tên gốc)'}
              <input
                className={inputCls}
                value={naming.mainName}
                disabled={naming.nameMode === 'original'}
                placeholder="vd: khach"
                onChange={(e) => onChange({ mainName: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#A1A1AA]">
              Hậu tố
              <input className={inputCls} value={naming.suffix} placeholder="vd: Studio" onChange={(e) => onChange({ suffix: e.target.value })} />
            </label>
            <label className="space-y-1 text-[11px] text-[#A1A1AA]">
              Ký tự phân cách
              <input className={inputCls} value={naming.separator} maxLength={4} placeholder="_" onChange={(e) => onChange({ separator: e.target.value })} />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={naming.numbering}
              onChange={(e) => onChange({ numbering: e.target.checked })}
              className="accent-[#E5A93B]"
            />
            Tự động đánh số thứ tự
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px] text-[#A1A1AA]">
              Số bắt đầu
              <input
                type="number"
                min={0}
                className={inputCls}
                disabled={!naming.numbering}
                value={naming.startNumber}
                onChange={(e) => onChange({ startNumber: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#A1A1AA]">
              Số chữ số
              <select
                className={inputCls}
                disabled={!naming.numbering}
                value={naming.digits}
                onChange={(e) => onChange({ digits: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5, 6].map((d) => (
                  <option key={d} value={d}>
                    {d} ({'0'.repeat(d - 1)}1)
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Folder */}
        <div className="space-y-2 pt-3 border-t border-white/[0.07]">
          <div className="text-[11px] font-semibold text-[#F6D58E]">Thư mục</div>
          <input
            className={inputCls}
            value={naming.folderName}
            placeholder="vd: Bộ ảnh Tết 2026 - Khách Lan"
            onChange={(e) => onChange({ folderName: e.target.value })}
          />
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button type="button" className="px-2 py-1 rounded-md bg-[#19191D] border border-white/[0.08] text-[#E4E4E7] cursor-pointer" onClick={() => onChange({ folderName: `${naming.folderName}{ngay}` })}>
              + Ngày ({formatDateStamp()})
            </button>
            <button type="button" className="px-2 py-1 rounded-md bg-[#19191D] border border-white/[0.08] text-[#E4E4E7] cursor-pointer" onClick={() => onChange({ folderName: `${naming.folderName}{album}` })}>
              + Bộ ảnh{albumTitle ? ` (${albumTitle})` : ''}
            </button>
          </div>
          <label className="flex items-start gap-2 text-xs text-[#D4D4D8] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={naming.singleFolder}
              onChange={(e) => onChange({ singleFolder: e.target.checked })}
              className="accent-[#E5A93B] mt-0.5"
            />
            <span>
              Gom tất cả ảnh vào một thư mục duy nhất
              <span className="block text-[11px] text-[#71717A]">
                {naming.singleFolder
                  ? 'Không tạo thư mục con.'
                  : 'Tắt: giữ nguyên cấu trúc thư mục con hiện tại.'}
              </span>
            </span>
          </label>
          {naming.singleFolder && !folderPreview && (
            <p className="text-[11px] text-amber-300">Chưa nhập tên thư mục: ảnh sẽ lưu thẳng vào thư mục bạn chọn.</p>
          )}
        </div>
      </fieldset>

      {/* Preview */}
      <div className="pt-3 border-t border-white/[0.07] space-y-1.5">
        <div className="text-[11px] font-semibold text-[#F6D58E]">
          Xem trước ({photos.length} ảnh{folderCount > 1 ? `, ${folderCount} thư mục` : ''})
        </div>
        {photos.length === 0 ? (
          <p className="text-[11px] text-[#71717A]">Chưa chọn ảnh nào.</p>
        ) : (
          <div className="rounded-lg bg-[#0B0B0D] border border-white/[0.06] p-2.5 font-mono text-[11px] text-[#D4D4D8] space-y-0.5 overflow-hidden">
            {naming.enabled && naming.singleFolder && folderPreview && (
              <div className="flex items-center gap-1.5 text-[#F6D58E]">
                <Folder className="w-3.5 h-3.5" />
                <span className="truncate">{folderPreview}</span>
              </div>
            )}
            {shown.map((r, i) =>
              r ? (
                <div key={i} className="flex items-center gap-1.5 truncate" style={{ paddingLeft: naming.enabled && naming.singleFolder && folderPreview ? 14 : 0 }}>
                  <FileImage className="w-3 h-3 shrink-0 text-[#71717A]" />
                  <span className="truncate">
                    {!(naming.enabled && naming.singleFolder) && r.folder ? `${r.folder}/` : ''}
                    {r.file}
                  </span>
                </div>
              ) : (
                <div key={i} className="pl-4 text-[#52525B]">… {rows.length - 5} ảnh khác …</div>
              )
            )}
          </div>
        )}
        <p className="text-[10px] text-[#52525B]">
          Tên tránh trùng: nếu trùng sẽ thêm _2, _3… và không ghi đè file đã có. Tên gốc của ảnh nguồn không bị đổi.
        </p>
      </div>
    </section>
  );
}
