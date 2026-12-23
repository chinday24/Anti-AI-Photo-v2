import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, FileDown, ImageOff, Loader2, RotateCcw, X } from 'lucide-react';
import {
  buildErrorReportCsv,
  canRetryItem,
  countJob,
  MAX_EXPORT_ATTEMPTS,
  type ExportItem,
  type ExportJob,
} from '../utils/exportRetry';

const MAX_ROWS = 200;
const fmt = (n: number) => n.toLocaleString('vi-VN');

function downloadReport(job: ExportJob): void {
  const url = URL.createObjectURL(new Blob([buildErrorReportCsv(job)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `bao-cao-loi-${job.target === 'drive' ? 'drive' : 'luu-may'}-${new Date(job.createdAt).toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function titleOf(job: ExportJob): string {
  if (job.mode === 'overwrite') return `Lưu đè tại "${job.targetName}"`;
  if (job.mode === 'zip') return `File ZIP "${job.targetName}"`;
  if (job.mode === 'drive') return `Album "${job.album?.name ?? job.targetName}"`;
  return `Lưu vào "${job.targetName}"`;
}

interface ExportResultPanelProps {
  job: ExportJob;
  disabled?: boolean;
  detail?: string;
  actions?: ReactNode;
  onRetry: (ids?: string[]) => void;
  onDismiss: () => void;
}

export function ExportResultPanel({ job, disabled = false, detail, actions, onRetry, onDismiss }: ExportResultPanelProps) {
  const { total, success, failed, waiting } = countJob(job);
  const failedItems = job.items.filter((i) => i.status === 'failed' || (i.status === 'retrying' && i.error));
  const retryable = failedItems.filter(canRetryItem).length;
  const hasReport = job.items.some((i) => i.error);
  const clean = failed === 0 && waiting === 0;
  const locked = disabled || job.running;
  const pct = (n: number) => `${total > 0 ? (n / total) * 100 : 0}%`;

  const badge = job.running
    ? 'Đang thử lại'
    : job.cancelled || waiting > 0
      ? 'Đã dừng sớm'
      : 'Đã hoàn tất';

  const rowState = (item: ExportItem) =>
    item.status === 'retrying' ? 'Đang thử lại' : item.attempts >= MAX_EXPORT_ATTEMPTS ? 'Hết lượt' : 'Thất bại';

  return (
    <div className={`rounded-xl border p-5 space-y-3.5 ${clean ? 'bg-[#101A14] border-[#22C55E]/40' : 'bg-[#1A1610] border-[#E5A93B]/45'}`}>
      <div className="flex items-start gap-2.5">
        {clean ? (
          <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="w-4 h-4 text-[#E5A93B] shrink-0 mt-0.5" />
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[#F4F3EF]">Kết quả xử lý ảnh</span>
            <span className="px-2 py-0.5 rounded-full bg-[#22C55E]/15 text-[#4ADE80] text-[10px] font-semibold">{badge}</span>
          </div>
          <div className="text-[11px] text-[#A1A1AA] break-words">
            {titleOf(job)}
            {detail ? ` · ${detail}` : ''}
          </div>
        </div>
        {!job.running && (
          <button type="button" onClick={onDismiss} title="Đóng kết quả" aria-label="Đóng kết quả" className="p-1 rounded text-[#71717A] hover:text-[#F4F3EF] cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {[
          { label: 'Thành công', value: success, color: 'text-[#4ADE80]' },
          { label: 'Thất bại', value: failed, color: failed > 0 ? 'text-red-400' : 'text-[#71717A]' },
          { label: 'Tổng ảnh', value: total, color: 'text-[#F4F3EF]' },
        ].map((t) => (
          <div key={t.label} className="rounded-lg bg-black/25 border border-white/[0.06] px-2 py-2 text-center">
            <div className={`text-lg font-bold font-mono tabular-nums ${t.color}`}>{fmt(t.value)}</div>
            <div className="text-[10px] text-[#A1A1AA]">{t.label}</div>
          </div>
        ))}
      </div>

      <div className="h-2 rounded-full bg-white/10 overflow-hidden flex">
        <div className="h-full bg-green-500 transition-all duration-150" style={{ width: pct(success) }} />
        <div className="h-full bg-red-500 transition-all duration-150" style={{ width: pct(failed) }} />
      </div>

      {waiting > 0 && !job.running && (
        <p className="text-[11px] text-[#A1A1AA]">{fmt(waiting)} ảnh chưa xử lý vì đã dừng sớm.</p>
      )}

      {failedItems.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[#F4F3EF]">Danh sách ảnh thất bại ({fmt(failedItems.length)})</div>
          <div className="rounded-lg bg-black/25 border border-white/[0.08] max-h-[240px] overflow-y-auto studio-scroll divide-y divide-white/5">
            {failedItems.slice(0, MAX_ROWS).map((item) => (
              <div key={item.id} className="flex items-center gap-2 px-2.5 py-2">
                <ImageOff className="w-4 h-4 text-red-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[#F4F3EF] truncate" title={item.folder ? `${item.folder}/${item.name}` : item.name}>
                    {item.name}
                  </div>
                  <div className="text-[11px] text-[#A1A1AA] break-words">
                    {item.error} · đã thử {item.attempts}/{MAX_EXPORT_ATTEMPTS}
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 text-[10px] font-medium whitespace-nowrap">
                  {rowState(item)}
                </span>
                {item.status === 'retrying' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5A93B] shrink-0" />
                ) : (
                  canRetryItem(item) && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => onRetry([item.id])}
                      title="Thử lại ảnh này"
                      aria-label={`Thử lại ${item.name}`}
                      className="p-1.5 rounded-md bg-[#222228] hover:bg-[#2C2C34] text-[#E5A93B] disabled:opacity-45 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
          {failedItems.length > MAX_ROWS && (
            <p className="text-[11px] text-[#A1A1AA]">
              Đang hiện {MAX_ROWS} ảnh đầu. Xuất báo cáo để xem đủ.
            </p>
          )}
          {job.restored && (
            <p className="text-[11px] text-[#A1A1AA]">
              Kết quả từ lần mở trước. Muốn thử lại, hãy thêm lại các ảnh lỗi (đúng thư mục) và chỉnh sửa lại nếu cần.
            </p>
          )}
          {retryable === 0 && !job.running && (
            <p className="text-[11px] text-[#A1A1AA]">
              Các ảnh này đã hết {MAX_EXPORT_ATTEMPTS} lần thử. Hãy xử lý nguyên nhân rồi chọn ảnh và xuất lại như bình thường.
            </p>
          )}
        </div>
      )}

      {retryable > 0 && (
        <button
          type="button"
          disabled={locked}
          onClick={() => onRetry()}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] disabled:opacity-50 text-[#0B0B0C] text-sm font-semibold transition-colors cursor-pointer"
        >
          <RotateCcw className={`w-4 h-4 ${job.running ? 'animate-spin' : ''}`} />
          <span>{job.running ? 'Đang thử lại...' : `Thử lại tất cả ảnh lỗi (${fmt(retryable)})`}</span>
        </button>
      )}

      {(hasReport || actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {hasReport && (
            <button
              type="button"
              onClick={() => downloadReport(job)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#222228] hover:bg-[#2C2C34] border border-white/[0.12] text-xs font-medium text-[#F4F3EF] transition-colors cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Xuất báo cáo lỗi</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
