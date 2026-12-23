const { app, BrowserWindow, shell, Menu, ipcMain, powerSaveBlocker, screen, session, dialog, safeStorage } = require('electron');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let powerBlockerId = null;
let localServer = null;
let localServerUrl = null;

const PREFERRED_LOCAL_PORT = 47831;
const LOCAL_STREAM_TOKEN = crypto.randomBytes(24).toString('hex');
const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const approvedLocalRoots = new Set();

function registerApprovedRoot(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return null;
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return null;
  }
  approvedLocalRoots.add(resolved);
  return resolved;
}

function isApprovedRoot(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  return approvedLocalRoots.has(path.resolve(dirPath));
}

function resolveInsideRoot(rootDir, ...segments) {
  const base = path.resolve(String(rootDir || ''));
  const target = path.resolve(base, ...segments.map((s) => String(s || '')));
  const rel = path.relative(base, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return target;
}
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
};

function startStaticServer(distDir) {
  const resolvedDist = path.resolve(distDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://localhost');

        // Fast, memory-free local image stream for approved user-picked PC folders
        if (reqUrl.pathname === '/__local-file') {
          const token = reqUrl.searchParams.get('token');
          const rootDir = reqUrl.searchParams.get('root');
          const relFile = reqUrl.searchParams.get('rel');
          if (token !== LOCAL_STREAM_TOKEN || !rootDir || !relFile || !isApprovedRoot(rootDir)) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
          }
          const safeTarget = resolveInsideRoot(rootDir, relFile);
          if (!safeTarget) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
          }
          const ext = path.extname(safeTarget).toLowerCase();
          if (!ALLOWED_IMAGE_EXT.has(ext) || !fs.existsSync(safeTarget)) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const stat = fs.statSync(safeTarget);
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Content-Length': stat.size,
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(safeTarget).pipe(res);
          return;
        }

        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/' || relPath === '') {
          relPath = '/index.html';
        }
        const safePath = resolveInsideRoot(resolvedDist, `.${relPath}`);
        if (!safePath) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        let targetPath = safePath;
        if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
          targetPath = path.join(resolvedDist, 'index.html');
        }
        const ext = path.extname(targetPath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const data = fs.readFileSync(targetPath);
        const headers = {
          'Content-Type': contentType,
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
        };
        if (ext === '.html') {
          headers['Cross-Origin-Opener-Policy'] = 'same-origin-allow-popups';
        }
        res.writeHead(200, headers);
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    const listenOnPort = (port) => {
      server.once('error', (err) => {
        if (port !== 0 && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          listenOnPort(0);
        } else {
          reject(err);
        }
      });
      server.listen(port, 'localhost', () => {
        const addr = server.address();
        const resolvedPort = typeof addr === 'object' && addr ? addr.port : port;
        localServer = server;
        localServerUrl = `http://localhost:${resolvedPort}`;
        resolve(localServerUrl);
      });
    };

    listenOnPort(PREFERRED_LOCAL_PORT);
  });
}

// Windows 500-1200 photo performance flags: 6GB JS heap + GPU rasterization + never throttle in background
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=6144');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  const defaults = { width: 1440, height: 900, isMaximized: false };
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const parsed = JSON.parse(raw);
    const width = Number.isFinite(parsed.width) ? Math.max(760, parsed.width) : defaults.width;
    const height = Number.isFinite(parsed.height) ? Math.max(540, parsed.height) : defaults.height;
    const isMaximized = Boolean(parsed.isMaximized);

    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      const displays = screen.getAllDisplays();
      const visibleOnScreen = displays.some((d) => {
        const b = d.workArea;
        return (
          parsed.x + 80 > b.x &&
          parsed.x < b.x + b.width - 80 &&
          parsed.y + 40 > b.y &&
          parsed.y < b.y + b.height - 40
        );
      });
      if (visibleOnScreen) {
        return { x: parsed.x, y: parsed.y, width, height, isMaximized };
      }
    }
    return { width, height, isMaximized };
  } catch {
    return defaults;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      getWindowStatePath(),
      JSON.stringify({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isMaximized,
      }),
      'utf8'
    );
  } catch {
    // ignore write failures
  }
}

