import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Cpu,
  Infinity as InfinityIcon,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Shuffle,
  Smartphone,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  addAdminUser,
  createAdminAccountWithPassword,
  createLicenseKeys,
  deleteLicenseKey,
  deleteTrialRecord,
  extendLicenseKey,
  extendTrialHours,
  formatDateTimeVi,
  formatRemainingTime,
  generateRandomLicenseKey,
  getLicenseHealth,
  listAdminUsers,
  listAllLicenses,
  listAllTrials,
  removeAdminUser,
  resetLicenseDevices,
  resetTrialOneHour,
  sendAdminPasswordReset,
  setLicenseLifetime,
  setLicenseStatus,
  setTrialBlocked,
  SUPER_ADMIN_EMAILS,
  updateLicenseMeta,
  type AdminUserRecord,
  type LicenseHealth,
  type LicenseRecord,
  type TrialRecord,
} from '../services/licenseService';
import { formatCountdownMs } from '../utils/licensingLogic';

interface AdminKeysViewProps {
  standalone?: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  adminEmail: string | null;
  adminEmailVerified: boolean;
  adminUid: string | null;
  adminBusy: boolean;
  adminError: string | null;
  onAdminSignIn: () => Promise<void>;
  onAdminPasswordSignIn: (email: string, password: string) => Promise<void>;
  onAdminPasswordReset: (email: string) => Promise<void>;
  onResendVerification: () => Promise<void>;
  onAdminSignOut: () => Promise<void>;
  onBackToStudio: () => void;
  onNotify: (message: string, kind?: 'info' | 'success' | 'warn') => void;
}

type StatusFilter = 'all' | LicenseHealth;
type AdminTab = 'keys' | 'trials';

const DURATION_PRESETS: Array<{ label: string; days: number; hours?: number; lifetime?: boolean }> = [
  { label: '1 giờ', days: 0, hours: 1 },
  { label: '7 ngày', days: 7 },
  { label: '30 ngày', days: 30 },
  { label: '90 ngày', days: 90 },
  { label: '1 năm', days: 365 },
  { label: 'Vĩnh viễn', days: 0, lifetime: true },
];

