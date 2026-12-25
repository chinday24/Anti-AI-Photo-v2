import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  KeyRound,
  LogOut,
  RefreshCw,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatDateTimeVi,
  formatRemainingTime,
  normalizeLicenseKeyInput,
  type CachedLicenseState,
  type CachedTrialState,
  type LicenseVerifyOutcome,
} from '../services/licenseService';
import {
  formatCountdownMs,
  type AccessEvaluation,
} from '../utils/licensingLogic';
import type { ResolvedMachineIdentity } from '../services/machineId';

interface LicenseKeyModalProps {
  open: boolean;
  machineIdentity: ResolvedMachineIdentity;
  trialState: CachedTrialState | null;
  activeLicense: CachedLicenseState | null;
  accessStatus: AccessEvaluation;
  verifying: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onActivateKey: (rawKey: string) => Promise<LicenseVerifyOutcome>;
  onRecheckLicense: () => Promise<void>;
  onClearLicense: () => void;
}

export function LicenseKeyModal({
  open,
  machineIdentity,
  trialState,
  activeLicense,
  accessStatus,
  verifying,
  errorMessage,
  onClose,
  onActivateKey,
  onRecheckLicense,
  onClearLicense,
}: LicenseKeyModalProps) {
  const [keyInput, setKeyInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!open) {
      setLocalError(null);
      setSuccessMsg(null);
    }
  }, [open]);

  if (!open) return null;

  const isLicensed = accessStatus.mode === 'licensed' && Boolean(activeLicense);
  const isTrialActive = accessStatus.mode === 'trial_active';
  const isOutputLocked = !accessStatus.canOutput;
  const displayError = localError || errorMessage || null;

  const handleCopyMachineId = async () => {
    try {
      await navigator.clipboard.writeText(machineIdentity.machineId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      setCopiedId(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMsg(null);
    const cleaned = normalizeLicenseKeyInput(keyInput);
    if (!cleaned) {
      setLocalError('Vui lòng nhập mã License Key.');
      return;
    }
    const outcome = await onActivateKey(cleaned);
    if (outcome.ok) {
      setKeyInput('');
      setSuccessMsg(
        outcome.license.isLifetime
          ? 'Kích hoạt thành công gói Vĩnh viễn!'
          : `Kích hoạt thành công! ${formatRemainingTime(outcome.license)}.`
      );
    } else {
      setLocalError(outcome.message);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#070708]/84 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="license-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[470px] rounded-2xl bg-[#121216] border border-white/[0.12] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                isOutputLocked
                  ? 'bg-red-500/15 border-red-500/35'
                  : isLicensed
                    ? 'bg-emerald-500/15 border-emerald-500/35'
                    : 'bg-[#E5A93B]/15 border-[#E5A93B]/35'
              }`}
            >
              <KeyRound
                className={`w-5 h-5 ${
                  isOutputLocked
                    ? 'text-red-400'
                    : isLicensed
                      ? 'text-emerald-400'
                      : 'text-[#E5A93B]'
                }`}
              />
            </div>
            <div>
              <h2
                id="license-modal-title"
                className="text-base font-semibold text-[#F4F3EF]"
              >
                {isOutputLocked
                  ? 'Cần nhập License Key để xuất ảnh'
                  : 'Bản quyền & Dùng thử Anti AI Photo'}
              </h2>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                {isOutputLocked
                  ? 'Bạn vẫn xem và chỉnh sửa được, nhưng xuất ảnh đã bị tạm khoá'
                  : 'Mỗi máy tính được dùng thử 1 giờ miễn phí theo mã CPU'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ bản quyền"
            className="w-8 h-8 rounded-lg hover:bg-white/[0.08] text-[#A1A1AA] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Output Locked Warning Banner */}
          {isOutputLocked && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 flex items-start gap-2.5 text-xs text-red-200 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-red-100">
                  Đã khoá chức năng xuất ảnh (Copy / Lưu máy / ZIP / Drive)
                </div>
                <p className="mt-0.5 text-red-200/90">{accessStatus.reasonMessage}</p>
              </div>
            </div>
          )}

          {/* Active Trial Status Card */}
          {isTrialActive && (
            <div className="rounded-xl bg-[#1D180F] border border-[#E5A93B]/35 p-4 flex items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F6D58E]">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span>Đang dùng thử miễn phí (1 giờ)</span>
                </div>
                <div className="text-[11px] text-[#A1A1AA]">
                  Hết hạn lúc {formatDateTimeVi(trialState?.expiresAtMs ?? accessStatus.expiresAtMs)}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono text-lg font-bold tabular-nums text-[#E5A93B]">
                  {formatCountdownMs(accessStatus.remainingMs)}
                </div>
                <div className="text-[10px] text-[#A1A1AA]">còn lại</div>
              </div>
            </div>
          )}

          {/* Active License Card */}
          {isLicensed && activeLicense && (
            <div className="rounded-xl bg-[#101812] border border-[#22C55E]/30 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
                  <span className="text-xs font-semibold text-[#BBF7D0]">
                    Bản quyền đang hoạt động
                  </span>
                </div>
                <span className="text-[11px] font-mono text-[#86EFAC]">
                  {formatRemainingTime(activeLicense)}
                </span>
              </div>

              <div className="rounded-lg bg-black/35 border border-white/[0.07] px-3 py-2 font-mono text-sm text-[#F4F3EF] tracking-wider select-all">
                {activeLicense.key}
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] text-[#A1A1AA]">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#71717A]" />
                  <span>
                    {activeLicense.isLifetime
                      ? 'Không giới hạn'
                      : formatDateTimeVi(activeLicense.expiresAtMs)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-[#71717A]" />
                  <span>
                    {activeLicense.boundCount}/{activeLicense.maxDevices} thiết bị
                  </span>
                </div>
              </div>

              {activeLicense.label && (
                <div className="text-[11px] text-[#A1A1AA]">
                  Gói: <span className="text-[#F4F3EF]">{activeLicense.label}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void onRecheckLicense()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#F4F3EF] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`}
                  />
                  Kiểm tra lại
                </button>
                <button
                  type="button"
                  onClick={onClearLicense}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-red-500/15 text-xs font-medium text-[#A1A1AA] hover:text-red-300 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Gỡ key khỏi máy
                </button>
              </div>
            </div>
          )}

          {/* Revoked / Locked License Card */}
          {accessStatus.mode === 'license_revoked' && activeLicense && (
            <div className="rounded-xl bg-[#1A1111] border border-red-500/30 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-red-200">
                  Key hiện tại đang bị khoá
                </span>
                <span className="font-mono text-[11px] text-red-300/90">
                  Đã khoá
                </span>
              </div>
              <div className="rounded-lg bg-black/35 border border-white/[0.07] px-3 py-2 font-mono text-sm text-[#F4F3EF] tracking-wider select-all">
                {activeLicense.key}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void onRecheckLicense()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#F4F3EF] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`}
                  />
                  Kiểm tra lại
                </button>
                <button
                  type="button"
                  onClick={onClearLicense}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-red-500/15 text-xs font-medium text-[#A1A1AA] hover:text-red-300 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Gỡ key khỏi máy
                </button>
              </div>
            </div>
          )}

          {window.antiAiDesktop?.demoV3 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <b>V3 DEMO · Dữ liệu thử riêng</b>
              <p className="mt-1">Sao chép mã CPU ở dưới, tạo key trong Admin Demo rồi nhập key vào app.</p>
              <button type="button" className="mt-2 px-3 py-2 rounded-lg bg-amber-500 text-black font-semibold"
                onClick={() => void window.antiAiDesktop?.openDemoV3Admin?.()}>Mở Admin V3 Demo</button>
            </div>
          )}
          {/* Machine CPU Hardware ID Box */}
          <div className="rounded-xl bg-[#0B0B0E] border border-white/[0.09] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
                <Cpu className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
                <span>
                  {machineIdentity.source === 'hardware_cpu'
                    ? 'Mã CPU định danh máy tính'
                    : 'Mã định danh thiết bị (trình duyệt)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyMachineId()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-[#E4E4E7] transition-colors cursor-pointer"
              >
                {copiedId ? (
                  <>
                    <Check className="w-3 h-3 text-[#4ADE80]" />
                    <span className="text-[#86EFAC]">Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 text-[#A1A1AA]" />
                    <span>Chép mã</span>
                  </>
                )}
              </button>
            </div>
            <div
              data-testid="machine-cpu-id"
              className="font-mono text-sm font-semibold tracking-wider text-[#F4F3EF] select-all"
            >
              {machineIdentity.machineId}
            </div>
            <div className="text-[10px] text-[#71717A] leading-snug">
              {machineIdentity.cpuLabel}
              {machineIdentity.source === 'browser_fallback'
                ? ' · Bản cài Windows (.exe) tự đọc trực tiếp mã CPU phần cứng.'
                : ' · Gửi mã này khi cần mua hoặc gia hạn License Key.'}
            </div>
          </div>

          {/* Activate / Switch Key Form */}
          <form onSubmit={handleSubmit} className="space-y-3 pt-1">
            <label
              htmlFor="license-key-input"
              className="block text-xs font-medium text-[#D4D4D8]"
            >
              {isLicensed ? 'Đổi sang License Key khác' : 'Nhập mã License Key'}
            </label>
            <input
              id="license-key-input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value.toUpperCase());
                if (localError) setLocalError(null);
              }}
              placeholder="AAP-XXXX-XXXX-XXXX"
              className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0D] border border-white/[0.12] focus:border-[#E5A93B] focus:outline-none font-mono text-sm tracking-wider text-[#F4F3EF] placeholder:text-[#52525B]"
            />

            {displayError && (
              <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-200 leading-relaxed">
                {displayError}
              </div>
            )}

            {successMsg && (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-200 flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={verifying}
              className="w-full h-11 rounded-xl bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {verifying ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Đang xác thực key...
                </>
              ) : (
                <>
                  <KeyRound className="w-4 h-4" />
                  {isLicensed ? 'Đổi & Kích hoạt key mới' : 'Kích hoạt ngay'}
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