function isAuthPopupUrl(rawUrl) {
  if (!rawUrl || rawUrl === 'about:blank' || rawUrl.startsWith('about:')) {
    return true;
  }
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return (
      u.hostname === 'accounts.google.com' ||
      u.hostname === 'accounts.youtube.com' ||
      u.hostname === 'apis.google.com' ||
      u.hostname === 'content.googleapis.com' ||
      u.hostname === 'oauth2.googleapis.com' ||
      u.hostname === 'www.googleapis.com' ||
      u.hostname === 'ssl.gstatic.com' ||
      u.hostname.endsWith('.googleusercontent.com') ||
      u.hostname.endsWith('.firebaseapp.com') ||
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function clampZoom(factor) {
  return Math.max(0.7, Math.min(1.5, Number(factor.toFixed(2))));
}

function createWindow() {
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 760,
    minHeight: 540,
    resizable: true,
    maximizable: true,
    minimizable: true,
    fullscreenable: true,
    frame: true,
    backgroundColor: '#0B0B0C',
    title: 'Anti AI Photo — Watermark, Resize & Bảo vệ bản quyền (© Chinh)',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow) return;
    if (state.isMaximized) {
      mainWindow.maximize();
    }
    mainWindow.show();
  });

  // Save window size / position smoothly when user resizes or closes
  let saveTimer = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(mainWindow), 300);
  };
  mainWindow.on('resize', scheduleSave);
  mainWindow.on('move', scheduleSave);
  mainWindow.on('maximize', scheduleSave);
  mainWindow.on('unmaximize', scheduleSave);
  mainWindow.on('close', () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveWindowState(mainWindow);
  });

  // Built-in window zoom & fullscreen shortcuts (Ctrl +, Ctrl -, Ctrl 0, F11)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !mainWindow) return;
    if (input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    }
    if (input.control || input.meta) {
      if (input.key === '=' || input.key === '+') {
        event.preventDefault();
        mainWindow.webContents.setZoomFactor(
          clampZoom(mainWindow.webContents.getZoomFactor() + 0.1)
        );
      } else if (input.key === '-') {
        event.preventDefault();
        mainWindow.webContents.setZoomFactor(
          clampZoom(mainWindow.webContents.getZoomFactor() - 0.1)
        );
      } else if (input.key === '0') {
        event.preventDefault();
        mainWindow.webContents.setZoomFactor(1.0);
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          minWidth: 400,
          minHeight: 500,
          resizable: true,
          backgroundColor: '#141416',
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (url && /^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWindow) => {
    childWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (isAuthPopupUrl(url)) {
        return { action: 'allow' };
      }
      if (url && /^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else if (localServerUrl) {
    void mainWindow.loadURL(localServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
      powerSaveBlocker.stop(powerBlockerId);
      powerBlockerId = null;
    }
  });
}


const GOOGLE_TOKEN_FILE = () => path.join(app.getPath('userData'), 'google-oauth-refresh-token.bin');
function readGoogleRefreshToken() {
  try { if (!safeStorage.isEncryptionAvailable()) return null; return safeStorage.decryptString(fs.readFileSync(GOOGLE_TOKEN_FILE())); } catch { return null; }
}
function writeGoogleRefreshToken(token) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows không hỗ trợ lưu token Google an toàn trên máy này.');
  fs.writeFileSync(GOOGLE_TOKEN_FILE(), safeStorage.encryptString(token));
}
ipcMain.handle('desktop:google-oauth-sign-in', async (event, options = {}) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('Yêu cầu đăng nhập không hợp lệ.');
  const clientId = String(options.clientId || '').trim();
  if (!/^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error('Google OAuth Desktop Client ID chưa được cấu hình hợp lệ.');
  const state = crypto.randomBytes(32).toString('hex');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const server = http.createServer();
  const result = await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true; clearTimeout(timeout);
      try { server.close(); } catch {}
      if (err) reject(err); else resolve(value);
    };
    const timeout = setTimeout(() => finish(new Error('Hết thời gian chờ đăng nhập Google. Vui lòng thử lại.')), 120000);
    server.on('request', (req, res) => {
      const callbackUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (callbackUrl.pathname !== '/oauth2callback') { res.writeHead(404); res.end('Not found'); return; }
      if (callbackUrl.searchParams.get('state') !== state) {
        res.writeHead(400); res.end('OAuth state mismatch.');
        finish(new Error('Xác thực phản hồi Google không hợp lệ (state mismatch).')); return;
      }
      const oauthError = callbackUrl.searchParams.get('error');
      if (oauthError) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Đăng nhập Google chưa hoàn tất. Bạn có thể đóng cửa sổ này.</h2>');
        finish(new Error(oauthError === 'access_denied' ? 'Bạn đã huỷ cấp quyền Google Drive.' : 'Google OAuth: ' + oauthError)); return;
      }
      const code = callbackUrl.searchParams.get('code');
      if (!code) { res.writeHead(400); res.end('Missing authorization code.'); finish(new Error('Google không trả về mã xác thực.')); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>Anti AI Photo</title><body style="font:16px Arial;padding:40px;background:#111;color:#eee"><h2>Đăng nhập Google thành công</h2><p>Bạn có thể đóng cửa sổ này và quay lại Anti AI Photo.</p></body>');
      finish(null, { code, redirectUri });
    });
    server.once('error', (err) => finish(err));
    server.listen(0, '127.0.0.1', async () => {
      const address = server.address();
      if (!address || typeof address === 'string') { finish(new Error('Không thể khởi tạo cổng đăng nhập Google trên máy này.')); return; }
      const redirectUri = 'http://127.0.0.1:' + address.port + '/oauth2callback';
      const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authorize.searchParams.set('client_id', clientId);
      authorize.searchParams.set('redirect_uri', redirectUri);
      authorize.searchParams.set('response_type', 'code');
      authorize.searchParams.set('scope', 'openid email profile https://www.googleapis.com/auth/drive');
      authorize.searchParams.set('code_challenge', challenge);
      authorize.searchParams.set('code_challenge_method', 'S256');
      authorize.searchParams.set('state', state);
      authorize.searchParams.set('access_type', 'offline');
      authorize.searchParams.set('prompt', (options.forceConsent || options.forceAccountPicker || !readGoogleRefreshToken()) ? 'consent select_account' : 'select_account');
      if (options.loginHint) authorize.searchParams.set('login_hint', String(options.loginHint));
      try { await shell.openExternal(authorize.toString()); }
      catch { finish(new Error('Không mở được trình duyệt mặc định để đăng nhập Google.')); }
    });
  });
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, code: result.code, code_verifier: verifier, redirect_uri: result.redirectUri, grant_type: 'authorization_code' }),
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.access_token) throw new Error(tokenData.error_description || tokenData.error || 'Google không cấp access token.');
  if (tokenData.refresh_token) writeGoogleRefreshToken(tokenData.refresh_token);
  return { accessToken: tokenData.access_token, expiresIn: tokenData.expires_in || 3600 };
});
ipcMain.handle('desktop:google-oauth-refresh', async (event, options = {}) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('Yêu cầu không hợp lệ.');
  const clientId = String(options.clientId || '').trim();
  const refreshToken = readGoogleRefreshToken();
  if (!clientId || !refreshToken) return null;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    if (data.error === 'invalid_grant') { try { fs.unlinkSync(GOOGLE_TOKEN_FILE()); } catch {} }
    return null;
  }
  return { accessToken: data.access_token, expiresIn: data.expires_in || 3600 };
});
ipcMain.handle('desktop:google-oauth-sign-out', async (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  try { fs.unlinkSync(GOOGLE_TOKEN_FILE()); } catch {}
  return true;
});

