import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;
const DRIVE_GRANTED_FLAG_KEY = 'anban_drive_granted_once';
const DRIVE_GRANTED_EMAILS_KEY = 'antiai_drive_granted_emails';
const SAVED_ACCOUNTS_KEY = 'antiai_saved_google_accounts';
const LAST_GIS_PROFILE_KEY = 'antiai_last_gis_profile_v1';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const TOKEN_REFRESH_BUFFER_MS = 2 * 60 * 1000;

export interface DriveUserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  provider?: 'firebase' | 'gis';
}

export interface SavedGoogleAccount {
  email: string;
  displayName: string;
  photoURL: string | null;
  lastUsedAt: number;
}

export interface AuthNotice {
  message: string;
  code?: string;
  actionUrl?: string;
  actionLabel?: string;
  showOpenInNewTab?: boolean;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: {
    prompt?: string;
    hint?: string;
  }) => void;
}

interface GoogleIdentityGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        hint?: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: { type?: string; message?: string }) => void;
      }) => GisTokenClient;
    };
  };
}

export const firebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
auth.useDeviceLanguage();

// Persist Firebase Auth account across page reloads & browser restarts
void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback to Firebase default persistence if storage is restricted
});

let isSigningIn = false;
// Strictly in-memory OAuth access token cache (never stored in localStorage / sessionStorage)
let cachedAccessToken: string | null = null;
let tokenExpiresAtMs = 0;
let refreshTimerId: number | null = null;
let gisLoadPromise: Promise<boolean> | null = null;
let activeSilentPromise: Promise<string | null> | null = null;
let gisOriginBlocked = false;

