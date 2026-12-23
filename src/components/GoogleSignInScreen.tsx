import { ExternalLink, HardDrive, ShieldCheck, Stamp, X } from 'lucide-react';
import type { AuthNotice, SavedGoogleAccount } from '../services/googleAuth';

interface GoogleSignInScreenProps {
  onSignIn: () => void;
  onSelectAccount?: (email: string) => void;
  onRemoveAccount?: (email: string) => void;
  savedAccounts?: SavedGoogleAccount[];
  isSigningIn: boolean;
  notice: AuthNotice | null;
}

export function GoogleSignInScreen({
  onSignIn,
  onSelectAccount,
  onRemoveAccount,
  savedAccounts = [],
  isSigningIn,
  notice,
}: GoogleSignInScreenProps) {
  const isInIframe =
    typeof window !== 'undefined' && window.self !== window.top;
  const currentUrl =
    typeof window !== 'undefined' ? window.location.href : '';

  return (
    <div className="min-h-screen bg-[#0B0B0C] text-[#F4F3EF] flex flex-col">
      <header className="h-[60px] flex items-center justify-between px-6 border-b border-white/[0.08] bg-[#0E0E10]">
        <span className="text-lg font-bold tracking-tight text-[#F4F3EF]">
          Anti AI Photo
        </span>
        <span className="text-xs text-[#A1A1AA]">
          Đóng dấu chéo &amp; xuất link Google Drive
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-[460px] rounded-2xl bg-[#141416] border border-white/[0.1] p-8 space-y-6">
          <div className="space-y-2.5 text-center">
            <h1 className="text-2xl font-bold tracking-tight text-[#F4F3EF] [text-wrap:balance]">
              Kết nối Google Drive để xuất link gửi khách
            </h1>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              Đăng nhập Google để tải ảnh đã đóng dấu watermark chéo và bảo vệ Anti-AI thẳng lên thư mục Google Drive riêng, sau đó sao chép link gửi khách xem ngay.
            </p>
          </div>

          <div className="space-y-3 pt-1 text-xs text-[#D4D4D8]">
            <div className="flex items-start gap-3">
              <Stamp className="w-4 h-4 text-[#E5A93B] mt-0.5 shrink-0" />
              <span>Dán ảnh (Ctrl+V), tải 1 file, thư mục có thư mục con hoặc gói ZIP.</span>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-[#E5A93B] mt-0.5 shrink-0" />
              <span>Lớp Anti-AI, xoá EXIF và khoá tải/in/sao chép trực tiếp trên Google Drive.</span>
            </div>
            <div className="flex items-start gap-3">
              <HardDrive className="w-4 h-4 text-[#E5A93B] mt-0.5 shrink-0" />
              <span>Chỉ quản lý thư mục do ứng dụng tạo, không đọc các tệp khác trong Drive của bạn.</span>
            </div>
          </div>

          {notice && (
            <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 leading-relaxed space-y-2.5">
              <p>{notice.message}</p>
              {notice.code && (
                <div className="font-mono text-[11px] text-red-300/80">
                  Mã lỗi: {notice.code}
                </div>
              )}
              {(notice.actionUrl || notice.showOpenInNewTab) && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {notice.actionUrl && (
                    <a
                      href={notice.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 text-[#F4F3EF] font-medium transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{notice.actionLabel || 'Mở hướng dẫn khắc phục'}</span>
                    </a>
                  )}
                  {notice.showOpenInNewTab && currentUrl && (
                    <a
                      href={currentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Mở ứng dụng ở tab mới</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {savedAccounts.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-medium text-[#A1A1AA]">
                Tài khoản Google đã lưu (chọn nhanh)
              </div>
              <div className="space-y-1.5 max-h-[180px] overflow-y-auto studio-scroll pr-0.5">
                {savedAccounts.map((acc) => (
                  <div
                    key={acc.email}
                    className="flex items-center gap-2.5 p-2 rounded-lg bg-[#1A1A1F] border border-white/[0.08] hover:border-[#E5A93B]/45 transition-colors"
                  >
                    <button
                      type="button"
                      disabled={isSigningIn}
                      onClick={() => onSelectAccount?.(acc.email)}
                      className="flex-1 flex items-center gap-2.5 min-w-0 text-left cursor-pointer disabled:opacity-60"
                    >
                      {acc.photoURL ? (
                        <img
                          src={acc.photoURL}
                          alt={acc.displayName}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-full object-cover border border-white/15 shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-[#E5A93B]/20 text-[#E5A93B] flex items-center justify-center font-semibold text-xs shrink-0">
                          {(acc.displayName || acc.email)[0].toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-[#F4F3EF] truncate">
                          {acc.displayName}
                        </div>
                        <div className="text-[11px] text-[#A1A1AA] truncate">
                          {acc.email}
                        </div>
                      </div>
                    </button>
                    {onRemoveAccount && (
                      <button
                        type="button"
                        disabled={isSigningIn}
                        onClick={() => onRemoveAccount(acc.email)}
                        title="Xoá khỏi danh sách nhanh"
                        className="p-1.5 rounded-md text-[#71717A] hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Official-style Sign in with Google button */}
          <button
            type="button"
            disabled={isSigningIn}
            onClick={onSignIn}
            className="w-full h-[46px] px-4 rounded-lg bg-white hover:bg-[#F3F4F6] disabled:opacity-60 text-[#1F1F1F] font-medium text-sm flex items-center justify-center gap-3 shadow-sm transition-colors cursor-pointer"
          >
            <svg
              version="1.1"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 48 48"
              className="w-5 h-5 shrink-0"
              style={{ display: 'block' }}
            >
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
              <path fill="none" d="M0 0h48v48H0z" />
            </svg>
            <span>
              {isSigningIn
                ? 'Đang kết nối Google Drive...'
                : notice
                  ? 'Đăng nhập & cấp lại quyền Drive'
                  : savedAccounts.length > 0
                    ? 'Đăng nhập bằng tài khoản Google khác'
                    : 'Đăng nhập bằng Google'}
            </span>
          </button>

          <div className="text-[11px] text-center text-[#71717A] leading-relaxed space-y-1.5">
            <p>
              Hỗ trợ lưu &amp; chuyển nhanh nhiều tài khoản Google khác nhau. Chỉ cần cấp quyền Drive một lần cho mỗi tài khoản.
            </p>
            {isInIframe && !notice?.showOpenInNewTab && currentUrl && (
              <p>
                Nếu cửa sổ đăng nhập bị chặn trong khung xem trước, hãy{' '}
                <a
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#E5A93B] hover:underline font-medium"
                >
                  mở ứng dụng ở tab mới
                </a>
                .
              </p>
            )}
          </div>
        </div>
      </main>
      <footer className="h-[34px] shrink-0 px-6 border-t border-white/[0.06] bg-[#0E0E10] flex items-center justify-center text-[11px] text-[#71717A]">
        © 2026 Chinh · Anti AI Photo — Bản quyền phần mềm thuộc về Chinh
      </footer>
    </div>
  );
}