// IPC handlers for safe desktop controls & preventing Windows sleep during 500-1200 photo exports
ipcMain.on('desktop:set-export-active', (_event, active) => {
  if (active) {
    if (powerBlockerId === null || !powerSaveBlocker.isStarted(powerBlockerId)) {
      powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  } else if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
});

ipcMain.handle('desktop:zoom-step', (_event, delta) => {
  if (!mainWindow) return 1;
  const next = clampZoom(mainWindow.webContents.getZoomFactor() + Number(delta || 0));
  mainWindow.webContents.setZoomFactor(next);
  return next;
});

ipcMain.handle('desktop:zoom-reset', () => {
  if (!mainWindow) return 1;
  mainWindow.webContents.setZoomFactor(1.0);
  return 1;
});

ipcMain.handle('desktop:toggle-maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});

ipcMain.handle('desktop:toggle-fullscreen', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});

ipcMain.handle('desktop:select-local-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'Chọn thư mục gốc chứa ảnh (vd: Tên Trường)',
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return registerApprovedRoot(result.filePaths[0]);
});

ipcMain.handle('desktop:scan-local-folder', async (_event, rootDir) => {
  if (!rootDir || typeof rootDir !== 'string' || !isApprovedRoot(rootDir)) return null;
  const resolvedRoot = path.resolve(rootDir);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return null;
  }

  const files = [];
  const walk = (currentDir, relFolder) => {
    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        const nextRel = relFolder ? `${relFolder}/${entry.name}` : entry.name;
        walk(fullPath, nextRel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_IMAGE_EXT.has(ext)) continue;
        try {
          const stat = fs.statSync(fullPath);
          const relPath = relFolder ? `${relFolder}/${entry.name}` : entry.name;
          const previewUrl = localServerUrl
            ? `${localServerUrl}/__local-file?token=${LOCAL_STREAM_TOKEN}&root=${encodeURIComponent(resolvedRoot)}&rel=${encodeURIComponent(relPath)}`
            : undefined;
          files.push({
            relativeFolder: relFolder,
            name: entry.name,
            size: stat.size,
            relativePath: relPath,
            previewUrl,
          });
        } catch {
          // ignore unreadable file
        }
      }
    }
  };

  walk(resolvedRoot, '');
  return {
    rootDir: resolvedRoot,
    rootName: path.basename(resolvedRoot),
    files,
  };
});