function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function isLocalhostOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function getStoredGisProfile(): DriveUserProfile | null {
  try {
    const raw = localStorage.getItem(LAST_GIS_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveUserProfile>;
    if (!parsed || !parsed.email || typeof parsed.email !== 'string') return null;
    return {
      uid: parsed.uid || `gis:${normalizeEmail(parsed.email)}`,
      email: parsed.email,
      displayName: parsed.displayName ?? parsed.email.split('@')[0],
      photoURL: parsed.photoURL ?? null,
      provider: 'gis',
    };
  } catch {
    return null;
  }
}

function saveStoredGisProfile(profile: DriveUserProfile | null): void {
  try {
    if (!profile || !profile.email) {
      localStorage.removeItem(LAST_GIS_PROFILE_KEY);
      return;
    }
    localStorage.setItem(
      LAST_GIS_PROFILE_KEY,
      JSON.stringify({
        uid: profile.uid,
        email: profile.email,
        displayName: profile.displayName,
        photoURL: profile.photoURL,
        provider: 'gis',
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function readGrantedEmails(): string[] {
  try {
    const raw = localStorage.getItem(DRIVE_GRANTED_EMAILS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((e): e is string => typeof e === 'string')
      : [];
  } catch {
    return [];
  }
}

function markEmailDriveGranted(email: string | null | undefined, granted: boolean): void {
  const norm = normalizeEmail(email);
  if (!norm) return;
  try {
    const current = new Set(readGrantedEmails());
    if (granted) {
      current.add(norm);
    } else {
      current.delete(norm);
    }
    localStorage.setItem(DRIVE_GRANTED_EMAILS_KEY, JSON.stringify(Array.from(current)));
  } catch {
    // Ignore storage errors
  }
}

function setDriveGrantedFlag(granted: boolean, email?: string | null): void {
  try {
    if (granted) {
      localStorage.setItem(DRIVE_GRANTED_FLAG_KEY, '1');
      if (email) markEmailDriveGranted(email, true);
    } else {
      localStorage.removeItem(DRIVE_GRANTED_FLAG_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function hasGrantedDriveBefore(email?: string | null): boolean {
  try {
    if (email) {
      const norm = normalizeEmail(email);
      const list = readGrantedEmails();
      if (list.length > 0) {
        return list.includes(norm);
      }
      return localStorage.getItem(DRIVE_GRANTED_FLAG_KEY) === '1';
    }
    return (
      localStorage.getItem(DRIVE_GRANTED_FLAG_KEY) === '1' ||
      readGrantedEmails().length > 0
    );
  } catch {
    return false;
  }
}

export function getSavedGoogleAccounts(): SavedGoogleAccount[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedGoogleAccount =>
          Boolean(item) &&
          typeof item.email === 'string' &&
          item.email.includes('@')
      )
      .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
  } catch {
    return [];
  }
}

export function saveGoogleAccount(user: DriveUserProfile): SavedGoogleAccount[] {
  const email = user.email?.trim();
  if (!email) return getSavedGoogleAccounts();
  const norm = normalizeEmail(email);
  const entry: SavedGoogleAccount = {
    email,
    displayName: user.displayName?.trim() || email.split('@')[0],
    photoURL: user.photoURL || null,
    lastUsedAt: Date.now(),
  };
  const next = [
    entry,
    ...getSavedGoogleAccounts().filter((a) => normalizeEmail(a.email) !== norm),
  ].slice(0, 12);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function removeSavedGoogleAccount(email: string): SavedGoogleAccount[] {
  const norm = normalizeEmail(email);
  const next = getSavedGoogleAccounts().filter(
    (a) => normalizeEmail(a.email) !== norm
  );
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
    markEmailDriveGranted(email, false);
  } catch {
    // Ignore storage errors
  }
  return next;
}

function clearRefreshTimer(): void {
  if (refreshTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(refreshTimerId);
    refreshTimerId = null;
  }
}

function setInMemoryToken(token: string, expiresInSeconds = 3500): void {
  cachedAccessToken = token;
  tokenExpiresAtMs = Date.now() + expiresInSeconds * 1000;
  clearRefreshTimer();

  if (typeof window !== 'undefined') {
    const delay = Math.max(
      60 * 1000,
      expiresInSeconds * 1000 - TOKEN_REFRESH_BUFFER_MS
    );
    refreshTimerId = window.setTimeout(() => {
      const email = auth.currentUser?.email ?? getStoredGisProfile()?.email;
      if (email && hasGrantedDriveBefore(email)) {
        void trySilentDriveToken(email);
      }
    }, delay);
  }
}

function loadGisScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const win = window as unknown as { google?: GoogleIdentityGlobal };
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      window.setTimeout(() => resolve(Boolean(win.google?.accounts?.oauth2)), 4000);
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () =>
      resolve(Boolean(win.google?.accounts?.oauth2?.initTokenClient));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function trySilentDriveToken(
  email?: string | null
): Promise<string | null> {
  const clientId = (
    firebaseConfig as { oAuthClientId?: string }
  ).oAuthClientId;
  if (!clientId || !hasGrantedDriveBefore(email) || gisOriginBlocked) {
    return null;
  }
  // Packaged Electron uses the system-browser PKCE flow and encrypted refresh token.
  if (typeof window !== 'undefined' && window.antiAiDesktop?.googleOAuthRefresh) {
    try {
      const refreshed = await window.antiAiDesktop.googleOAuthRefresh({ clientId });
      if (!refreshed?.accessToken) return null;
      setInMemoryToken(refreshed.accessToken, refreshed.expiresIn);
      return refreshed.accessToken;
    } catch {
      return null;
    }
  }
  if (activeSilentPromise) {
    return activeSilentPromise;
  }

  activeSilentPromise = (async () => {
    const loaded = await loadGisScript();
    if (!loaded || typeof window === 'undefined') return null;

    const oauth2 = (window as unknown as { google?: GoogleIdentityGlobal })
      .google?.accounts?.oauth2;
    if (!oauth2?.initTokenClient) return null;

    return new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (token: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(token);
      };

      const timer = window.setTimeout(() => finish(null), 5000);

      try {
        const client = oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPES.join(' '),
          hint: email || undefined,
          callback: (resp) => {
            if (resp.access_token && !resp.error) {
              setInMemoryToken(resp.access_token, resp.expires_in ?? 3500);
              finish(resp.access_token);
            } else {
              finish(null);
            }
          },
          error_callback: (err) => {
            const msg = `${err?.type || ''} ${err?.message || ''}`.toLowerCase();
            if (msg.includes('origin')) {
              gisOriginBlocked = true;
            }
            finish(null);
          },
        });
        client.requestAccessToken({
          prompt: '',
          hint: email || undefined,
        });
      } catch {
        finish(null);
      }
    });
  })().finally(() => {
    activeSilentPromise = null;
  });

  return activeSilentPromise;
}

export async function ensureDriveAccessToken(
  email?: string | null
): Promise<string | null> {
  if (cachedAccessToken && Date.now() < tokenExpiresAtMs - 60_000) {
    return cachedAccessToken;
  }
  const targetEmail =
    email ?? auth.currentUser?.email ?? getStoredGisProfile()?.email ?? null;
  const renewed = await trySilentDriveToken(targetEmail);
  return renewed ?? cachedAccessToken;
}

export async function requestInteractiveDriveToken(options?: {
  prompt?: 'consent' | 'select_account' | 'consent select_account' | '';
  hint?: string;
}): Promise<string | null> {
  const clientId = (
    firebaseConfig as { oAuthClientId?: string }
  ).oAuthClientId;
  if (!clientId) return null;

  const loaded = await loadGisScript();
  if (!loaded || typeof window === 'undefined') return null;

  const oauth2 = (window as unknown as { google?: GoogleIdentityGlobal })
    .google?.accounts?.oauth2;
  if (!oauth2?.initTokenClient) return null;

  return new Promise<string | null>((resolve, reject) => {
    let settled = false;
    const finish = (token: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(token);
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(err);
    };

    const timer = window.setTimeout(() => finish(null), 60_000);
    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPES.join(' '),
        hint: options?.hint || undefined,
        callback: (resp) => {
          if (resp.access_token && !resp.error) {
            setInMemoryToken(resp.access_token, resp.expires_in ?? 3500);
            if (options?.hint) {
              setDriveGrantedFlag(true, options.hint);
            }
            finish(resp.access_token);
          } else {
            finish(null);
          }
        },
        error_callback: (err) => {
          const type = err?.type || '';
          const msg = err?.message || '';
          if (
            msg.toLowerCase().includes('origin') ||
            type.toLowerCase().includes('origin')
          ) {
            gisOriginBlocked = true;
            fail(createAuthError('gis/origin-mismatch', msg));
            return;
          }
          finish(null);
        },
      });
      client.requestAccessToken({
        prompt: options?.prompt ?? 'select_account',
        hint: options?.hint || undefined,
      });
    } catch {
      finish(null);
    }
  });
}

function buildGoogleProvider(options: {
  forceConsent: boolean;
  forceAccountPicker?: boolean;
  loginHint?: string;
}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (options.forceConsent && (options.forceAccountPicker || !options.loginHint)) {
    params.prompt = 'select_account consent';
  } else if (options.forceConsent) {
    params.prompt = 'consent';
    if (options.loginHint) params.login_hint = options.loginHint;
  } else if (options.forceAccountPicker) {
    params.prompt = 'select_account';
  } else if (options.loginHint) {
    params.login_hint = options.loginHint;
  } else {
    params.prompt = 'select_account';
  }
  provider.setCustomParameters(params);
  return provider;
}

export function initAuth(
  onSignedInWithToken?: (user: DriveUserProfile, token: string) => void,
  onSignedInNeedsToken?: (user: DriveUserProfile) => void,
  onSignedOut?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      const profile: DriveUserProfile = {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoURL: user.photoURL,
        provider: 'firebase',
      };
      if (cachedAccessToken && Date.now() < tokenExpiresAtMs - 60_000) {
        onSignedInWithToken?.(profile, cachedAccessToken);
      } else if (!isSigningIn) {
        onSignedInNeedsToken?.(profile);
      }
    } else {
      // Do not clear an active direct GIS session (used on localhost / desktop Electron app)
      const gisProfile = getStoredGisProfile();
      if (gisProfile) {
        if (cachedAccessToken && Date.now() < tokenExpiresAtMs - 60_000) {
          onSignedInWithToken?.(gisProfile, cachedAccessToken);
        } else if (!isSigningIn) {
          onSignedInNeedsToken?.(gisProfile);
        }
        return;
      }
      clearCachedAccessToken();
      onSignedOut?.();
    }
  });
}