export function AdminKeysView({
  standalone = false,
  isAdmin,
  isSuperAdmin,
  adminEmail,
  adminEmailVerified,
  adminUid,
  adminBusy,
  adminError,
  onAdminSignIn,
  onAdminPasswordSignIn,
  onAdminPasswordReset,
  onResendVerification,
  onAdminSignOut,
  onBackToStudio,
  onNotify,
}: AdminKeysViewProps) {
  // Email + password login form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [activeTab, setActiveTab] = useState<AdminTab>('keys');
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [trials, setTrials] = useState<TrialRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [trialsLoading, setTrialsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [trialsError, setTrialsError] = useState<string | null>(null);
  const [trialSearch, setTrialSearch] = useState('');
  const [busyTrialId, setBusyTrialId] = useState<string | null>(null);

  // Create key form state
  const [createMode, setCreateMode] = useState<'random' | 'custom'>('random');
  const [prefix, setPrefix] = useState('AAP');
  const [customKey, setCustomKey] = useState('');
  const [previewKey, setPreviewKey] = useState(() => generateRandomLicenseKey('AAP'));
  const [quantity, setQuantity] = useState(1);
  const [label, setLabel] = useState('');
  const [preboundMachineId, setPreboundMachineId] = useState('');
  const [selectedDays, setSelectedDays] = useState(30);
  const [selectedHours, setSelectedHours] = useState<number | null>(null);
  const [isLifetime, setIsLifetime] = useState(false);
  const [customDaysInput, setCustomDaysInput] = useState('');
  const [maxDevices, setMaxDevices] = useState(1);
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<LicenseRecord[]>([]);

  // Filter / Search / UI state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [deviceFilter, setDeviceFilter] = useState<'all' | 'unused' | 'used' | 'full'>('all');
  const [sortMode, setSortMode] = useState<'newest' | 'expiry'>('newest');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Custom extend modal/popover
  const [extendTarget, setExtendTarget] = useState<LicenseRecord | null>(null);
  const [extendDaysInput, setExtendDaysInput] = useState('30');
  const [extendMode, setExtendMode] = useState<'add' | 'subtract'>('add');

  // Edit note modal
  const [editTarget, setEditTarget] = useState<LicenseRecord | null>(null);
  const [editLabelInput, setEditLabelInput] = useState('');
  const [editMaxDevicesInput, setEditMaxDevicesInput] = useState('1');

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<LicenseRecord | null>(null);

  // Super Admin management
  const [showAdmins, setShowAdmins] = useState(false);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [adminFormMode, setAdminFormMode] = useState<'password' | 'uid'>('password');
  const [adminActionBusy, setAdminActionBusy] = useState(false);

  const loadLicenses = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setLoadError(null);
    try {
      const list = await listAllLicenses(200);
      setLicenses(list);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách License Key.'
      );
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  const loadTrials = useCallback(async () => {
    if (!isAdmin) return;
    setTrialsLoading(true);
    setTrialsError(null);
    try {
      const list = await listAllTrials(200);
      setTrials(list);
    } catch (err) {
      setTrialsError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách máy dùng thử.'
      );
    } finally {
      setTrialsLoading(false);
    }
  }, [isAdmin]);

  const loadAdmins = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const list = await listAdminUsers();
      setAdminUsers(list);
    } catch {
      // silently ignore if empty/unreadable
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void loadLicenses();
      void loadTrials();
    }
  }, [isAdmin, loadLicenses, loadTrials]);

  useEffect(() => {
    if (isSuperAdmin && showAdmins) {
      void loadAdmins();
    }
  }, [isSuperAdmin, showAdmins, loadAdmins]);

  const copyText = async (text: string, tag?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(tag || text);
      window.setTimeout(() => setCopiedKey(null), 1800);
      onNotify('Đã chép License Key vào khay nhớ tạm.', 'success');
    } catch {
      onNotify('Không thể tự chép. Hãy chọn và bấm Ctrl+C.', 'warn');
    }
  };

  const stats = useMemo(() => {
    const now = Date.now();
    let active = 0;
    let expiring = 0;
    let expiredOrRevoked = 0;
    for (const item of licenses) {
      const h = getLicenseHealth(item, now);
      if (h === 'lifetime' || h === 'active') active++;
      else if (h === 'expiring_soon') {
        active++;
        expiring++;
      } else {
        expiredOrRevoked++;
      }
    }
    return {
      total: licenses.length,
      active,
      expiring,
      expiredOrRevoked,
    };
  }, [licenses]);

  const filteredLicenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const list = licenses.filter((item) => {
      if (statusFilter !== 'all' && getLicenseHealth(item, now) !== statusFilter) {
        return false;
      }
      if (deviceFilter === 'unused' && item.boundDevices.length > 0) return false;
      if (deviceFilter === 'used' && item.boundDevices.length === 0) return false;
      if (deviceFilter === 'full' && item.boundDevices.length < item.maxDevices) return false;
      if (!q) return true;
      return (
        item.key.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.boundDevices.some((d) => d.toLowerCase().includes(q))
      );
    });
    if (sortMode === 'expiry') {
      // Soonest expiry first; lifetime keys last
      list.sort(
        (a, b) =>
          (a.isLifetime ? 8.64e15 : a.expiresAtMs ?? 0) -
          (b.isLifetime ? 8.64e15 : b.expiresAtMs ?? 0)
      );
    }
    return list;
  }, [licenses, searchQuery, statusFilter, deviceFilter, sortMode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const customParsedDays = customDaysInput.trim()
      ? Number(customDaysInput.trim())
      : null;
    const effectiveDays =
      customParsedDays && Number.isFinite(customParsedDays) && customParsedDays > 0
        ? Math.round(customParsedDays)
        : selectedDays;
    const useHours = !customParsedDays && !isLifetime && selectedHours && selectedHours > 0;

    setCreating(true);
    try {
      const created = await createLicenseKeys({
        customKey:
          createMode === 'custom'
            ? customKey
            : quantity === 1
              ? previewKey
              : undefined,
        prefix,
        quantity: createMode === 'custom' ? 1 : quantity,
        label,
        isLifetime: !customParsedDays && isLifetime,
        durationDays: effectiveDays,
        durationHours: useHours ? selectedHours! : undefined,
        maxDevices,
        preboundMachineId: preboundMachineId.trim() || undefined,
      });
      setLicenses((prev) => [...created, ...prev]);
      setJustCreated(created);
      if (createMode === 'custom') {
        setCustomKey('');
      } else {
        setPreviewKey(generateRandomLicenseKey(prefix));
      }
      setLabel('');
      setPreboundMachineId('');
      setCustomDaysInput('');
      onNotify(
        created.length === 1
          ? `Đã tạo key ${created[0].key} thành công!`
          : `Đã tạo ${created.length} License Key ngẫu nhiên thành công!`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể tạo License Key.',
        'warn'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleExtendTrial = async (record: TrialRecord, hours: number) => {
    setBusyTrialId(record.machineId);
    try {
      const updated = await extendTrialHours(record, hours);
      setTrials((prev) =>
        prev.map((item) => (item.machineId === record.machineId ? updated : item))
      );
      onNotify(
        hours >= 0
          ? `Đã cộng +${hours} giờ dùng thử cho máy ${record.machineId}.`
          : `Đã trừ ${Math.abs(hours)} giờ dùng thử của máy ${record.machineId}. Hạn mới: ${formatDateTimeVi(updated.expiresAtMs)}.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đổi giờ dùng thử.', 'warn');
    } finally {
      setBusyTrialId(null);
    }
  };

  const handleResetTrial = async (record: TrialRecord) => {
    setBusyTrialId(record.machineId);
    try {
      const updated = await resetTrialOneHour(record);
      setTrials((prev) =>
        prev.map((item) => (item.machineId === record.machineId ? updated : item))
      );
      onNotify(`Đã cấp lại 1 giờ dùng thử mới cho ${record.machineId}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể reset dùng thử.', 'warn');
    } finally {
      setBusyTrialId(null);
    }
  };

  const handleToggleTrialBlocked = async (record: TrialRecord) => {
    setBusyTrialId(record.machineId);
    try {
      const updated = await setTrialBlocked(record, !record.blocked);
      setTrials((prev) =>
        prev.map((item) => (item.machineId === record.machineId ? updated : item))
      );
      onNotify(
        updated.blocked
          ? `Đã khoá dùng thử máy ${record.machineId}.`
          : `Đã mở khoá dùng thử máy ${record.machineId}.`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái máy.', 'warn');
    } finally {
      setBusyTrialId(null);
    }
  };

  const handleDeleteTrial = async (machineId: string) => {
    setBusyTrialId(machineId);
    try {
      await deleteTrialRecord(machineId);
      setTrials((prev) => prev.filter((item) => item.machineId !== machineId));
      onNotify(`Đã xoá bản ghi máy ${machineId}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xoá bản ghi máy.', 'warn');
    } finally {
      setBusyTrialId(null);
    }
  };

  const handleIssueKeyForMachine = (record: TrialRecord) => {
    setPreboundMachineId(record.machineId);
    setLabel(record.cpuLabel ? `Máy ${record.cpuLabel.slice(0, 40)}` : `Máy ${record.machineId}`);
    setMaxDevices(1);
    setQuantity(1);
    setActiveTab('keys');
    onNotify(`Đã điền sẵn mã CPU ${record.machineId} vào khung tạo key.`, 'info');
  };

  const filteredTrials = useMemo(() => {
    const q = trialSearch.trim().toLowerCase();
    if (!q) return trials;
    return trials.filter(
      (t) =>
        t.machineId.toLowerCase().includes(q) ||
        t.cpuLabel.toLowerCase().includes(q)
    );
  }, [trials, trialSearch]);

  const handleQuickExtend = async (record: LicenseRecord, days: number) => {
    setBusyKey(record.key);
    try {
      const updated = await extendLicenseKey(record, days);
      setLicenses((prev) =>
        prev.map((item) => (item.key === record.key ? updated : item))
      );
      onNotify(
        days >= 0
          ? `Đã cộng +${days} ngày cho ${record.key}. Hạn mới: ${formatDateTimeVi(updated.expiresAtMs)}.`
          : `Đã trừ ${Math.abs(days)} ngày của ${record.key}. Hạn mới: ${formatDateTimeVi(updated.expiresAtMs)}.`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể đổi thời hạn key.',
        'warn'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmCustomExtend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    const amount = Math.abs(Math.round(Number(extendDaysInput)));
    if (!Number.isFinite(amount) || amount === 0 || amount > 3650) {
      onNotify('Vui lòng nhập số ngày hợp lệ (ví dụ: 15, 60, 180).', 'warn');
      return;
    }
    const days = extendMode === 'subtract' ? -amount : amount;
    const target = extendTarget;
    setExtendTarget(null);
    await handleQuickExtend(target, days);
  };

  const handleToggleLifetime = async (record: LicenseRecord) => {
    setBusyKey(record.key);
    try {
      const nextLifetime = !record.isLifetime;
      const updated = await setLicenseLifetime(record, nextLifetime, 30);
      setLicenses((prev) =>
        prev.map((item) => (item.key === record.key ? updated : item))
      );
      onNotify(
        nextLifetime
          ? `Đã chuyển ${record.key} sang gói Vĩnh viễn.`
          : `Đã chuyển ${record.key} sang gói có hạn (30 ngày từ hôm nay).`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể đổi loại thời hạn.',
        'warn'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStatus = async (record: LicenseRecord) => {
    const nextStatus = record.status === 'active' ? 'revoked' : 'active';
    setBusyKey(record.key);
    try {
      const updated = await setLicenseStatus(record, nextStatus);
      setLicenses((prev) =>
        prev.map((item) => (item.key === record.key ? updated : item))
      );
      onNotify(
        nextStatus === 'revoked'
          ? `Đã khoá key ${record.key}.`
          : `Đã mở khoá key ${record.key}.`,
        'info'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể cập nhật trạng thái key.',
        'warn'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleResetDevices = async (record: LicenseRecord) => {
    setBusyKey(record.key);
    try {
      const updated = await resetLicenseDevices(record);
      setLicenses((prev) =>
        prev.map((item) => (item.key === record.key ? updated : item))
      );
      onNotify(
        `Đã gỡ toàn bộ thiết bị cũ khỏi ${record.key}. Khách có thể kích hoạt máy mới.`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể đặt lại thiết bị.',
        'warn'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveEditMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const maxDev = Math.min(20, Math.max(1, Math.round(Number(editMaxDevicesInput) || 1)));
    setBusyKey(editTarget.key);
    try {
      const updated = await updateLicenseMeta(editTarget, {
        label: editLabelInput,
        maxDevices: maxDev,
      });
      setLicenses((prev) =>
        prev.map((item) => (item.key === editTarget.key ? updated : item))
      );
      setEditTarget(null);
      onNotify(`Đã cập nhật thông tin key ${updated.key}.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể cập nhật thông tin key.',
        'warn'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setBusyKey(target.key);
    try {
      await deleteLicenseKey(target.key);
      setLicenses((prev) => prev.filter((item) => item.key !== target.key));
      onNotify(`Đã xoá vĩnh viễn key ${target.key}.`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể xoá License Key.',
        'warn'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminActionBusy(true);
    try {
      let created: AdminUserRecord;
      let note = '';
      if (adminFormMode === 'password') {
        const result = await createAdminAccountWithPassword(
          newAdminEmail,
          newAdminPassword
        );
        created = result.admin;
        note = result.verificationSent
          ? ' Email xác minh đã được gửi; Admin phải xác minh trước khi đăng nhập.'
          : ' Chưa gửi được email xác minh; Admin có thể bấm gửi lại sau khi đăng nhập.';
      } else {
        created = await addAdminUser(newAdminUid, newAdminEmail);
      }
      setAdminUsers((prev) => [
        created,
        ...prev.filter((u) => u.uid !== created.uid),
      ]);
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      onNotify(`Đã cấp quyền Admin cho ${created.email}.${note}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể thêm tài khoản Admin.',
        'warn'
      );
    } finally {
      setAdminActionBusy(false);
    }
  };

  const handleSendAdminReset = async (email: string) => {
    setAdminActionBusy(true);
    try {
      await sendAdminPasswordReset(email);
      onNotify(`Đã gửi email đặt lại mật khẩu tới ${email}.`, 'success');
    } catch {
      onNotify('Không thể gửi email đặt lại mật khẩu.', 'warn');
    } finally {
      setAdminActionBusy(false);
    }
  };

  const handleRemoveAdmin = async (uid: string, email: string) => {
    setAdminActionBusy(true);
    try {
      await removeAdminUser(uid);
      setAdminUsers((prev) => prev.filter((u) => u.uid !== uid));
      onNotify(`Đã gỡ quyền Admin của ${email}.`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể gỡ tài khoản Admin.',
        'warn'
      );
    } finally {
      setAdminActionBusy(false);
    }
  };

  // Unauthenticated / Non-admin screen
  if (!isAdmin) {
    return (
      <div className="flex-1 overflow-y-auto bg-[#0B0B0C] p-6 lg:p-10 flex items-center justify-center">
        <div className="w-full max-w-[440px] rounded-2xl bg-[#121216] border border-white/[0.1] p-7 text-center space-y-5 shadow-2xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#E5A93B]/15 border border-[#E5A93B]/35 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-[#E5A93B]" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[#F4F3EF]">
              Admin Portal — Anti AI Photo
            </h1>
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              Trang quản trị độc lập nằm ngoài phần mềm khách hàng. Đăng nhập bằng email và mật khẩu
              hoặc tài khoản Google đã được cấp quyền Admin để cấp key, xem mã CPU và quản lý máy dùng thử 1 giờ.
            </p>
          </div>

          {adminEmail && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200 leading-relaxed">
              {adminEmailVerified ? (
                <>
                  Tài khoản đang đăng nhập (<strong>{adminEmail}</strong>) chưa có quyền Admin.
                </>
              ) : (
                <>
                  Email <strong>{adminEmail}</strong> chưa được xác minh. Mở email xác minh rồi
                  đăng nhập lại.
                  <button
                    type="button"
                    onClick={() => void onResendVerification()}
                    className="block mx-auto mt-1.5 underline text-amber-100 hover:text-white cursor-pointer"
                  >
                    Gửi lại email xác minh
                  </button>
                </>
              )}
              {adminUid && (
                <div className="mt-1 font-mono text-[10px] text-amber-300/90 select-all">
                  UID: {adminUid}
                </div>
              )}
            </div>
          )}

          {adminError && (
            <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-200 leading-relaxed">
              {adminError}
            </div>
          )}

          <form
            className="space-y-2.5 text-left"
            onSubmit={(e) => {
              e.preventDefault();
              void onAdminPasswordSignIn(loginEmail, loginPassword);
            }}
          >
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                autoComplete="username"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="Email Admin"
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#0A0A0D] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                autoComplete="current-password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Mật khẩu"
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#0A0A0D] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={adminBusy}
              className="w-full h-11 rounded-xl bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {adminBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              Đăng nhập
            </button>
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => void onAdminPasswordReset(loginEmail)}
              className="block mx-auto text-[11px] text-[#A1A1AA] hover:text-[#F6D58E] underline cursor-pointer disabled:opacity-60"
            >
              Quên mật khẩu?
            </button>
          </form>

          <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider text-[#52525B]">
            <div className="flex-1 h-px bg-white/[0.08]" />
            hoặc
            <div className="flex-1 h-px bg-white/[0.08]" />
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={adminBusy}
              onClick={() => void onAdminSignIn()}
              className="w-full h-11 rounded-xl bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {adminBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {adminEmail ? 'Đổi tài khoản Google Admin' : 'Đăng nhập Admin bằng Google'}
            </button>
            {!standalone && (
              <button
                type="button"
                onClick={onBackToStudio}
                className="w-full h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-[#A1A1AA] hover:text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Quay lại Watermark Studio
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0B0C] p-4 lg:p-6">
      <div className="max-w-[1260px] mx-auto space-y-5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-3">
            {!standalone && (
              <button
                type="button"
                onClick={onBackToStudio}
                className="w-9 h-9 rounded-xl bg-[#16161A] hover:bg-[#1F1F25] border border-white/[0.08] flex items-center justify-center text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
                title="Quay lại Studio"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-9 h-9 rounded-xl bg-[#E5A93B]/15 border border-[#E5A93B]/35 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-[#E5A93B]" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-[#F4F3EF] flex items-center gap-2">
                <span>Admin Portal — Anti AI Photo</span>
                {isSuperAdmin && (
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#E5A93B]/15 border border-[#E5A93B]/35 text-[#F6D58E]">
                    Super Admin
                  </span>
                )}
              </h1>
              <p className="text-xs text-[#71717A] mt-0.5">
                Đang đăng nhập: <span className="text-[#A1A1AA]">{adminEmail}</span> · Tách riêng ngoài file .exe khách hàng
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setShowAdmins((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#16161A] hover:bg-[#1F1F25] border border-white/[0.08] text-xs font-medium text-[#D4D4D8] transition-colors cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-[#E5A93B]" />
                Tài khoản Admin
              </button>
            )}
            <button
              type="button"
              disabled={loading || trialsLoading}
              onClick={() => {
                void loadLicenses();
                void loadTrials();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#16161A] hover:bg-[#1F1F25] border border-white/[0.08] text-xs font-medium text-[#D4D4D8] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading || trialsLoading ? 'animate-spin' : ''}`}
              />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => void onAdminSignOut()}
              className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-red-500/15 border border-white/[0.08] text-xs font-medium text-[#A1A1AA] hover:text-red-300 transition-colors cursor-pointer"
            >
              Đăng xuất Admin
            </button>
          </div>
        </div>

        {/* Section Tabs: License Keys vs 1-Hour Trial Machines */}
        <div className="inline-flex p-1 rounded-xl bg-[#121216] border border-white/[0.08] gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('keys')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'keys'
                ? 'bg-[#E5A93B] text-[#0B0B0C]'
                : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Quản lý License Key ({licenses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('trials')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'trials'
                ? 'bg-[#E5A93B] text-[#0B0B0C]'
                : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Máy dùng thử 1 giờ ({trials.length})</span>
          </button>
        </div>

        {/* 4-Metric KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#121216] border border-white/[0.08] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#71717A]">
              Tổng số Key
            </div>
            <div className="text-2xl font-bold font-mono text-[#F4F3EF] mt-1">
              {stats.total}
            </div>
          </div>
          <div className="rounded-xl bg-[#121216] border border-white/[0.08] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#71717A]">
              Đang hoạt động
            </div>
            <div className="text-2xl font-bold font-mono text-[#4ADE80] mt-1">
              {stats.active}
            </div>
          </div>
          <div className="rounded-xl bg-[#121216] border border-white/[0.08] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#71717A]">
              Sắp hết hạn (≤ 7 ngày)
            </div>
            <div className="text-2xl font-bold font-mono text-[#E5A93B] mt-1">
              {stats.expiring}
            </div>
          </div>
          <div className="rounded-xl bg-[#121216] border border-white/[0.08] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#71717A]">
              Đã khoá / Hết hạn
            </div>
            <div className="text-2xl font-bold font-mono text-[#F87171] mt-1">
              {stats.expiredOrRevoked}
            </div>
          </div>
        </div>

        {/* Optional Super Admin Panel */}
        {isSuperAdmin && showAdmins && (
          <div className="rounded-2xl bg-[#121216] border border-[#E5A93B]/25 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#E5A93B]" />
                <h2 className="text-sm font-semibold text-[#F4F3EF]">
                  Quản lý tài khoản Admin phụ
                </h2>
              </div>
              <span className="text-[11px] text-[#71717A]">
                Super Admin: {SUPER_ADMIN_EMAILS.join(', ')}
              </span>
            </div>

            <div className="inline-flex p-0.5 rounded-lg bg-[#0A0A0D] border border-white/[0.08] gap-0.5">
              <button
                type="button"
                onClick={() => setAdminFormMode('password')}
                className={`px-3 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                  adminFormMode === 'password'
                    ? 'bg-[#E5A93B] text-[#0B0B0C]'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                }`}
              >
                Tạo tài khoản email + mật khẩu
              </button>
              <button
                type="button"
                onClick={() => setAdminFormMode('uid')}
                className={`px-3 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                  adminFormMode === 'uid'
                    ? 'bg-[#E5A93B] text-[#0B0B0C]'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                }`}
              >
                Thêm bằng UID có sẵn
              </button>
            </div>

            <form
              onSubmit={handleAddAdmin}
              className="grid grid-cols-1 md:grid-cols-12 gap-2.5"
            >
              {adminFormMode === 'uid' && (
                <input
                  type="text"
                  required
                  value={newAdminUid}
                  onChange={(e) => setNewAdminUid(e.target.value)}
                  placeholder="Firebase UID của tài khoản Admin phụ"
                  className="md:col-span-5 h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none font-mono"
                />
              )}
              <input
                type="email"
                required
                autoComplete="off"
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder={
                  adminFormMode === 'password' ? 'Email của Admin mới' : 'Email Google đã xác minh'
                }
                className="md:col-span-5 h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
              />
              {adminFormMode === 'password' && (
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newAdminPassword}
                  onChange={(e) => setNewAdminPassword(e.target.value)}
                  placeholder="Mật khẩu (tối thiểu 8 ký tự)"
                  className="md:col-span-5 h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
                />
              )}
              <button
                type="submit"
                disabled={adminActionBusy}
                className="md:col-span-2 h-9 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Thêm Admin
              </button>
            </form>
            {adminFormMode === 'password' && (
              <p className="text-[11px] text-[#71717A] leading-relaxed">
                Hệ thống tạo tài khoản, gửi email xác minh và cấp quyền Admin. Admin mới phải bấm link
                xác minh trong email trước khi đăng nhập được. Cần bật Email/Password trong Firebase
                Console → Authentication → Sign-in method.
              </p>
            )}

            {adminUsers.length > 0 && (
              <div className="divide-y divide-white/[0.06] border border-white/[0.07] rounded-xl overflow-hidden">
                {adminUsers.map((adm) => (
                  <div
                    key={adm.uid}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#0D0D10] text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-[#F4F3EF] font-medium truncate">
                        {adm.email}
                      </div>
                      <div className="text-[10px] font-mono text-[#71717A] truncate">
                        UID: {adm.uid}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={adminActionBusy}
                        onClick={() => void handleSendAdminReset(adm.email)}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[#D4D4D8] text-[11px] font-medium cursor-pointer disabled:opacity-50"
                        title="Gửi email đặt lại mật khẩu"
                      >
                        Đặt lại mật khẩu
                      </button>
                      <button
                        type="button"
                        disabled={adminActionBusy}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Gỡ quyền Admin của ${adm.email}? Tài khoản đăng nhập vẫn tồn tại nhưng không còn quyền quản trị.`
                            )
                          ) {
                            void handleRemoveAdmin(adm.uid, adm.email);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                      >
                        Gỡ quyền
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Trial Machines Tab */}
        {activeTab === 'trials' && (
          <div className="space-y-4 pb-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px] max-w-[420px]">
                <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={trialSearch}
                  onChange={(e) => setTrialSearch(e.target.value)}
                  placeholder="Tìm theo mã CPU (CPU-...) hoặc tên chip..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#121216] border border-white/[0.08] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>
              <div className="text-[11px] text-[#71717A]">
                Mỗi máy được 1 giờ dùng thử miễn phí, định danh bằng mã CPU phần cứng.
              </div>
            </div>

            {trialsError && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 text-xs text-red-200">
                {trialsError}
              </div>
            )}

            {trialsLoading && trials.length === 0 ? (
              <div className="rounded-2xl bg-[#121216] border border-white/[0.08] p-10 text-center text-xs text-[#71717A]">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-[#E5A93B]" />
                Đang tải danh sách máy dùng thử...
              </div>
            ) : filteredTrials.length === 0 ? (
              <div className="rounded-2xl bg-[#121216] border border-white/[0.08] p-10 text-center text-xs text-[#71717A]">
                Chưa có máy tính nào ghi nhận dùng thử.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredTrials.map((t) => {
                  const now = Date.now();
                  const isActive = !t.blocked && t.expiresAtMs > now;
                  const remaining = Math.max(0, t.expiresAtMs - now);
                  const isBusy = busyTrialId === t.machineId;
                  return (
                    <div
                      key={t.machineId}
                      className={`rounded-2xl bg-[#121216] border border-white/[0.08] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                        isBusy ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void copyText(t.machineId, `cpu-${t.machineId}`)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#09090B] border border-white/[0.1] hover:border-[#E5A93B]/50 font-mono text-sm font-semibold tracking-wider text-[#F4F3EF] cursor-pointer"
                            title="Bấm để chép mã CPU"
                          >
                            <Cpu className="w-3.5 h-3.5 text-[#E5A93B]" />
                            <span>{t.machineId}</span>
                            {copiedKey === `cpu-${t.machineId}` ? (
                              <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-[#71717A]" />
                            )}
                          </button>

                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                              t.blocked
                                ? 'bg-red-500/15 text-red-300 border-red-500/35'
                                : isActive
                                  ? 'bg-[#E5A93B]/15 text-[#F6D58E] border-[#E5A93B]/35'
                                  : 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30'
                            }`}
                          >
                            {t.blocked
                              ? 'Đã khoá'
                              : isActive
                                ? `Đang thử (${formatCountdownMs(remaining)})`
                                : 'Hết hạn 1 giờ'}
                          </span>

                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-[#A1A1AA]">
                            {t.source === 'hardware_cpu' ? 'CPU phần cứng (.exe)' : 'Trình duyệt web'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#71717A]">
                          <span>Chip: <span className="text-[#D4D4D8]">{t.cpuLabel || '—'}</span></span>
                          <span>Bắt đầu: <span className="text-[#A1A1AA]">{formatDateTimeVi(t.startedAtMs)}</span></span>
                          <span>Hết hạn: <span className="text-[#A1A1AA]">{formatDateTimeVi(t.expiresAtMs)}</span></span>
                          <span>Lần cuối: <span className="text-[#A1A1AA]">{formatDateTimeVi(t.lastSeenAtMs)}</span></span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleExtendTrial(t, -1)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-red-500/15 border border-white/[0.08] text-[11px] font-mono text-[#FCA5A5] cursor-pointer"
                          title="Trừ 1 giờ dùng thử (tối thiểu về thời điểm hiện tại)"
                        >
                          <Clock className="w-3 h-3" />
                          -1h
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExtendTrial(t, 1)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-mono text-[#F6D58E] cursor-pointer"
                          title="Cộng thêm 1 giờ dùng thử"
                        >
                          <Clock className="w-3 h-3" />
                          +1h
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResetTrial(t)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-medium text-[#D4D4D8] cursor-pointer"
                          title="Reset lại 1 giờ tính từ bây giờ"
                        >
                          Reset 1h
                        </button>
                        <button
                          type="button"
                          onClick={() => handleIssueKeyForMachine(t)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E5A93B]/15 hover:bg-[#E5A93B]/25 border border-[#E5A93B]/40 text-[11px] font-semibold text-[#F6D58E] cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          Tạo Key gắn máy
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleTrialBlocked(t)}
                          className="w-8 h-8 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] flex items-center justify-center text-[#A1A1AA] hover:text-white cursor-pointer"
                          title={t.blocked ? 'Mở khoá máy' : 'Khoá dùng thử máy'}
                        >
                          {t.blocked ? <Unlock className="w-3.5 h-3.5 text-[#4ADE80]" /> : <Lock className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTrial(t.machineId)}
                          className="w-8 h-8 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 flex items-center justify-center text-red-300 cursor-pointer"
                          title="Xoá bản ghi dùng thử"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* License Keys Tab */}
        {activeTab === 'keys' && (
        <>
        {/* Create License Key Card */}
        <form
          onSubmit={handleCreate}
          className="rounded-2xl bg-[#121216] border border-white/[0.08] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <h2 className="text-sm font-semibold text-[#F4F3EF]">
                Tạo License Key mới
              </h2>
            </div>

            <div className="inline-flex p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setCreateMode('random')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  createMode === 'random'
                    ? 'bg-[#1F1F25] text-[#F4F3EF]'
                    : 'text-[#71717A] hover:text-[#D4D4D8]'
                }`}
              >
                Key ngẫu nhiên
              </button>
              <button
                type="button"
                onClick={() => setCreateMode('custom')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  createMode === 'custom'
                    ? 'bg-[#1F1F25] text-[#F4F3EF]'
                    : 'text-[#71717A] hover:text-[#D4D4D8]'
                }`}
              >
                Tự nhập mã
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {createMode === 'random' ? (
              <>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[11px] text-[#71717A]">Tiền tố</label>
                  <input
                    type="text"
                    maxLength={8}
                    value={prefix}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                      setPrefix(next);
                      setPreviewKey(generateRandomLicenseKey(next || 'AAP'));
                    }}
                    placeholder="AAP"
                    className="w-full h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] font-mono text-xs text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
                <div className="md:col-span-4 space-y-1">
                  <label className="text-[11px] text-[#71717A]">
                    {quantity === 1 ? 'Mã xem trước' : `Sinh ngẫu nhiên ${quantity} mã`}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={
                        quantity === 1
                          ? previewKey
                          : `${prefix || 'AAP'}-XXXX-XXXX-XXXX (×${quantity})`
                      }
                      className="flex-1 h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] font-mono text-xs text-[#F6D58E] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setPreviewKey(generateRandomLicenseKey(prefix || 'AAP'))}
                      title="Đổi mã ngẫu nhiên khác"
                      className="h-9 w-9 rounded-lg bg-[#1C1C22] hover:bg-[#26262E] border border-white/[0.1] flex items-center justify-center text-[#E5A93B] cursor-pointer shrink-0"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="md:col-span-1 space-y-1">
                  <label className="text-[11px] text-[#71717A]">Số lượng</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={quantity}
                    onChange={(e) =>
                      setQuantity(Math.min(20, Math.max(1, Number(e.target.value) || 1)))
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-[#0A0A0D] border border-white/[0.1] font-mono text-xs text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <div className="md:col-span-7 space-y-1">
                <label className="text-[11px] text-[#71717A]">
                  Mã key tuỳ chỉnh (6–40 ký tự: A–Z, 0–9, -, _)
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={customKey}
                  onChange={(e) =>
                    setCustomKey(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                    )
                  }
                  placeholder="STUDIO-2026-VIP01"
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] font-mono text-xs text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>
            )}

            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] text-[#71717A]">Ghi chú (không PII)</label>
              <input
                type="text"
                maxLength={120}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="VD: Gói Studio tháng 12"
                className="w-full h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] text-[#71717A]">Số máy tối đa</label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxDevices}
                onChange={(e) =>
                  setMaxDevices(Math.min(20, Math.max(1, Number(e.target.value) || 1)))
                }
                className="w-full h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] font-mono text-xs text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
            <div className="md:col-span-5 space-y-1">
              <label className="text-[11px] text-[#71717A]">
                Gắn sẵn mã CPU (tuỳ chọn — khoá cứng key cho đúng 1 máy)
              </label>
              <input
                type="text"
                maxLength={64}
                value={preboundMachineId}
                onChange={(e) =>
                  setPreboundMachineId(
                    e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                  )
                }
                placeholder="VD: CPU-7F3A-9C2E-B1D4-8A0F"
                className="w-full h-9 px-3 rounded-lg bg-[#0A0A0D] border border-white/[0.1] font-mono text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <div className="md:col-span-7 flex flex-wrap items-end gap-1.5">
              <span className="text-[11px] text-[#71717A] mr-1 pb-2">Thời hạn:</span>
              {DURATION_PRESETS.map((preset) => {
                const active =
                  !customDaysInput.trim() &&
                  ((preset.lifetime && isLifetime) ||
                    (preset.hours && !isLifetime && selectedHours === preset.hours) ||
                    (!preset.lifetime &&
                      !preset.hours &&
                      !isLifetime &&
                      !selectedHours &&
                      selectedDays === preset.days));
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setCustomDaysInput('');
                      if (preset.lifetime) {
                        setIsLifetime(true);
                        setSelectedHours(null);
                      } else if (preset.hours) {
                        setIsLifetime(false);
                        setSelectedHours(preset.hours);
                        setSelectedDays(0);
                      } else {
                        setIsLifetime(false);
                        setSelectedHours(null);
                        setSelectedDays(preset.days);
                      }
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E5A93B]/15 border-[#E5A93B]/50 text-[#F6D58E]'
                        : 'bg-[#0A0A0D] border-white/[0.08] text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <input
                type="number"
                min={1}
                max={3650}
                value={customDaysInput}
                onChange={(e) => {
                  setCustomDaysInput(e.target.value);
                  setSelectedHours(null);
                }}
                placeholder="Số ngày..."
                className="w-24 h-8 px-2.5 rounded-lg bg-[#0A0A0D] border border-white/[0.08] text-xs font-mono text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-1">

            <button
              type="submit"
              disabled={creating}
              className="h-9 px-4 rounded-xl bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              {creating ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <KeyRound className="w-3.5 h-3.5" />
              )}
              {createMode === 'custom'
                ? 'Tạo Key tuỳ chỉnh'
                : quantity > 1
                  ? `Tạo ${quantity} Key ngẫu nhiên`
                  : 'Tạo Key ngay'}
            </button>
          </div>

          {justCreated.length > 0 && (
            <div className="rounded-xl bg-[#101812] border border-[#22C55E]/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#86EFAC]">
                  Vừa tạo {justCreated.length} key mới (bấm để chép):
                </span>
                {justCreated.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        justCreated.map((k) => k.key).join('\n'),
                        'batch'
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[11px] font-medium text-[#BBF7D0] cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    Chép tất cả
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {justCreated.map((k) => (
                  <button
                    key={k.key}
                    type="button"
                    onClick={() => void copyText(k.key, `new-${k.key}`)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/40 border border-white/[0.1] hover:border-[#4ADE80]/50 font-mono text-xs text-[#F4F3EF] cursor-pointer"
                  >
                    <span>{k.key}</span>
                    {copiedKey === `new-${k.key}` ? (
                      <Check className="w-3 h-3 text-[#4ADE80]" />
                    ) : (
                      <Copy className="w-3 h-3 text-[#71717A]" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* Search & Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-[380px]">
            <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo mã key, ghi chú hoặc mã CPU..."
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#121216] border border-white/[0.08] text-xs text-[#F4F3EF] placeholder:text-[#52525B] focus:border-[#E5A93B] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'active', label: 'Hoạt động' },
                { id: 'lifetime', label: 'Vĩnh viễn' },
                { id: 'expiring_soon', label: 'Sắp hết hạn' },
                { id: 'expired', label: 'Hết hạn' },
                { id: 'revoked', label: 'Đã khoá' },
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  statusFilter === f.id
                    ? 'bg-[#1F1F25] border-white/[0.18] text-[#F4F3EF]'
                    : 'bg-[#121216] border-white/[0.06] text-[#71717A] hover:text-[#D4D4D8]'
                }`}
              >
                {f.label}
              </button>
            ))}
            <select
              value={deviceFilter}
              onChange={(e) => setDeviceFilter(e.target.value as typeof deviceFilter)}
              className="h-8 px-2 rounded-lg bg-[#121216] border border-white/[0.08] text-xs text-[#D4D4D8] focus:outline-none cursor-pointer"
              title="Lọc theo tình trạng thiết bị"
            >
              <option value="all">Mọi thiết bị</option>
              <option value="unused">Chưa kích hoạt</option>
              <option value="used">Đã gắn máy</option>
              <option value="full">Đã đủ số máy</option>
            </select>
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as typeof sortMode)}
              className="h-8 px-2 rounded-lg bg-[#121216] border border-white/[0.08] text-xs text-[#D4D4D8] focus:outline-none cursor-pointer"
              title="Sắp xếp"
            >
              <option value="newest">Mới tạo trước</option>
              <option value="expiry">Sắp hết hạn trước</option>
            </select>
          </div>
        </div>

        {/* Error notice */}
        {loadError && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 text-xs text-red-200">
            {loadError}
          </div>
        )}

        {/* License Keys List */}
        <div className="space-y-2.5 pb-6">
          {loading && licenses.length === 0 ? (
            <div className="rounded-2xl bg-[#121216] border border-white/[0.08] p-10 text-center text-xs text-[#71717A]">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-[#E5A93B]" />
              Đang tải danh sách License Key từ cơ sở dữ liệu...
            </div>
          ) : filteredLicenses.length === 0 ? (
            <div className="rounded-2xl bg-[#121216] border border-white/[0.08] p-10 text-center text-xs text-[#71717A]">
              Chưa có License Key nào khớp bộ lọc. Hãy tạo key mới ở khung phía trên.
            </div>
          ) : (
            filteredLicenses.map((item) => {
              const health = getLicenseHealth(item);
              const isBusy = busyKey === item.key;
              const badgeClass =
                health === 'lifetime'
                  ? 'bg-[#E5A93B]/15 text-[#F6D58E] border-[#E5A93B]/35'
                  : health === 'active'
                    ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                    : health === 'expiring_soon'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      : 'bg-red-500/12 text-red-300 border-red-500/30';
              const badgeText =
                health === 'lifetime'
                  ? 'Vĩnh viễn'
                  : health === 'active'
                    ? 'Hoạt động'
                    : health === 'expiring_soon'
                      ? 'Sắp hết hạn'
                      : health === 'expired'
                        ? 'Đã hết hạn'
                        : 'Đã khoá';

              return (
                <div
                  key={item.key}
                  className={`rounded-2xl bg-[#121216] border border-white/[0.08] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-opacity ${
                    isBusy ? 'opacity-60 pointer-events-none' : ''
                  }`}
                >
                  {/* Left: Key identity & metadata */}
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyText(item.key, item.key)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#09090B] border border-white/[0.1] hover:border-[#E5A93B]/50 font-mono text-sm font-semibold tracking-wider text-[#F4F3EF] cursor-pointer"
                        title="Bấm để chép key"
                      >
                        <span>{item.key}</span>
                        {copiedKey === item.key ? (
                          <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[#71717A]" />
                        )}
                      </button>

                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded border ${badgeClass}`}
                      >
                        {badgeText}
                      </span>

                      <span className="text-xs text-[#A1A1AA] font-mono">
                        {formatRemainingTime(item)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#71717A]">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTarget(item);
                          setEditLabelInput(item.label);
                          setEditMaxDevicesInput(String(item.maxDevices));
                        }}
                        className="hover:text-[#F4F3EF] transition-colors cursor-pointer"
                        title="Bấm để sửa ghi chú & số máy"
                      >
                        Ghi chú:{' '}
                        <span className="text-[#D4D4D8]">
                          {item.label || 'Chưa có (bấm thêm)'}
                        </span>
                      </button>
                      <span>
                        Hết hạn:{' '}
                        <span className="text-[#A1A1AA]">
                          {item.isLifetime
                            ? 'Không giới hạn'
                            : formatDateTimeVi(item.expiresAtMs)}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Smartphone className="w-3 h-3" />
                        <span className="text-[#A1A1AA]">
                          {item.boundDevices.length}/{item.maxDevices} máy
                        </span>
                      </span>
                      {item.lastUsedAtMs && (
                        <span>
                          Dùng gần nhất: {formatDateTimeVi(item.lastUsedAtMs)}
                        </span>
                      )}
                    </div>
                    {item.boundDevices.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {item.boundDevices.map((devId) => (
                          <button
                            key={devId}
                            type="button"
                            onClick={() => void copyText(devId, `dev-${item.key}-${devId}`)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] font-mono text-[10px] text-[#A1A1AA] cursor-pointer"
                            title="Bấm để chép mã CPU máy đã gắn"
                          >
                            <Cpu className="w-2.5 h-2.5 text-[#E5A93B]" />
                            <span>{devId}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Right: Quick actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!item.isLifetime && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleQuickExtend(item, -7)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-red-500/15 border border-white/[0.08] text-[11px] font-mono text-[#FCA5A5] cursor-pointer"
                          title="Trừ 7 ngày"
                        >
                          -7n
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickExtend(item, -30)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-red-500/15 border border-white/[0.08] text-[11px] font-mono text-[#FCA5A5] cursor-pointer"
                          title="Trừ 30 ngày"
                        >
                          -30n
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleQuickExtend(item, 7)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-mono text-[#D4D4D8] cursor-pointer"
                      title="Cộng thêm 7 ngày"
                    >
                      +7n
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQuickExtend(item, 30)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-mono text-[#D4D4D8] cursor-pointer"
                      title="Cộng thêm 30 ngày"
                    >
                      +30n
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQuickExtend(item, 365)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-mono text-[#D4D4D8] cursor-pointer"
                      title="Cộng thêm 1 năm"
                    >
                      +1 năm
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExtendTarget(item);
                        setExtendDaysInput('30');
                        setExtendMode('add');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-medium text-[#F6D58E] cursor-pointer"
                      title="Cộng hoặc trừ số ngày tuỳ chỉnh"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      Tuỳ chỉnh
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleLifetime(item)}
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                        item.isLifetime
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B]/40 text-[#E5A93B]'
                          : 'bg-[#1A1A20] hover:bg-[#24242C] border-white/[0.08] text-[#A1A1AA]'
                      }`}
                      title={
                        item.isLifetime
                          ? 'Chuyển về có thời hạn (30 ngày)'
                          : 'Nâng cấp lên Vĩnh viễn'
                      }
                    >
                      <InfinityIcon className="w-3.5 h-3.5" />
                    </button>
                    {item.boundDevices.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleResetDevices(item)}
                        className="w-8 h-8 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] flex items-center justify-center text-[#A1A1AA] hover:text-white cursor-pointer"
                        title="Reset danh sách thiết bị đã kích hoạt"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(item)}
                      className="w-8 h-8 rounded-lg bg-[#1A1A20] hover:bg-[#24242C] border border-white/[0.08] flex items-center justify-center text-[#A1A1AA] hover:text-[#F6D58E] cursor-pointer"
                      title={item.status === 'active' ? 'Khoá key' : 'Mở khoá key'}
                    >
                      {item.status === 'active' ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5 text-[#4ADE80]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      className="w-8 h-8 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 flex items-center justify-center text-red-300 cursor-pointer"
                      title="Xoá vĩnh viễn key"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
        </>
        )}
      </div>

      {/* Custom Extend Modal */}
      {extendTarget && (
        <div className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCustomExtend}
            className="w-full max-w-[380px] rounded-2xl bg-[#141418] border border-white/[0.12] p-5 space-y-4 shadow-2xl"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#F4F3EF]">
                Cộng / trừ thời gian License Key
              </h3>
              <div className="text-xs font-mono text-[#E5A93B] mt-1">
                {extendTarget.key}
              </div>
              <div className="text-[11px] text-[#71717A] mt-0.5">
                Hiện tại: {formatRemainingTime(extendTarget)}
              </div>
            </div>
            <div className="inline-flex p-0.5 rounded-lg bg-[#0A0A0D] border border-white/[0.08] gap-0.5">
              <button
                type="button"
                onClick={() => setExtendMode('add')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  extendMode === 'add'
                    ? 'bg-[#E5A93B] text-[#0B0B0C]'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                }`}
              >
                Cộng ngày
              </button>
              <button
                type="button"
                onClick={() => setExtendMode('subtract')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  extendMode === 'subtract'
                    ? 'bg-red-500/80 text-white'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                }`}
              >
                Trừ ngày
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[#A1A1AA]">
                {extendMode === 'add' ? 'Số ngày muốn cộng thêm' : 'Số ngày muốn trừ đi'}
              </label>
              <input
                type="number"
                min={1}
                max={3650}
                autoFocus
                value={extendDaysInput}
                onChange={(e) => setExtendDaysInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0D] border border-white/[0.12] font-mono text-sm text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExtendTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-[#D4D4D8] cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer"
              >
                {extendMode === 'add' ? 'Xác nhận cộng ngày' : 'Xác nhận trừ ngày'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditMeta}
            className="w-full max-w-[380px] rounded-2xl bg-[#141418] border border-white/[0.12] p-5 space-y-4 shadow-2xl"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#F4F3EF]">
                Sửa thông tin License Key
              </h3>
              <div className="text-xs font-mono text-[#E5A93B] mt-1">
                {editTarget.key}
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[#A1A1AA]">Ghi chú</label>
              <input
                type="text"
                maxLength={120}
                value={editLabelInput}
                onChange={(e) => setEditLabelInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0D] border border-white/[0.12] text-xs text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[#A1A1AA]">
                Số thiết bị tối đa (hiện đang gắn {editTarget.boundDevices.length})
              </label>
              <input
                type="number"
                min={Math.max(1, editTarget.boundDevices.length)}
                max={20}
                value={editMaxDevicesInput}
                onChange={(e) => setEditMaxDevicesInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0D] border border-white/[0.12] font-mono text-xs text-[#F4F3EF] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-[#D4D4D8] cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer"
              >
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[380px] rounded-2xl bg-[#141418] border border-red-500/30 p-5 space-y-4 shadow-2xl">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#F4F3EF]">
                Xoá vĩnh viễn License Key?
              </h3>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                Key <span className="font-mono text-red-300">{deleteTarget.key}</span>{' '}
                sẽ bị xoá khỏi cơ sở dữ liệu ngay lập tức. Máy tính đang dùng key này sẽ bị khoá ở lần kiểm tra tiếp theo.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-[#D4D4D8] cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
              >
                Xoá vĩnh viễn
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
