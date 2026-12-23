import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AdminKeysView } from './components/AdminKeysView';
import { formatGoogleAuthError } from './services/googleAuth';
import { licensingAuth } from './services/firebase';
import {
  checkIsAdminUser,
  resendAdminVerificationEmail,
  sendAdminPasswordReset,
  signInForAdmin,
  signInForAdminWithPassword,
} from './services/licenseService';

function getErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : '';
}

function formatPasswordAuthError(err: unknown): string {
  switch (getErrorCode(err)) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Email hoặc mật khẩu không đúng.';
    case 'auth/too-many-requests':
      return 'Thử quá nhiều lần. Vui lòng đợi vài phút rồi thử lại.';
    case 'auth/user-disabled':
      return 'Tài khoản này đã bị vô hiệu hoá.';
    case 'auth/operation-not-allowed':
      return 'Chưa bật đăng nhập Email/Password trong Firebase Console (Authentication → Sign-in method).';
    case 'auth/network-request-failed':
      return 'Lỗi mạng. Kiểm tra kết nối rồi thử lại.';
    default:
      return formatGoogleAuthError(err).message;
  }
}

export default function AdminApp() {
  const [adminUid, setAdminUid] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [adminEmailVerified, setAdminEmailVerified] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    kind: 'info' | 'success' | 'warn';
  } | null>(null);

  const notify = useCallback(
    (message: string, kind: 'info' | 'success' | 'warn' = 'info') => {
      setToast({ message, kind });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const applyUser = useCallback(async (fbUser: User) => {
    setAdminUid(fbUser.uid);
    setAdminEmail(fbUser.email);
    setAdminEmailVerified(fbUser.emailVerified);
    const role = await checkIsAdminUser(fbUser);
    setIsAdmin(role.isAdmin);
    setIsSuperAdmin(role.isSuperAdmin);
    return role;
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(licensingAuth, (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setAdminUid(null);
        setAdminEmail(null);
        setAdminEmailVerified(false);
        setIsAdmin(false);
        setIsSuperAdmin(false);
        return;
      }
      setAdminUid(fbUser.uid);
      setAdminEmail(fbUser.email);
      setAdminEmailVerified(fbUser.emailVerified);
      void checkIsAdminUser(fbUser).then((res) => {
        if (!active) return;
        setIsAdmin(res.isAdmin);
        setIsSuperAdmin(res.isSuperAdmin);
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const finishSignIn = useCallback(
    async (fbUser: User) => {
      const role = await applyUser(fbUser);
      if (role.isAdmin) {
        notify(`Đã đăng nhập quyền Admin (${fbUser.email}).`, 'success');
      } else if (!fbUser.emailVerified) {
        const msg = `Email ${fbUser.email} chưa được xác minh. Hãy mở email xác minh rồi đăng nhập lại.`;
        setAdminError(msg);
        notify(msg, 'warn');
      } else {
        const msg = `Tài khoản ${fbUser.email} không nằm trong danh sách Admin.`;
        setAdminError(msg);
        notify(msg, 'warn');
      }
    },
    [applyUser, notify]
  );

  const handleAdminSignIn = useCallback(async () => {
    setAdminBusy(true);
    setAdminError(null);
    try {
      const fbUser = await signInForAdmin();
      await finishSignIn(fbUser);
    } catch (err) {
      if (getErrorCode(err) === 'auth/unauthorized-domain') {
        const origin =
          typeof window !== 'undefined' ? window.location.origin : 'localhost';
        setAdminError(
          `Tên miền "${origin}" chưa được thêm vào Authorized domains của Firebase Authentication.`
        );
      } else {
        setAdminError(formatGoogleAuthError(err).message);
      }
    } finally {
      setAdminBusy(false);
    }
  }, [finishSignIn]);

  const handleAdminPasswordSignIn = useCallback(
    async (email: string, password: string) => {
      if (!email.trim() || !password) {
        setAdminError('Vui lòng nhập email và mật khẩu.');
        return;
      }
      setAdminBusy(true);
      setAdminError(null);
      try {
        const fbUser = await signInForAdminWithPassword(email, password);
        await finishSignIn(fbUser);
      } catch (err) {
        setAdminError(formatPasswordAuthError(err));
      } finally {
        setAdminBusy(false);
      }
    },
    [finishSignIn]
  );

  const handleAdminPasswordReset = useCallback(
    async (email: string) => {
      if (!email.trim()) {
        setAdminError('Nhập email vào ô đăng nhập trước khi bấm "Quên mật khẩu".');
        return;
      }
      setAdminBusy(true);
      setAdminError(null);
      try {
        await sendAdminPasswordReset(email);
      } catch (err) {
        // Do not reveal whether the account exists; only surface non-account errors.
        const code = getErrorCode(err);
        if (code !== 'auth/user-not-found' && code !== 'auth/invalid-email') {
          setAdminError(formatPasswordAuthError(err));
          setAdminBusy(false);
          return;
        }
      }
      notify(
        'Nếu email này có tài khoản, một thư đặt lại mật khẩu đã được gửi.',
        'info'
      );
      setAdminBusy(false);
    },
    [notify]
  );

  const handleResendVerification = useCallback(async () => {
    try {
      await resendAdminVerificationEmail();
      notify('Đã gửi lại email xác minh. Kiểm tra hộp thư (cả mục Spam).', 'success');
    } catch (err) {
      notify(
        getErrorCode(err) === 'auth/too-many-requests'
          ? 'Gửi quá nhiều lần, vui lòng đợi vài phút.'
          : 'Không thể gửi email xác minh.',
        'warn'
      );
    }
  }, [notify]);

  const handleAdminSignOut = useCallback(async () => {
    await licensingAuth.signOut();
    setAdminUid(null);
    setAdminEmail(null);
    setAdminEmailVerified(false);
    setIsAdmin(false);
    setIsSuperAdmin(false);
    notify('Đã đăng xuất tài khoản Admin.', 'info');
  }, [notify]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0B0C] text-[#F4F3EF]">
      <AdminKeysView
        standalone
        isAdmin={isAdmin}
        isSuperAdmin={isSuperAdmin}
        adminEmail={adminEmail}
        adminEmailVerified={adminEmailVerified}
        adminUid={adminUid}
        adminBusy={adminBusy}
        adminError={adminError}
        onAdminSignIn={handleAdminSignIn}
        onAdminPasswordSignIn={handleAdminPasswordSignIn}
        onAdminPasswordReset={handleAdminPasswordReset}
        onResendVerification={handleResendVerification}
        onAdminSignOut={handleAdminSignOut}
        onBackToStudio={() => {
          window.location.href = './';
        }}
        onNotify={notify}
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg text-xs font-medium shadow-2xl border max-w-[90vw] text-center ${
            toast.kind === 'warn'
              ? 'bg-[#211612] border-[#E5A93B]/60 text-[#F5E6C4]'
              : toast.kind === 'success'
                ? 'bg-[#141A15] border-[#4ADE80]/40 text-[#E4F7EA]'
                : 'bg-[#1C1C20] border-white/[0.16] text-[#F4F3EF]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