async function fetchDriveAccountProfile(
  accessToken: string,
  fallbackEmail?: string
): Promise<DriveUserProfile> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        user?: {
          displayName?: string;
          emailAddress?: string;
          photoLink?: string;
        };
      };
      const email = data.user?.emailAddress?.trim() || fallbackEmail || null;
      const displayName =
        data.user?.displayName?.trim() ||
        (email ? email.split('@')[0] : 'Tài khoản Google Drive');
      return {
        uid: email ? `gis:${normalizeEmail(email)}` : `gis:${Date.now()}`,
        email,
        displayName,
        photoURL: data.user?.photoLink || null,
        provider: 'gis',
      };
    }
  } catch {
    // Fallback below
  }
  const email = fallbackEmail?.trim() || null;
  return {
    uid: email ? `gis:${normalizeEmail(email)}` : `gis:${Date.now()}`,
    email,
    displayName: email ? email.split('@')[0] : 'Tài khoản Google Drive',
    photoURL: null,
    provider: 'gis',
  };
}

function createAuthError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export async function gisDirectSignIn(options?: {
  forceConsent?: boolean;
  forceAccountPicker?: boolean;
  loginHint?: string;
}): Promise<{
  user: DriveUserProfile;
  accessToken: string;
}> {
  const clientId = (
    firebaseConfig as { oAuthClientId?: string }
  ).oAuthClientId;
  if (!clientId) {
    throw createAuthError(
      'gis/missing-client-id',
      'Thiếu cấu hình Google OAuth Client ID trong ứng dụng.'
    );
  }

  const loaded = await loadGisScript();
  if (!loaded || typeof window === 'undefined') {
    throw createAuthError(
      'auth/network-request-failed',
      'Không tải được dịch vụ đăng nhập Google (accounts.google.com). Vui lòng kiểm tra mạng Internet rồi thử lại.'
    );
  }

  const oauth2 = (window as unknown as { google?: GoogleIdentityGlobal })
    .google?.accounts?.oauth2;
  if (!oauth2?.initTokenClient) {
    throw createAuthError(
      'auth/network-request-failed',
      'Dịch vụ đăng nhập Google chưa sẵn sàng. Vui lòng thử lại sau vài giây.'
    );
  }

  const forceAccountPicker = options?.forceAccountPicker ?? !options?.loginHint;
  const forceConsent = options?.forceConsent ?? false;
  let promptMode: 'consent' | 'select_account' | 'consent select_account' | '' =
    'select_account';
  if (forceConsent && (forceAccountPicker || !options?.loginHint)) {
    promptMode = 'consent select_account';
  } else if (forceConsent) {
    promptMode = 'consent';
  } else if (forceAccountPicker) {
    promptMode = 'select_account';
  } else {
    promptMode = '';
  }

  const tokenResult = await new Promise<{
    accessToken: string;
    expiresIn: number;
  }>((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: { accessToken: string; expiresIn: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(err);
    };

    const timer = window.setTimeout(() => {
      finishReject(
        createAuthError(
          'auth/popup-closed-by-user',
          'Hết thời gian chờ đăng nhập Google. Vui lòng bấm đăng nhập lại.'
        )
      );
    }, 90_000);

    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPES.join(' '),
        hint: forceAccountPicker ? undefined : options?.loginHint,
        callback: (resp) => {
          if (resp.access_token && !resp.error) {
            finishResolve({
              accessToken: resp.access_token,
              expiresIn: resp.expires_in ?? 3500,
            });
            return;
          }
          const errCode = resp.error || 'drive/missing-access-token';
          const errMsg = resp.error_description || resp.error || '';
          if (errCode === 'access_denied') {
            finishReject(
              createAuthError(
                'oauth/access-denied',
                errMsg || 'Bạn đã từ chối cấp quyền hoặc tài khoản chưa được phép truy cập Google Drive.'
              )
            );
            return;
          }
          finishReject(
            createAuthError(
              errCode,
              errMsg || 'Không nhận được quyền truy cập Google Drive.'
            )
          );
        },
        error_callback: (err) => {
          const type = err?.type || '';
          const msg = err?.message || '';
          if (type === 'popup_closed') {
            finishReject(
              createAuthError(
                'auth/popup-closed-by-user',
                'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.'
              )
            );
            return;
          }
          if (type === 'popup_failed_to_open') {
            finishReject(
              createAuthError(
                'auth/popup-blocked',
                'Không mở được cửa sổ đăng nhập Google (pop-up bị chặn).'
              )
            );
            return;
          }
          if (
            msg.toLowerCase().includes('origin') ||
            type.toLowerCase().includes('origin')
          ) {
            gisOriginBlocked = true;
            finishReject(createAuthError('gis/origin-mismatch', msg));
            return;
          }
          finishReject(
            createAuthError(
              type ? `gis/${type}` : 'gis/unknown',
              msg || 'Không thể mở cửa sổ đăng nhập Google Drive.'
            )
          );
        },
      });
      client.requestAccessToken({
        prompt: promptMode,
        hint: forceAccountPicker ? undefined : options?.loginHint,
      });
    } catch (err) {
      finishReject(
        err instanceof Error
          ? err
          : createAuthError('gis/unknown', 'Lỗi khởi tạo đăng nhập Google.')
      );
    }
  });

  setInMemoryToken(tokenResult.accessToken, tokenResult.expiresIn);
  const profile = await fetchDriveAccountProfile(
    tokenResult.accessToken,
    options?.loginHint
  );
  setDriveGrantedFlag(true, profile.email);
  saveStoredGisProfile(profile);
  saveGoogleAccount(profile);
  return { user: profile, accessToken: tokenResult.accessToken };
}