ipcMain.handle('desktop:read-local-file', async (_event, payload) => {
  const { rootDir, relativePath } = payload || {};
  if (!isApprovedRoot(rootDir)) return null;
  const target = resolveInsideRoot(rootDir, relativePath);
  if (!target) return null;
  const ext = path.extname(target).toLowerCase();
  if (!ALLOWED_IMAGE_EXT.has(ext)) return null;
  try {
    const buf = await fs.promises.readFile(target);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
});

ipcMain.handle('desktop:write-local-image', async (_event, payload) => {
  const { rootDir, relativeFolder, fileName, bytes, overwriteOnly } = payload || {};
  if (!rootDir || !fileName || !bytes || !isApprovedRoot(rootDir)) {
    return { ok: false, error: 'Thiếu dữ liệu hoặc thư mục chưa được cấp phép.' };
  }
  const cleanName = path.basename(String(fileName));
  const ext = path.extname(cleanName).toLowerCase();
  if (!ALLOWED_IMAGE_EXT.has(ext)) {
    return { ok: false, error: `Định dạng không được hỗ trợ: ${ext}` };
  }
  const safeSubParts = String(relativeFolder || '')
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');
  const target = resolveInsideRoot(rootDir, ...safeSubParts, cleanName);
  if (!target) {
    return { ok: false, error: 'Đường dẫn nằm ngoài thư mục đã chọn.' };
  }

  let tmpPath = null;
  try {
    if (overwriteOnly && !fs.existsSync(target)) {
      return { ok: false, skipped: true, error: 'Không tìm thấy file ảnh gốc tương ứng.' };
    }
    const dir = path.dirname(target);
    if (!fs.existsSync(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
    }
    const buffer = Buffer.from(bytes);
    tmpPath = `${target}.antiai_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await fs.promises.writeFile(tmpPath, buffer);
    let lastRenameErr = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await fs.promises.rename(tmpPath, target);
        lastRenameErr = null;
        break;
      } catch (renameErr) {
        lastRenameErr = renameErr;
        const code = renameErr && renameErr.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
          throw renameErr;
        }
        await new Promise((r) => setTimeout(r, 80 * (attempt + 1)));
      }
    }
    if (lastRenameErr) throw lastRenameErr;
    return { ok: true, writtenPath: target };
  } catch (err) {
    if (tmpPath && fs.existsSync(tmpPath)) {
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể ghi file ảnh.',
    };
  }
});

ipcMain.handle('desktop:open-local-folder', async (_event, rootDir) => {
  if (!rootDir || typeof rootDir !== 'string' || !isApprovedRoot(rootDir)) {
    return false;
  }
  const resolved = path.resolve(rootDir);
  if (!fs.existsSync(resolved)) return false;
  const errMsg = await shell.openPath(resolved);
  return !errMsg;
});

let cachedMachineIdentity = null;

function runExecFileSafe(file, args, timeoutMs = 5000) {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        {
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: 512 * 1024,
        },
        (error, stdout) => {
          if (error) {
            resolve('');
            return;
          }
          resolve(String(stdout || '').trim());
        }
      );
    } catch {
      resolve('');
    }
  });
}

function extractProcessorId(raw) {
  if (!raw) return '';
  const lines = String(raw)
    .split(/\r?\n/)
    .map((l) => l.trim().toUpperCase())
    .filter((l) => l && !/^processorid$/i.test(l));
  for (const line of lines) {
    if (/^[A-F0-9]{8,64}$/.test(line)) {
      return line;
    }
    const match = line.match(/\b([A-F0-9]{12,64})\b/);
    if (match && match[1]) {
      return match[1];
    }
  }
  return '';
}

function extractRegValue(raw, valueName) {
  if (!raw || !valueName) return '';
  const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}\\s+REG_[A-Z0-9_]+\\s+(.+)$`, 'im');
  const match = String(raw).match(re);
  return match && match[1] ? match[1].trim() : '';
}

function computeCanonicalMachineId(seedParts) {
  const digest = crypto
    .createHash('sha256')
    .update(seedParts.join('|'))
    .digest('hex')
    .toUpperCase();
  return `CPU-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}`;
}

function getMachineCachePaths() {
  const paths = [];
  try {
    paths.push(path.join(app.getPath('userData'), 'machine-identity.json'));
  } catch {
    // ignore
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    paths.push(path.join(process.env.LOCALAPPDATA, 'AntiAIPhoto', 'machine-identity.json'));
  }
  return Array.from(new Set(paths));
}

function loadVerifiedMachineCache(currentMachineGuid) {
  if (process.platform === 'win32' && !currentMachineGuid) return null;
  for (const filePath of getMachineCachePaths()) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || parsed.verified !== true) continue;
      const cpuId = typeof parsed.cpuId === 'string' ? parsed.cpuId.trim().toUpperCase() : '';
      const storedGuid =
        typeof parsed.machineGuid === 'string' ? parsed.machineGuid.trim().toUpperCase() : '';
      const storedId = typeof parsed.machineId === 'string' ? parsed.machineId.trim().toUpperCase() : '';
      if (!cpuId || !storedId) continue;
      if (process.platform === 'win32' && storedGuid !== currentMachineGuid) continue;

      const expectedId = computeCanonicalMachineId([
        `cpu:${cpuId}`,
        storedGuid ? `guid:${storedGuid}` : `host:${os.hostname() || ''}`,
        `plat:${process.platform}`,
      ]);
      if (storedId !== expectedId) continue;

      return {
        machineId: expectedId,
        rawCpuTag: cpuId.slice(0, 16),
        cpuLabel: (typeof parsed.cpuLabel === 'string' ? parsed.cpuLabel : 'Windows PC').slice(0, 80),
        source: 'hardware_cpu',
        verified: true,
      };
    } catch {
      // ignore corrupted cache file
    }
  }
  return null;
}

