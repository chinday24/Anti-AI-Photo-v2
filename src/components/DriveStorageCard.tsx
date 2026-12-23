import { HardDrive, RefreshCw } from 'lucide-react';
import type { DriveStorageQuota } from '../services/googleDrive';

function formatStorage(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Math.max(0, bytes);
  let u = 0;
  while (value >= 1024 && u < units.length - 1) {
    value /= 1024;
    u += 1;
  }
  return `${value.toLocaleString('vi-VN', { maximumFractionDigits: u >= 3 ? 2 : 0 })} ${units[u]}`;
}

interface DriveStorageCardProps {
  quota: DriveStorageQuota | null;
  loading: boolean;
  error: string | null;
  selectedBytes: number;
  onRefresh: () => void;
}

export function DriveStorageCard({ quota, loading, error, selectedBytes, onRefresh }: DriveStorageCardProps) {
  const limit = quota?.limit ?? null;
  const free = quota && limit !== null ? Math.max(0, limit - quota.usage) : null;
  const pct = quota && limit ? Math.min(100, (quota.usage / limit) * 100) : 0;
  const barColor = pct >= 95 ? 'bg-red-500' : pct >= 80 ? 'bg-orange-500' : 'bg-green-500';

  return (
    <div className="rounded-lg bg-[#0D0D10] border border-white/[0.08] p-3 space-y-2">
      <div className="flex items-center gap-2">
        <HardDrive className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
        <span className="text-xs font-semibold text-[#F4F3EF] flex-1">Dung lượng Google Drive</span>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          title="Cập nhật dung lượng"
          aria-label="Cập nhật dung lượng Google Drive"
          className="p-1 rounded text-[#A1A1AA] hover:text-[#F4F3EF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {quota ? (
        <>
          {limit !== null && (
            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
              <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-x-3 text-[11px] text-[#A1A1AA] tabular-nums">
            <span>
              Đã dùng {formatStorage(quota.usage)}
              {limit !== null ? ` / ${formatStorage(limit)}` : ' (không giới hạn)'}
            </span>
            {free !== null && <span className="font-semibold text-[#F4F3EF]">Còn trống {formatStorage(free)}</span>}
          </div>
          {quota.trash > 0 && (
            <p className="text-[11px] text-[#71717A]">Thùng rác Drive đang chiếm {formatStorage(quota.trash)}.</p>
          )}
          {free !== null && selectedBytes > free && (
            <p className="text-[11px] text-red-400">
              Ảnh gốc đã chọn nặng {formatStorage(selectedBytes)}, có thể không đủ chỗ trên Drive.
            </p>
          )}
        </>
      ) : (
        !error && <p className="text-[11px] text-[#71717A]">{loading ? 'Đang kiểm tra...' : 'Chưa có dữ liệu.'}</p>
      )}
      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  );
}