export async function googleSignIn(options?: {
  forceConsent?: boolean;
  forceAccountPicker?: boolean;
  loginHint?: string;
}): Promise<{
  user: DriveUserProfile;
  accessToken: string;
} | null> {
  const forceAccountPicker = options?.forceAccountPicker ?? !options?.loginHint;
  const forceConsent =
    options?.forceConsent ??
    (options?.loginHint ? !hasGrantedDriveBefore(options.loginHint) : false);

  try {
    isSigningIn = true;

    // In the installed Windows app, use the default browser + loopback PKCE.
    // This avoids GIS JavaScript-origin checks and never embeds a client secret.
    const desktop = typeof window !== 'undefined' ? window.antiAiDesktop : undefined;
    const desktopClientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId;
    if (desktop?.googleOAuthSignIn && desktopClientId) {
      const tokenResult = await desktop.googleOAuthSignIn({
        clientId: desktopClientId,
        forceConsent,
        forceAccountPicker,
        loginHint: forceAccountPicker ? undefined : options?.loginHint,
      });
      setInMemoryToken(tokenResult.accessToken, tokenResult.expiresIn);
      const profile = await fetchDriveAccountProfile(tokenResult.accessToken, options?.loginHint);
      // Avoid a previously persisted Firebase identity overriding the selected Drive account.
      await auth.signOut().catch(() => undefined);
      saveStoredGisProfile(profile);
      setDriveGrantedFlag(true, profile.email);
      saveGoogleAccount(profile);
      return { user: profile, accessToken: tokenResult.accessToken };
    }

    // Browser build: Firebase Auth popup first; GIS remains the web fallback.
    // Firebase routes OAuth via https://<project>.firebaseapp.com/__/auth/handler where
    // localhost is authorized by default, avoiding Google Cloud Error 400: origin_mismatch.
    const provider = buildGoogleProvider({
      forceConsent,
      forceAccountPicker,
      loginHint: forceAccountPicker ? undefined : options?.loginHint,
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    let accessToken = credential?.accessToken ?? null;

    // If Firebase returned user identity without Drive OAuth token, request Drive permission via GIS
    if (!accessToken && !gisOriginBlocked) {
      accessToken = await requestInteractiveDriveToken({
        prompt: 'consent',
        hint: result.user.email ?? undefined,
      });
    }

    if (!accessToken) {
      clearCachedAccessToken();
      throw createAuthError(
        'drive/missing-access-token',
        'Không nhận được quyền truy cập Google Drive. Vui lòng đăng nhập lại và đánh dấu đồng ý cấp quyền Drive.'
      );
    }

    const profile: DriveUserProfile = {
      uid: result.user.uid,
      email: result.user.email,
      displayName: result.user.displayName,
      photoURL: result.user.photoURL,
      provider: 'firebase',
    };
    saveStoredGisProfile(null);
    setInMemoryToken(accessToken, 3500);
    setDriveGrantedFlag(true, profile.email);
    saveGoogleAccount(profile);
    return { user: profile, accessToken };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    // Automatic fallback to direct GIS OAuth if Firebase rejects the domain
    if (code === 'auth/unauthorized-domain') {
      try {
        return await gisDirectSignIn({
          forceConsent,
          forceAccountPicker,
          loginHint: options?.loginHint,
        });
      } catch (gisErr) {
        clearCachedAccessToken();
        throw gisErr;
      }
    }
    clearCachedAccessToken();
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function formatGoogleAuthError(err: unknown): AuthNotice {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : '';
  const hostname =
    typeof window !== 'undefined' ? window.location.hostname : '';
  const inIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  switch (code) {
    case 'auth/popup-blocked':
      return {
        code,
        message:
          'Trình duyệt hoặc khung xem trước đang chặn cửa sổ đăng nhập Google. Hãy cho phép cửa sổ bật lên (pop-up) hoặc mở ứng dụng ở tab mới để kết nối Google Drive.',
        showOpenInNewTab: true,
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: inIframe
          ? 'Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất. Nếu cửa sổ tự đóng hoặc lỗi trong khung xem trước, hãy thử mở ứng dụng ở tab mới.'
          : 'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất. Vui lòng bấm đăng nhập lại.',
        showOpenInNewTab: inIframe,
      };
    case 'auth/cancelled-popup-request':
      return {
        code,
        message:
          'Yêu cầu đăng nhập trước đó đã bị huỷ do mở nhiều cửa sổ cùng lúc. Vui lòng bấm đăng nhập lại một lần.',
      };
    case 'gis/origin-mismatch':
    case 'auth/unauthorized-domain': {
      const origin =
        typeof window !== 'undefined' ? window.location.origin : '';
      if (!hostname || (typeof window !== 'undefined' && window.location.protocol === 'file:')) {
        return {
          code,
          message:
            'Phiên bản .exe này đang mở trực tiếp từ tệp cục bộ (file://) nên Google chặn đăng nhập. Hãy đóng gói lại bằng bản mới (đã tích hợp máy chủ http://localhost) rồi đăng nhập lại.',
        };
      }
      return {
        code,
        message: `Địa chỉ "${origin || hostname}" chưa được cấp phép trong Google Cloud OAuth Client. Hãy mở Credentials của project ${firebaseConfig.projectId}, chọn OAuth 2.0 Client ID và thêm "${origin || `http://${hostname}`}" vào mục Authorized JavaScript origins.`,
        actionUrl: `https://console.cloud.google.com/apis/credentials?project=${firebaseConfig.projectId}`,
        actionLabel: 'Mở Google Cloud Credentials',
      };
    }
    case 'auth/operation-not-allowed':
      return {
        code,
        message: `Phương thức đăng nhập Google chưa được bật trong Firebase Authentication của project ${firebaseConfig.projectId}.`,
        actionUrl: `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`,
        actionLabel: 'Bật Google Sign-In',
      };
    case 'auth/network-request-failed':
      return {
        code,
        message:
          'Không thể kết nối đến máy chủ xác thực Google. Vui lòng kiểm tra mạng, tắt trình chặn quảng cáo/cookie bên thứ ba rồi thử lại.',
        showOpenInNewTab: inIframe,
      };
    case 'auth/internal-error':
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
      return {
        code,
        message: `Cấu hình đăng nhập Google chưa hợp lệ (${code}). Nếu đang mở trong khung nhúng, hãy thử mở ở tab mới.`,
        showOpenInNewTab: inIframe,
      };
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message:
          'Email này đã được liên kết với phương thức đăng nhập khác. Hãy thử chọn một tài khoản Google khác.',
      };
    case 'auth/user-disabled':
      return {
        code,
        message: 'Tài khoản Google này đang bị vô hiệu hoá. Vui lòng chọn tài khoản khác.',
      };
    case 'drive/missing-access-token':
      return {
        code,
        message:
          'Google không trả về mã truy cập Drive. Khi đăng nhập lại, hãy nhớ đánh dấu vào ô cho phép ứng dụng truy cập Google Drive.',
      };
    default: {
      const lowerRaw = rawMessage.toLowerCase();
      if (lowerRaw.includes('origin')) {
        const origin =
          typeof window !== 'undefined' ? window.location.origin : hostname;
        return {
          code: code || 'gis/origin-mismatch',
          message: `Địa chỉ "${origin}" chưa được thêm vào Authorized JavaScript origins của Google Cloud project ${firebaseConfig.projectId}. Hãy thêm địa chỉ này rồi đăng nhập lại.`,
          actionUrl: `https://console.cloud.google.com/apis/credentials?project=${firebaseConfig.projectId}`,
          actionLabel: 'Mở Google Cloud Credentials',
        };
      }
      if (lowerRaw.includes('access_denied') || lowerRaw.includes('testing') || lowerRaw.includes('org_internal')) {
        return {
          code: code || 'oauth/access-denied',
          message: `Tài khoản Google này chưa được phép truy cập (chế độ OAuth Consent Screen có thể đang để "Testing" hoặc giới hạn nội bộ). Chủ dự án hãy chuyển ứng dụng sang "In production" và User type "External" trong Google Cloud Console để BẤT KỲ tài khoản Gmail nào cũng đăng nhập được.`,
          actionUrl: `https://console.cloud.google.com/apis/credentials/consent?project=${firebaseConfig.projectId}`,
          actionLabel: 'Mở OAuth Consent Screen',
        };
      }
      return {
        code: code || undefined,
        message:
          rawMessage ||
          'Không thể kết nối Google Drive. Vui lòng thử lại hoặc mở ứng dụng ở tab mới.',
        showOpenInNewTab: inIframe,
      };
    }
  }
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  tokenExpiresAtMs = 0;
  clearRefreshTimer();
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export async function logout(): Promise<void> {
  try {
    await auth.signOut();
  } catch {
    // Ignore when signed in only via direct GIS
  } finally {
    clearCachedAccessToken();
    saveStoredGisProfile(null);
    setDriveGrantedFlag(false);
    try {
      await window.antiAiDesktop?.googleOAuthSignOut?.();
    } catch {
      // Local sign-out still completes if the desktop token store is unavailable.
    }
  }
}
