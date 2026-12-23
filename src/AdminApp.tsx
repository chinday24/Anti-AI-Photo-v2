import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { AdminKeysView } from './components/AdminKeysView';
import { formatGoogleAuthError } from './services/googleAuth';
import { licensingAuth } from './services/firebase';
import { checkIsAdminUser, signInForAdmin } from './services/licenseService';

export default function AdminApp() {
  const [adminUid, setAdminUid] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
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

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(licensingAuth, (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setAdminUid(null);
        setAdminEmail(null);
        setIsAdmin(false);
        setIsSuperAdmin(false);
        return;
      }
      setAdminUid(fbUser.uid);
      setAdminEmail(fbUser.email);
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

  const handleAdminSignIn = useCallback(async () => {
    setAdminBusy(true);
    setAdminError(null);
    try {
      const fbUser = await signInForAdmin();
      setAdminUid(fbUser.uid);
      setAdminEmail(fbUser.email);
      const role = await checkIsAdminUser(fbUser);
      setIsAdmin(role.isAdmin);
      setIsSuperAdmin(role.isSuperAdmin);
      if (role.isAdmin) {
        notify(`Đã đăng nhập quyền Admin (${fbUser.email}).`, 'success');
      } else {
        const msg = `Tài khoản ${fbUser.email} không nằm trong danh sách Admin.`;
        setAdminError(msg);
        notify(msg, 'warn');
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      if (code === 'auth/unauthorized-domain') {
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
  }, [notify]);

  const handleAdminSignOut = useCallback(async () => {
    await licensingAuth.signOut();
    setAdminUid(null);
    setAdminEmail(null);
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
        adminUid={adminUid}
        adminBusy={adminBusy}
        adminError={adminError}
        onAdminSignIn={handleAdminSignIn}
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
