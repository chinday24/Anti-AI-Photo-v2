import { CheckCircle2, FolderOutput, HardDrive, Loader2, X } from 'lucide-react';

interface OutputProgress {
  current: number;
  total: number;
  label: string;
}

interface OutputActionBarProps {
  selectedCount: number;
  totalCount: number;
  /** Which output job is running right now (null = idle). */
  busyKind: 'drive' | 'local' | null;
  progress: OutputProgress | null;
  onSaveLocal?: () => void;
  onExportDrive: () => void;
  /** Stop the running job (the handler shows its own confirm dialog). */
  onCancelJob: () => void;
  /** Clear the export selection. */
  onClearSelection: () => void;
}

/**
 * Sticky output footer shown at the bottom-right of the Watermark workspace:
 * selection summary / progress, "Lưu về máy", "Xuất Drive" and "Hủy".
 * "Hủy" stops the running job when busy, otherwise clears the selection —
 * both ask for confirmation first.
 */
export function OutputActionBar({
  selectedCount,
  totalCount,
  busyKind,
  progress,
  onSaveLocal,
  onExportDrive,
  onCancelJob,
  onClearSelection,
}: OutputActionBarProps) {
  const busy = busyKind !== null;
  const nothingSelected = selectedCount === 0;
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;
  const fmt = (n: number) => n.toLocaleString('vi-VN');

  const handleCancel = () => {
    if (busy) {
      onCancelJob();
      return;
    }
    if (nothingSelected) return;
    const ok = window.confirm(
      `Bạn có chắc muốn HỦY chọn ${fmt(selectedCount)} ảnh không?\n\n` +
        'Ảnh vẫn nằm trong danh sách, chỉ bỏ dấu chọn xuất. Bạn sẽ phải chọn lại nếu muốn lưu hoặc xuất.'
    );
    if (ok) onClearSelection();
  };

  return (
    <div className="output-bar shrink-0 border-t border-white/[0.08] bg-[#0E0E10] p-3">
      <div className="output-bar-card rounded-xl border border-white/[0.08] bg-[#151518] p-2 space-y-2">
        {/* Summary / progress */}
        {busy && progress ? (
          <div className="space-y-1.5 px-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#F4F3EF] min-w-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5A93B] shrink-0" />
                <span className="truncate">
                  {busyKind === 'drive' ? 'Đang tải lên Drive' : 'Đang lưu về máy'}
                </span>
              </span>
              <span className="font-mono tabular-nums text-[#A1A1AA] shrink-0">
                {fmt(progress.current)}/{fmt(progress.total)} · {pct}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#E5A93B] transition-[width] duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            {progress.label && (
              <p className="text-[10px] text-[#A1A1AA] truncate" title={progress.label}>
                {progress.label}
              </p>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
              <CheckCircle2
                className={`w-3.5 h-3.5 ${nothingSelected ? 'text-[#71717A]' : 'text-[#E5A93B]'}`}
              />
              <span>
                <b className="text-[#F4F3EF] tabular-nums">{fmt(selectedCount)}</b>
                <span className="text-[#A1A1AA]">/{fmt(totalCount)} ảnh đã chọn</span>
              </span>
            </span>
          </div>
        )}

        {/* Actions */}
        <div className="grid grid-cols-2 gap-2">
          {onSaveLocal && (
            <button
              type="button"
              disabled={busy || nothingSelected}
              onClick={onSaveLocal}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-2 rounded-lg bg-[#1C1C22] hover:bg-[#26262E] border border-white/[0.14] disabled:opacity-45 disabled:cursor-not-allowed text-[#F4F3EF] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              title="Lưu ảnh đã chọn về máy tính"
            >
              <FolderOutput className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Lưu về máy</span>
            </button>
          )}
          <button
            type="button"
            disabled={!busy && nothingSelected}
            onClick={handleCancel}
            className={`output-bar-cancel inline-flex items-center justify-center gap-1.5 h-10 px-2 rounded-lg border border-[#EF4444]/40 bg-transparent hover:bg-[#EF4444]/10 disabled:opacity-40 disabled:cursor-not-allowed text-[#F87171] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              onSaveLocal ? '' : 'col-span-2'
            }`}
            title={busy ? 'Dừng tác vụ đang chạy' : 'Bỏ chọn tất cả ảnh'}
          >
            <X className="w-3.5 h-3.5" />
            <span>{busy ? 'Hủy tác vụ' : 'Hủy chọn'}</span>
          </button>
        </div>

        <button
          type="button"
          disabled={busy || nothingSelected}
          onClick={onExportDrive}
          className="w-full inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] disabled:opacity-45 disabled:cursor-not-allowed text-[#0B0B0C] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <HardDrive className="w-4 h-4" />
          <span>
            {busyKind === 'drive'
              ? 'Đang tải lên Drive...'
              : `Xuất Drive (${fmt(selectedCount)})`}
          </span>
        </button>
      </div>
    </div>
  );
}