function saveVerifiedMachineCache(record) {
  if (!record || !record.verified || !record.cpuId || !record.machineId) return;
  const payload = JSON.stringify({
    machineId: record.machineId,
    cpuId: record.cpuId,
    machineGuid: record.machineGuid || '',
    cpuLabel: record.cpuLabel || '',
    verified: true,
  });
  for (const filePath of getMachineCachePaths()) {
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(filePath, payload, 'utf8');
    } catch {
      // ignore write errors
    }
  }
}

async function readCpuProcessorId() {
  if (process.platform === 'win32') {
    const psArgs = (cmd) => [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='SilentlyContinue'; ${cmd}`,
    ];

    // 1. Primary: Get-CimInstance sorted by DeviceID (deterministic on dual-socket Xeons) with generous 12s timeout
    const cimOut = await runExecFileSafe(
      'powershell.exe',
      psArgs('(Get-CimInstance -ClassName Win32_Processor | Sort-Object DeviceID | Select-Object -First 1 -ExpandProperty ProcessorId)'),
      12000
    );
    const cimId = extractProcessorId(cimOut);
    if (cimId) return cimId;

    // 2. Fallback: legacy WMIC (Windows 10 / older builds)
    const wmicOut = await runExecFileSafe('wmic', ['cpu', 'get', 'ProcessorId'], 6000);
    const wmicId = extractProcessorId(wmicOut);
    if (wmicId) return wmicId;

    // 3. Fallback: Get-WmiObject via PowerShell (handles some CIM service quirks)
    const wmiOut = await runExecFileSafe(
      'powershell.exe',
      psArgs('(Get-WmiObject -Class Win32_Processor | Sort-Object DeviceID | Select-Object -First 1 -ExpandProperty ProcessorId)'),
      12000
    );
    const wmiId = extractProcessorId(wmiOut);
    if (wmiId) return wmiId;

    return '';
  }

  if (process.platform === 'darwin') {
    const ioreg = await runExecFileSafe('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], 5000);
    const match = ioreg.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
    if (match && match[1]) return match[1].trim().toUpperCase();
    return '';
  }

  // Linux fallback
  try {
    if (fs.existsSync('/etc/machine-id')) {
      const mid = fs.readFileSync('/etc/machine-id', 'utf8').trim();
      if (mid) return mid.toUpperCase();
    }
  } catch {
    // ignore
  }
  return '';
}

async function readOsMachineGuid() {
  if (process.platform !== 'win32') return '';

  // Always prefer 64-bit registry view so 32/64-bit builds read the exact same MachineGuid
  const attempts = [
    ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
    ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
  ];

  for (const args of attempts) {
    const out = await runExecFileSafe('reg', args, 5000);
    const val = extractRegValue(out, 'MachineGuid').toUpperCase();
    if (val && /^[A-Z0-9-]{8,64}$/.test(val)) {
      return val;
    }
  }

  // Final fallback via PowerShell if reg.exe failed transiently
  const psOut = await runExecFileSafe(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      "$ProgressPreference='SilentlyContinue'; (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Cryptography' -Name MachineGuid).MachineGuid",
    ],
    10000
  );
  const psVal = psOut.trim().toUpperCase();
  if (psVal && /^[A-Z0-9-]{8,64}$/.test(psVal)) {
    return psVal;
  }

  return '';
}

async function readWinRegistryCpuSignature() {
  if (process.platform !== 'win32') return { sig: '', label: '' };
  const out = await runExecFileSafe(
    'reg',
    ['query', 'HKLM\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0', '/reg:64'],
    5000
  );
  const vendor = extractRegValue(out, 'VendorIdentifier').replace(/\s+/g, ' ').trim();
  const ident = extractRegValue(out, 'Identifier').replace(/\s+/g, ' ').trim();
  const name = extractRegValue(out, 'ProcessorNameString').replace(/\s+/g, ' ').trim();
  const sig = [vendor, ident, name].filter(Boolean).join('|').toUpperCase();
  return { sig, label: name.slice(0, 80) };
}

let inflightMachineIdentity = null;

async function getHardwareMachineIdentity() {
  if (cachedMachineIdentity && cachedMachineIdentity.verified) {
    return cachedMachineIdentity;
  }
  if (inflightMachineIdentity) return inflightMachineIdentity;

  inflightMachineIdentity = (async () => {
    const machineGuid = await readOsMachineGuid();

    // Fast path: verify persisted hardware-bound cache against live MachineGuid
    const cachedVerified = loadVerifiedMachineCache(machineGuid);
    if (cachedVerified) {
      cachedMachineIdentity = cachedVerified;
      return cachedVerified;
    }

    const cpuId = await readCpuProcessorId();
    const cpus = os.cpus() || [];
    const osCpuModel = (cpus[0] && cpus[0].model ? String(cpus[0].model) : '')
      .trim()
      .replace(/\s+/g, ' ');

    const isVerified =
      process.platform === 'win32'
        ? Boolean(cpuId && machineGuid)
        : Boolean(cpuId);

    let cpuLabel = osCpuModel.slice(0, 80) || `${process.platform} ${os.arch()}`;
    let seedParts;

    if (cpuId) {
      // Exact canonical formula matching existing customer licenses
      seedParts = [
        `cpu:${cpuId}`,
        machineGuid ? `guid:${machineGuid}` : `host:${os.hostname() || ''}`,
        `plat:${process.platform}`,
      ];
    } else {
      // Stable native Windows Registry fallback (never changes across reinstalls or clock changes)
      const regCpu = await readWinRegistryCpuSignature();
      if (!cpuLabel && regCpu.label) cpuLabel = regCpu.label;
      const stableCpuTag = regCpu.sig || osCpuModel.toUpperCase() || os.arch();
      seedParts = [
        `regcpu:${stableCpuTag}`,
        machineGuid ? `guid:${machineGuid}` : `plat_arch:${os.arch()}`,
        `plat:${process.platform}`,
      ];
    }

    const machineId = computeCanonicalMachineId(seedParts);
    const identity = {
      machineId,
      rawCpuTag: cpuId ? cpuId.slice(0, 16) : '',
      cpuLabel: cpuLabel.slice(0, 80),
      source: 'hardware_cpu',
      verified: isVerified,
    };

    if (isVerified) {
      cachedMachineIdentity = identity;
      saveVerifiedMachineCache({
        machineId,
        cpuId,
        machineGuid,
        cpuLabel: identity.cpuLabel,
        verified: true,
      });
    }

    return identity;
  })().finally(() => {
    inflightMachineIdentity = null;
  });

  return inflightMachineIdentity;
}

ipcMain.handle('desktop:get-machine-id', async () => {
  return getHardwareMachineIdentity();
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  // Clean Electron token from User-Agent so Google Sign-In popup works without browser restrictions
  try {
    const defaultUA = session.defaultSession.getUserAgent();
    const cleanedUA = defaultUA.replace(/Electron\/[^\s]+\s*/i, '');
    session.defaultSession.setUserAgent(cleanedUA);
  } catch {
    // ignore if unavailable
  }

  if (!process.env.ELECTRON_DEV_URL) {
    const distDir = path.join(__dirname, '..', 'dist');
    try {
      await startStaticServer(distDir);
    } catch {
      localServerUrl = null;
    }
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore
    }
    localServer = null;
  }
});

app.on('window-all-closed', () => {
  if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
