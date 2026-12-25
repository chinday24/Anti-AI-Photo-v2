import {apply} from './core.js';
const DEMO=true, SUPERS=[];
const HOUR = 3600e3, DAY = 24 * HOUR;
const TPL = 'Key kích hoạt Anti AI Photo:\n{key}\nKhách hàng: {customer}\nThời hạn: {duration}\nMã CPU: {devices}';

/* ---------- safe HTML: every interpolation is escaped unless it is itself h`` ---------- */
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtVal = (v) => Array.isArray(v) ? v.map(fmtVal).join('') : v instanceof Safe ? v.s : v === false || v == null ? '' : esc(v);
const h = (s, ...v) => new Safe(s.reduce((o, p, i) => o + p + (i < v.length ? fmtVal(v[i]) : ''), ''));

const ICON = {
  keys: 'M15 7a4 4 0 1 1-3.5 6L4 20v-3l6-6a4 4 0 0 1 5-4z', customers: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 7M22 21a7 7 0 0 0-4-6',
  trials: 'M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9', revenue: 'M3 6h18v12H3zM3 10h18', sales: 'M5 20V10M12 20V4M19 20v-7',
  pricing: 'M3 12V4h8l10 10-7 7zM7.5 8h.01', perms: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z', templates: 'M4 5h16v11H9l-5 4z', logs: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', unlock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8-1', trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', msg: 'M4 5h16v11H9l-5 4z', unbind: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
};
const ic = (n) => h`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[n]}"/></svg>`;

const PAGES = [
  ['keys', 'License Key', 'Quản lý License Key', 'Khách & KEY'], ['customers', 'Khách hàng', 'Quản lý khách hàng'], ['trials', 'Dùng thử', 'Quản lý máy dùng thử'],
  ['revenue', 'Doanh thu', 'Thống kê doanh thu', 'Tài chính'], ['sales', 'Doanh số', 'Doanh số · Xếp hạng'], ['pricing', 'Bảng giá', 'Bảng giá'],
  ['perms', 'Phân quyền', 'Phân quyền quản trị', 'Hệ thống'], ['templates', 'Mẫu tin nhắn', 'Mẫu tin nhắn gửi khách'], ['logs', 'Lịch sử', 'Lịch sử hoạt động'],
];
const MATRIX = {
  keys: { view: 'Xem', create: 'Tạo / gia hạn', lock: 'Khoá / mở', delete: 'Xoá', export: 'Xuất' },
  customers: { view: 'Xem', hours: 'Cộng giờ', edit: 'Sửa / ghim', export: 'Xuất' },
  trials: { view: 'Xem', create: 'Tạo KEY', time: 'Đổi giờ', lock: 'Khoá máy' },
  revenue: { view: 'Xem doanh thu của mình' }, pricing: { view: 'Xem', add: 'Thêm', edit: 'Sửa', delete: 'Xoá' }, templates: { view: 'Sao chép', edit: 'Sửa mẫu' },
};
// Admins created by the old page have no `perms`: keep what they could already do.
const DEFAULT_PERMS = { keys: { view: 1, create: 1, unbind: 1, lock: 1, delete: 1 }, customers: { view: 1, hours: 1, edit: 1 }, trials: { view: 1, create: 1, time: 1, lock: 1 }, templates: { view: 1 } };

const S = {
  ready: false, user: null, admin: false, sup: false, perms: {}, err: '', busy: false, page: 'keys', q: '', f: {}, sort: {}, sel: new Set(), hide: false, at: 0, member: null,
  data: { licenses: [], trials: [], admins: [], accessRequests: [], customers: [], payments: [], plans: [], priceHistory: [], auditLog: [], settings: [] },
  missing: [], dlg: null,
};
const can = (sec, act = 'view') => S.sup || Boolean(S.perms?.[sec]?.[act]);
const allowed = (p) => ['perms', 'logs'].includes(p) ? S.sup : p === 'sales' ? can('revenue') : can(p);

/* ---------- storage: Firebase, or in-memory demo ---------- */
const NOW = { __now: true };
const TS = (ms) => (ms == null ? null : { __ts: ms });
let store;

function demoStore() {
  const now = Date.now(), db = {};
  const col = (c) => (db[c] ||= new Map());
  const dec = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v?.__now ? Date.now() : v?.__ts !== undefined ? v.__ts : v]));
  const put = (c, id, o) => col(c).set(id, { id, ...o });
  [['DEMO-9H7A-KQ4F-L1N2', 'Studio Minh Anh', 32, 2, ['DEMO-CPU-1000']], ['DEMO-7J3D-MN8B-W6TY', 'Ảnh cưới Ánh Dương', 3, 1, ['DEMO-CPU-1004']], ['DEMO-2K4R-CT8Z-N6MA', 'Photo Lan Chi', -3, 1, ['DEMO-CPU-1008']], ['DEMO-8P5C-RT2N-V7HF', 'Studio Mộc', 90, 3, ['DEMO-CPU-1012', 'DEMO-CPU-1013']], ['DEMO-4M2N-PP7Q-X8ZK', 'Happy Photo', 200, 1, []]]
    .forEach(([k, label, d, max, dev], i) => put('licenses', k, { key: k, label, status: 'active', isLifetime: false, expiresAt: now + d * DAY, durationDays: 30, maxDevices: max, boundDevices: dev, lastUsedAt: dev.length ? now - (i + 1) * HOUR : null, createdAt: now - (20 - i) * DAY }));
  [['DEMO-PC-0001', 0.7, false], ['DEMO-PC-0002', -5, false], ['DEMO-PC-0003', 1, true]].forEach(([m, x, b]) => put('trials', m, { machineId: m, cpuLabel: 'CPU mẫu', startedAt: now - HOUR, expiresAt: now + x * HOUR, blocked: b }));
  [['1h', 'Gói 1 giờ', 1, 5000], ['1d', 'Gói 1 ngày', 24, 50000], ['7d', 'Gói 7 ngày', 168, 200000], ['30d', 'Gói 30 ngày', 720, 450000], ['90d', 'Gói 90 ngày', 2160, 1000000], ['life', 'Vĩnh viễn', 0, 1200000]].forEach(([id, name, hours, price]) => put('plans', id, { name, hours, price }));
  put('admins', 'nv1', { email: 'nhanvien@example.test', role: 'admin', perms: structuredClone(DEFAULT_PERMS) });
  put('payments', 'p1', { key: 'DEMO-9H7A-KQ4F-L1N2', customer: 'Studio Minh Anh', hours: 720, amount: 450000, lifetime: false, byEmail: 'nhanvien@example.test', at: now - DAY });
  put('accessRequests', 'u9', { email: 'yeucau@example.test', lastLoginAt: now - HOUR });
  let cb;
  return {
    list: async (c) => [...col(c).values()].map((x) => structuredClone(x)),
    get: async (c, id) => structuredClone(col(c).get(id) || null),
    set: async (c, id, o) => put(c, id, dec(o)),
    update: async (c, id, o) => put(c, id, { ...col(c).get(id), ...dec(o) }),
    del: async (c, id) => col(c).delete(id),
    batch: async (ops) => ops.forEach(([op, c, id, o]) => put(c, id, op === 'set' ? dec(o) : { ...col(c).get(id), ...dec(o) })),
    watchAuth: (f) => { cb = f; f({ uid: 'demo', email: 'admin@example.test', emailVerified: true }); },
    signIn: async () => cb({ uid: 'demo', email: 'admin@example.test', emailVerified: true }), google: async () => cb({ uid: 'demo', email: 'admin@example.test', emailVerified: true }),
    reset: async () => {}, signOut: async () => cb(null), changePassword: async () => {}, createAccount: async () => 'demo-' + Date.now(),
  };
}

/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const dt = (ms) => ms ? new Date(ms).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
const ym = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const money = (n) => (Number(n) || 0).toLocaleString('vi-VN') + ' đ';
const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
let toastT;
function toast(m) { $('#toast').innerHTML = h`<div class="toast" role="status">${m}</div>`.s; clearTimeout(toastT); toastT = setTimeout(() => ($('#toast').innerHTML = ''), 4000); }
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Đã sao chép'); } catch { prompt('Nhấn giữ để sao chép:', text); } }
function health(k) {
  if (k.status === 'revoked') return 'revoked';
  if(k.status==='new')return 'new';
  if (k.isLifetime) return 'active';
  const d = (k.expiresAt || 0) - Date.now();
  return d <= 0 ? 'expired' : d <= 7 * DAY ? 'expiring' : 'active';
}
const trialState = (t) => t.blocked ? 'blocked' : (t.expiresAt || 0) > Date.now() ? 'active' : 'expired';
const STATE_TEXT = { new:'Chưa kích hoạt', active: 'Hoạt động', expiring: 'Sắp hết hạn', expired: 'Hết hạn', revoked: 'Đã khoá', blocked: 'Đã khoá' };
const left = (ms) => { const d = ms - Date.now(); return d <= 0 ? 'Đã hết hạn' : d < HOUR ? `Còn ${Math.ceil(d / 6e4)} phút` : d < 2 * DAY ? `Còn ${Math.ceil(d / HOUR)} giờ` : `Còn ${Math.ceil(d / DAY)} ngày`; };
const custId = (name) => encodeURIComponent(name.trim().toLowerCase()).replace(/%/g, '_').replace(/\./g, '-').slice(0, 128);
function customers() {
  const map = new Map();
  const add = (name) => { const id = custId(name); if (!map.has(id)) map.set(id, { id, name, contact: '', pinned: false, keys: [] }); return map.get(id); };
  S.data.customers.forEach((c) => Object.assign(add(c.name || c.id), { contact: c.contact || '', pinned: !!c.pinned }));
  S.data.licenses.forEach((k) => k.label && add(k.label).keys.push(k));
  const first = (c) => Math.min(...c.keys.map((k) => k.createdAt || 0), 9e15);
  [...map.values()].sort((a, b) => first(a) - first(b) || a.name.localeCompare(b.name, 'vi')).forEach((c, i) => (c.code = 'KH-' + String(i + 1).padStart(3, '0')));
  return [...map.values()].sort((a, b) => b.pinned - a.pinned || a.name.localeCompare(b.name, 'vi'));
}
const kind = (p) => { if(p.type)return ({sale:'Bán giờ',upgrade:'Vĩnh viễn',refund:'Hoàn tiền',gift:'Tặng giờ',transfer:'Chuyển máy'})[p.type]; const k = S.data.licenses.find((x) => x.id === p.key); return k && Math.abs((k.createdAt || 0) - p.at) < 5000 ? 'Tạo mới' : 'Gia hạn'; };
const paidFor = (key) => S.data.payments.some((p) => p.key === key && !p.refunded);
const durText = (hours, life) => life ? 'Vĩnh viễn' : hours % 24 === 0 ? `${hours / 24} ngày` : `${hours} giờ`;
const message = (k) => (S.data.settings.find((s) => s.id === 'template')?.text || TPL)
  .replaceAll('{key}', k.key).replaceAll('{customer}', k.label || '').replaceAll('{duration}', k.isLifetime ? 'Vĩnh viễn' : remaining(k.balanceMin)).replaceAll('{devices}', (k.boundDevices||[])[0] || '—');

/* ---------- hours <-> money, from the price list ---------- */
const DEFAULT_PLANS = [['1h', 'Gói 1 giờ', 1, 5000], ['1d', 'Gói 1 ngày', 24, 50000], ['7d', 'Gói 7 ngày', 168, 200000], ['30d', 'Gói 30 ngày', 720, 450000], ['90d', 'Gói 90 ngày', 2160, 1000000], ['life', 'Vĩnh viễn', 0, 1250000]];
const MAXH = 87600;
const timed = () => S.data.plans.filter((p) => p.hours > 0 && p.price > 0);
const lifePlan = () => S.data.plans.find((p) => p.hours === 0 && p.price > 0);
let costCache = [null, null];
// cheapest combination of plans that covers at least h hours
function costTable() {
  const plans = timed(), sig = plans.map((p) => p.hours + ':' + p.price).join();
  if (costCache[0] !== sig) {
    const t = new Array(MAXH + 1).fill(Infinity); t[0] = 0;
    for (let i = 1; i <= MAXH; i++) for (const p of plans) t[i] = Math.min(t[i], t[Math.max(0, i - p.hours)] + p.price);
    costCache = [sig, t];
  }
  return costCache[1];
}
const priceFor = hours => hours * config().hourPrice;
function hoursFor(amount) {
  if (!timed().length) return 0;
  const t = costTable(); let lo = 0, hi = MAXH;
  while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (t[m] <= amount) lo = m; else hi = m - 1; }
  return lo;
}
const digits = (v) => Number(String(v ?? '').replace(/\D/g, '')) || 0;
const num = (n) => (n ? n.toLocaleString('vi-VN') : '');

/* ---------- load ---------- */
async function load(silent) {
  if (!S.admin) return;
  const want = ['licenses', 'trials', 'customers', 'plans', 'settings'];
  if (can('revenue') || can('keys', 'delete')) want.push('payments');
  if (S.sup) want.push('admins', 'accessRequests', 'auditLog', 'priceHistory', 'payments');
  const cols = [...new Set(want)];
  const res = await Promise.allSettled(cols.map((c) => store.list(c)));
  S.missing = []; S.err = '';
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') S.data[cols[i]] = r.value;
    else if (['licenses', 'trials', 'admins'].includes(cols[i])) S.err = `Không đọc được "${cols[i]}": ${r.reason?.message || r.reason}`;
    else S.missing.push(cols[i]);
  });
  S.at = Date.now();
  if (!silent || !S.dlg) render();
}
async function log(action) { try { await store.set('auditLog', uid(), { action, by: S.user.email, at: NOW }); } catch { /* rules not published */ } }
async function run(fn, done) {
  if (S.busy) return;
  S.busy = true;
  try { await fn(); S.dlg = null; const msg = typeof done === 'function' ? done() : done; if (msg) { toast(msg); await log(msg); } await load(); }
  catch (e) { toast('Lỗi: ' + (e?.message || e)); }
  finally { S.busy = false; render(); }
}
const payOp = (p) => ['set', 'payments', uid(), { ...p, by: S.user.uid, byEmail: S.user.email, at: NOW, refunded: false }];
function csv(name, rows) {
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  download(name + '.csv', '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  toast('Đã xuất file cho Excel (.csv)');
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* ---------- list filtering / sorting ---------- */
function sorted(list, getters) {
  const [col, dir] = S.sort[S.page] || [];
  const g = getters[col];
  return g ? [...list].sort((a, b) => { const x = g(a), y = g(b); return (typeof x === 'string' ? x.localeCompare(y, 'vi') : x - y) * dir; }) : list;
}
const th = (label, col) => col ? h`<th data-act="sort" data-id="${col}">${label} ↕</th>` : h`<th>${label}</th>`;
const sel = (name, label, opts) => h`<select data-f="${name}" aria-label="${label}">${opts.map(([v, t]) => h`<option value="${v}" ${S.f[name] === v ? 'selected' : ''}>${label}: ${t}</option>`)}</select>`;
const stat = (label, value, color) => h`<div class="card stat" style="--c:${color || 'var(--ac)'}"><span class="mut">${label}</span><b>${value}</b></div>`;
const chips = (items) => h`<div class="row">${items.map(([v, t, n]) => h`<button class="btn chip ${(S.f.state || '') === v ? 'on' : ''}" data-act="chip" data-id="${v}">${t} ${n}</button>`)}</div>`;
const btn = (act, id, label, cls = '', off = false) => h`<button type="button" class="btn ${cls}" data-act="${act}" data-id="${id}" ${off ? 'disabled' : ''}>${label}</button>`;
const ibtn = (act, id, icon, title, cls = '', off = false) => h`<button type="button" class="btn sq ${cls}" data-act="${act}" data-id="${id}" title="${title}" aria-label="${title}" ${off ? 'disabled' : ''}>${ic(icon)}</button>`;
const table = (head, rows, empty = 'Chưa có dữ liệu') => h`<div class="card tw"><table><thead><tr>${head}</tr></thead><tbody>${rows.length ? rows : h`<tr><td colspan="${head.length}" class="mut">${empty}</td></tr>`}</tbody></table></div>`;
const search = (ph) => h`<input class="search" id="q" value="${S.q}" placeholder="${ph}" aria-label="${ph}">`;
const match = (...v) => !S.q || v.join(' ').toLowerCase().includes(S.q.trim().toLowerCase());

function keyList() {
  const list = S.data.licenses.filter((k) => {
    const st = S.f.state, hs = health(k), used = (k.boundDevices || []).length, d = (k.expiresAt || 0) - Date.now();
    if (st && !(st === hs || (st === 'active' && ['expiring','new'].includes(hs)))) return false;
    if (S.f.cust && custId(k.label || '') !== S.f.cust) return false;
    if (S.f.dev === 'none' && used) return false;
    if (S.f.dev === 'full' && used < (k.maxDevices || 1)) return false;
    if (S.f.exp && (k.isLifetime || d <= 0 || d > Number(S.f.exp) * DAY)) return false;
    return match(k.key, k.label, ...(k.boundDevices || []));
  });
  return sorted(list, { key: (k) => k.key, cust: (k) => k.label || '', exp: (k) => k.isLifetime ? 9e15 : k.expiresAt || 0, dev: (k) => (k.boundDevices || []).length, state: (k) => health(k) });
}

/* ---------- pages ---------- */
const VIEW = {
  keys() {
    const all = S.data.licenses, n = (s) => all.filter((k) => health(k) === s).length, list = keyList();
    const pinned = new Set(customers().filter((c) => c.pinned).map((c) => c.id));
    return h`<div class="stats">${stat('Tổng số Key', all.length)}${stat('Đang hoạt động', n('active') + n('expiring') + n('new'), 'var(--ok)')}${stat('Hết hạn', n('expired'), 'var(--wn)')}${stat('Đã khoá', n('revoked'), 'var(--bad)')}</div>
    <div class="row">${chips([['', 'Tất cả', all.length], ['active', 'Hoạt động', n('active') + n('expiring') + n('new')], ['expiring', 'Sắp hết hạn', n('expiring')], ['expired', 'Hết hạn', n('expired')], ['revoked', 'Đã khoá', n('revoked')]])}<span class="sp"></span>${can('keys', 'create') && btn('new', '', '+ Tạo License Key', 'pri')}</div>
    <div class="row">${search('Tìm KEY, khách hàng hoặc mã CPU')}${sel('cust', 'Khách', [['', 'Tất cả'], ...customers().map((c) => [c.id, c.name])])}${sel('dev', 'Thiết bị', [['', 'Tất cả'], ['none', 'Chưa gắn'], ['full', 'Đã đủ máy']])}${sel('exp', 'Còn giờ', [['', 'Mọi lúc'], ['1', '24 giờ'], ['7', '168 giờ'], ['30', '720 giờ']])}${btn('clear', '', 'Xoá lọc', 'bad')}</div>
    <div class="row"><span class="mut">Hiển thị ${list.length} / ${all.length} KEY · Đã chọn ${S.sel.size}</span><span class="sp"></span>${btn('hide', '', S.hide ? 'Hiện mã KEY' : 'Ẩn mã KEY')}${can('keys', 'export') && btn('xkeys', '', 'Xuất Excel', 'ok')}${can('keys', 'lock') && btn('bulk', '', 'Khoá hàng loạt', '', !S.sel.size)}</div>
    ${table([h`<th><input type="checkbox" data-act="all" aria-label="Chọn tất cả" ${list.length && list.every((k) => S.sel.has(k.id)) ? 'checked' : ''}></th>`, th('Mã KEY', 'key'), th('Khách hàng', 'cust'), th('Giờ còn lại', 'exp'), th('Thiết bị', 'dev'), th('Trạng thái', 'state'), th('Thao tác')], list.map((k, i) => {
      const dev = k.boundDevices || [], hs = health(k);
      return h`<tr><td><input type="checkbox" data-act="pick" data-id="${k.id}" aria-label="Chọn" ${S.sel.has(k.id) ? 'checked' : ''}></td>
      <td><b>${S.hide ? k.key.slice(0, 4) + '-••••-••••' : k.key}</b><div class="row"><span class="mut">#${i + 1}</span>${btn('copykey', k.id, 'Chép')}</div></td>
      <td>${k.label || '—'}${pinned.has(custId(k.label || '')) && h`<div class="mut">★ Đã ghim</div>`}</td>
      <td>${k.isLifetime ? 'Vĩnh viễn' : remaining(k.balanceMin)}</td>
      <td>${dev.length}/${k.maxDevices || 1} máy<div>${dev[0] && h`<span class="dev">${dev[0]}${dev.length > 1 ? ` +${dev.length - 1}` : ''}</span>`}</div>${k.lastUsedAt && h`<div class="mut">Gần nhất: ${dt(k.lastUsedAt)}</div>`}</td>
      <td><span class="tag ${hs}">● ${STATE_TEXT[hs]}</span></td>
      <td><div class="row" style="flex-wrap:nowrap">${can('keys', 'create') && btn('renew', k.id, '+ Gia hạn', 'pri', k.isLifetime || k.status === 'revoked')}${can('templates') && ibtn('msg', k.id, 'msg', 'Chép tin nhắn gửi khách')}${S.sup && ibtn('transfer', k.id, 'unbind', 'Chuyển máy hỏng', '', k.status === 'revoked')}${can('keys', 'lock') && ibtn('lock', k.id, k.status === 'revoked' ? 'unlock' : 'lock', k.status === 'revoked' ? 'Mở khoá KEY' : 'Khoá KEY', k.status === 'revoked' ? 'ok' : 'warn')}${S.sup && ibtn('delkey', k.id, 'trash', 'Xoá KEY (chỉ khi chưa gắn máy, chưa có khoản thu)', 'bad', k.status !== 'new' || paidFor(k.key))}</div></td></tr>`;
    }))}`;
  },
  customers() {
    const list = customers().filter((c) => match(c.name, c.code, c.contact, ...c.keys.map((k) => k.key)) && (!S.f.nk || (S.f.nk === '1' ? c.keys.length === 1 : c.keys.length > 1)));
    return h`<div class="row">${search('Tìm tên, mã KH, liên hệ, mã KEY')}${sel('nk', 'Số KEY', [['', 'Tất cả'], ['1', '1 KEY'], ['2', 'Từ 2 KEY']])}${can('customers', 'edit') && btn('cust', '', '+ Thêm khách', 'pri')}${can('customers', 'export') && btn('xcust', '', 'Xuất Excel', 'ok')}</div>
    ${table([th('Khách hàng'), th('Liên hệ'), th('KEY'), th('Đã thu'), th('Thao tác')], list.map((c) => h`<tr><td>${c.pinned ? '★ ' : ''}<b>${c.name}</b><div class="mut">${c.code}</div></td><td>${c.contact || '—'}</td><td>${c.keys.length} KEY</td><td>${can('revenue') ? money(S.data.payments.filter((p) => !p.refunded && custId(p.customer || '') === c.id).reduce((a, p) => a + p.amount, 0)) : '—'}</td>
    <td><div class="row">${can('customers', 'hours') && btn('hours', c.id, '+ Giờ', 'pri', !c.keys.length)}${btn('ckeys', c.id, 'Xem KEY')}${can('revenue') && btn('history', c.id, 'Lịch sử mua')}${can('customers', 'edit') && h`${btn('cust', c.id, 'Sửa')}${btn('pin', c.id, c.pinned ? 'Bỏ ghim' : 'Ghim')}`}</div></td></tr>`))}`;
  },
  trials() {
    const all = S.data.trials, n = (s) => all.filter((t) => trialState(t) === s).length;
    const list = all.filter((t) => (!S.f.state || trialState(t) === S.f.state) && match(t.machineId || t.id, t.cpuLabel));
    return h`<div class="stats">${stat('Tổng máy', all.length)}${stat('Đang dùng thử', n('active'), 'var(--ok)')}${stat('Đã hết giờ', n('expired'), 'var(--wn)')}${stat('Đã khoá', n('blocked'), 'var(--bad)')}</div>
    ${chips([['', 'Tất cả', all.length], ['active', 'Đang dùng thử', n('active')], ['expired', 'Hết giờ', n('expired')], ['blocked', 'Đã khoá', n('blocked')]])}<div class="row">${search('Tìm theo mã máy hoặc cấu hình')}</div>
    ${table([th('Máy'), th('Hạn'), th('Trạng thái'), th('Thao tác')], list.map((t) => h`<tr><td><b>${t.machineId || t.id}</b><div class="mut">${t.cpuLabel}</div></td><td>${dt(t.expiresAt)}<div class="mut">${left(t.expiresAt || 0)}</div></td><td><span class="tag ${trialState(t)}">${STATE_TEXT[trialState(t)]}</span></td>
    <td><div class="row">${can('trials', 'time') && h`${btn('ttime', t.id, 'Thời gian')}${btn('treset', t.id, 'Reset 1h')}`}${can('trials', 'create') && can('keys', 'create') && btn('new', t.id, 'Tạo KEY', 'pri')}${can('trials', 'lock') && btn('tblock', t.id, t.blocked ? 'Mở khoá' : 'Khoá máy', t.blocked ? 'ok' : 'warn')}${S.sup && btn('tdel', t.id, 'Xoá', 'bad')}</div></td></tr>`))}`;
  },
  revenue() {
    const mine = S.data.payments.filter((p) => S.sup || p.by === S.user.uid);
    const months = [...new Set(mine.map((p) => ym(p.at)))].sort().reverse();
    const list = mine.filter((p) => (!S.f.month || ym(p.at) === S.f.month) && (!S.f.acc || p.byEmail === S.f.acc) && match(p.customer, p.key, p.byEmail)).sort((a, b) => b.at - a.at);
    const ok = list;
    return h`<div class="stats">${stat('Thực thu', money(ok.reduce((a, p) => a + p.amount, 0)))}${stat('Số khoản thu', ok.length, 'var(--ok)')}${stat('Tổng giờ khách đã mua', ok.reduce((a, p) => a + (p.hours || 0), 0) + ' giờ', 'var(--wn)')}${stat('Hoàn tiền', money(list.filter((p) => p.amount < 0).reduce((a, p) => a + p.amount, 0)), 'var(--bad)')}</div>
    <div class="row">${search('Tìm khách, KEY, người thu')}${sel('month', 'Tháng', [['', 'Tất cả'], ...months.map((m) => [m, m])])}${sel('acc', 'Tài khoản', [['', 'Tất cả'], ...[...new Set(mine.map((p) => p.byEmail))].map((e) => [e, e])])}<span class="sp"></span>${btn('xrev', '', 'Xuất Excel', 'ok')}</div>
    ${table([th('Ngày'), th('Khách hàng'), th('KEY'), th('Loại'), th('Gói đã bán'), th('Thời hạn'), th('Thành tiền'), th('Người thu'), th('Thao tác')], list.map((p) => h`<tr><td>${dt(p.at)}</td><td>${p.customer || '—'}</td><td>${p.key}</td><td>${kind(p)}</td><td>${soldAs(p)}</td><td>${soldTerm(p)}</td><td>${p.amount < 0 ? h`<span style="color:var(--bad)">${money(p.amount)}</span>` : money(p.amount)}</td><td>${p.byEmail}</td><td>${S.sup && h`<div class="row">${p.amount > 0 && btn('refund', p.id, 'Hoàn tiền')}</div>`}</td></tr>`))}`;
  },
  sales() {
    const by = {};
    S.data.payments.filter((p) => !p.refunded && (S.sup || p.by === S.user.uid) && (!S.f.month || ym(p.at) === S.f.month)).forEach((p) => { const r = (by[p.byEmail] ||= { n: 0, h: 0, a: 0 }); r.n++; r.h += p.hours || 0; r.a += p.amount; });
    const months = [...new Set(S.data.payments.map((p) => ym(p.at)))].sort().reverse();
    return h`<div class="row">${sel('month', 'Tháng', [['', 'Tất cả'], ...months.map((m) => [m, m])])}</div>${table([th('Hạng'), th('Người thu'), th('Số khoản'), th('Số giờ đã bán'), th('Doanh số')], Object.entries(by).sort((a, b) => b[1].a - a[1].a).map(([e, r], i) => h`<tr><td><b>${i + 1}</b></td><td>${e}</td><td>${r.n}</td><td>${r.h}</td><td><b>${money(r.a)}</b></td></tr>`))}`;
  },
  pricing() {
    return h`<div class="row"><span class="mut">Giá mới chỉ áp dụng cho giao dịch từ lúc lưu.</span><span class="sp"></span>${S.sup && btn('plan', '', '+ Thêm gói', 'pri')}</div>
    ${table([th('Gói'), th('Thời hạn'), th('Giá bán'), th('Thao tác')], [...S.data.plans].sort((a, b) => (a.hours || 9e9) - (b.hours || 9e9)).map((p) => h`<tr><td>${p.name}</td><td>${planDuration(p)}</td><td><b>${money(p.price)}</b></td><td><div class="row">${S.sup && btn('plan', p.id, 'Sửa')} ${S.sup && btn('delplan',p.id,'Xoá','bad')}</div></td></tr>`), 'Chưa có gói giá — bấm "Thêm gói"')}
    ${S.sup && h`<h2>Lịch sử giá</h2>${table([th('Thời gian'), th('Gói'), th('Giá cũ'), th('Giá mới'), th('Người sửa')], [...S.data.priceHistory].sort((a, b) => b.at - a.at).map((p) => h`<tr><td>${dt(p.at)}</td><td>${p.name}</td><td>${money(p.from)}</td><td>${money(p.to)}</td><td>${p.by}</td></tr>`))}`}`;
  },
  perms() {
    const m = S.data.admins.find((a) => a.id === S.member);
    if (m) {
      const p = m.perms || DEFAULT_PERMS;
      return h`<div class="row">${btn('back', '', '‹ Quay lại')}</div><div class="card row"><b>${m.email}</b><span class="mut">Admin phụ</span><span class="sp"></span>${btn('sendreset', m.id, 'Gửi link đặt mật khẩu')}${btn('revoke', m.id, 'Thu hồi quyền', 'bad')}</div>
      <form class="card" data-form="perms"><h2>Quyền được dùng</h2>${Object.entries(MATRIX).map(([sec, acts]) => h`<div class="row" style="padding:9px 0;border-top:1px solid var(--soft)"><b style="width:110px">${PAGES.find((x) => x[0] === sec)[1]}</b>${Object.entries(acts).map(([a, t]) => h`<label class="row"><input type="checkbox" name="${sec}.${a}" ${p[sec]?.[a] ? 'checked' : ''}>${t}</label>`)}</div>`)}<p class="mut">Tắt "Xem" sẽ ẩn mục và tắt mọi quyền trong mục. Quyền này ẩn/hiện nút trên trang; muốn chặn cả ở máy chủ cần siết Firestore Rules.</p><button class="btn pri">Lưu quyền</button></form>`;
    }
    return h`${S.data.accessRequests.map((r) => h`<div class="card row"><b>Yêu cầu truy cập</b><span>${r.email}</span><span class="sp"></span>${btn('dismiss', r.id, 'Bỏ qua')}${btn('grant', r.id, 'Cấp quyền', 'pri')}</div>`)}
    <div class="row"><span class="mut">Super Admin cố định: ${SUPERS.join(', ')}</span><span class="sp"></span>${btn('staff', '', '+ Thêm nhân viên', 'pri')}</div>
    ${table([th('Tài khoản'), th('Vai trò'), th('Thao tác')], S.data.admins.map((a) => h`<tr><td>${a.email || a.id}</td><td>${a.role === 'superadmin' ? 'Super Admin' : 'Admin phụ'}</td><td>${a.role !== 'superadmin' && h`<div class="row">${btn('member', a.id, 'Phân quyền', 'pri')}${btn('revoke', a.id, 'Thu hồi', 'bad')}</div>`}</td></tr>`))}`;
  },
  templates() {
    const text = S.data.settings.find((s) => s.id === 'template')?.text || TPL;
    const sample = { key: 'AAP-ABCD-EFGH-JKLM', label: 'Khách hàng mẫu', isLifetime: false, expiresAt: Date.now() + 30 * DAY, maxDevices: 1 };
    return h`<div class="stats"><form class="card" data-form="tpl"><h2>Mẫu tin nhắn</h2><textarea class="tpl" name="text" ${can('templates', 'edit') ? '' : 'readonly'}>${text}</textarea><p class="mut">Biến: {key} {customer} {duration} {devices}</p>${can('templates', 'edit') && h`<div class="row"><button class="btn pri">Lưu mẫu</button><button type="button" class="btn" data-act="tplreset">Khôi phục mặc định</button></div>`}</form>
    <div class="card"><h2>Xem trước</h2><pre>${message(sample)}</pre></div></div>`;
  },
  logs() {
    const since = S.f.days ? Date.now() - Number(S.f.days) * DAY : 0;
    return h`<div class="row">${search('Tìm hành động, tài khoản')}${sel('days', 'Thời gian', [['', 'Tất cả'], ['1', '24 giờ'], ['7', '168 giờ'], ['30', '720 giờ']])}${sel('lacc', 'Tài khoản', [['', 'Tất cả'], ...[...new Set(S.data.auditLog.map((l) => l.by))].map((e) => [e, e])])}</div>${table([th('Thời gian'), th('Hoạt động'), th('Tài khoản')], S.data.auditLog.filter((l) => l.at >= since && (!S.f.lacc || l.by === S.f.lacc) && match(l.action, l.by)).sort((a, b) => b.at - a.at).slice(0, 200).map((l) => h`<tr><td>${dt(l.at)}</td><td>${l.action}</td><td>${l.by}</td></tr>`))}`;
  },
};

function loginView() {
  return h`<form class="login card" data-form="login"><h1>Anti AI Photo · Admin</h1>${S.err && h`<div class="tag expired" style="white-space:normal">${S.err}</div>`}
  ${S.user ? h`<div class="mut">UID: ${S.user.uid}</div>${btn('out', '', 'Thoát bản thử')}` : h`<input name="email" type="email" placeholder="Email" autocomplete="username" required><input name="password" type="password" placeholder="Mật khẩu" autocomplete="current-password" required><button class="btn pri">Đăng nhập</button><button type="button" class="btn" data-act="google">Đăng nhập với Google</button><button type="button" class="btn" data-act="forgot">Quên mật khẩu</button>`}</form>`;
}

function render() {
  if (!S.ready) { $('#app').innerHTML = '<p style="padding:24px">Đang tải…</p>'; return; }
  if (!S.admin) { $('#app').innerHTML = loginView().s; $('#modal').innerHTML = ''; shown = null; return; }
  if (!allowed(S.page)) S.page = PAGES.find((p) => allowed(p[0]))?.[0] || 'keys';
  const focus = document.activeElement?.id, pos = document.activeElement?.selectionStart;
  const count = { keys: S.data.licenses.length, trials: S.data.trials.length, perms: S.data.accessRequests.length || '' };
  let group = '';
  const menu = PAGES.map(([id, label, , g]) => { if (g) group = g; if (!allowed(id)) return ''; const head = group; group = ''; return h`${head && h`<div class="group">${head}</div>`}<button class="menu ${S.page === id ? 'on' : ''}" data-act="page" data-id="${id}">${ic(id)}<span>${label}</span>${count[id] !== undefined && count[id] !== '' && h`<i>${count[id]}</i>`}</button>`; });
  $('#app').innerHTML = h`${DEMO && h`<div class="banner"><b>ADMIN V3 · XEM TRƯỚC</b> Giao diện V2 · Kết nối APP Demo trên máy này <button data-act="restart">Tải lại</button><button data-act="test">Kiểm thử V3</button><button data-act="role" data-id="admin">Admin</button><button data-act="role" data-id="nv01">Nhân viên Linh</button><button data-act="role" data-id="nv02">Nhân viên Nam</button></div>`}<div class="shell"><aside><div class="brand"><div class="logo">${ic('perms')}</div><div><b>Anti AI Photo</b><small>ADMIN · V3 TEST</small></div></div>${menu}
  <div class="foot"><button class="btn" data-act="theme">Sáng / Tối</button><div>${['#2563eb', '#0d8a72', '#7c4fd6'].map((c) => h`<button class="dot" style="background:${c}" data-act="accent" data-id="${c}" aria-label="Đổi màu nút"></button>`)}</div><div class="who">${S.user.email}</div></div></aside>
  <main><div class="row"><div><h1>${PAGES.find((p) => p[0] === S.page)[2]}</h1><div class="mut">Cập nhật lúc ${dt(S.at)}</div></div><span class="sp"></span>${S.sup && btn('backup', '', 'Sao lưu JSON', 'top blue')}${btn('refresh', '', 'Làm mới', 'top teal')}${btn('pass', '', 'Đổi mật khẩu', 'top violet')}${btn('out', '', 'Thoát', 'top rose')}</div>
  ${S.err && h`<div class="card tag expired" style="white-space:normal">${S.err}</div>`}
  ${S.missing.length > 0 && h`<div class="card tag expiring" style="white-space:normal">Chưa đọc được: ${S.missing.join(', ')}. Cần thêm Firestore Rules trong file firestore-additions.rules.</div>`}
  ${VIEW[S.page]()}</main></div>`.s;
  if (focus === 'q') { const q = $('#q'); q?.focus(); q?.setSelectionRange(pos, pos); }
  renderDialog();
}

/* ---------- dialogs ---------- */
function open(d) { S.dlg = d; renderDialog(); }
function close() { S.dlg = null; renderDialog(); }
let shown = null;
function renderDialog() {
  const d = S.dlg;
  if (d === shown) return;
  shown = d;
  setTimeout(() => d && sync($('#modal form')), 0);
  $('#modal').innerHTML = d ? h`<div class="ov"><form class="dlg ${d.wide ? 'wide' : ''}" data-form="dlg" role="dialog" aria-modal="true"><h2>${d.title}</h2>${d.body}<div class="row"><span class="sp"></span><button type="button" class="btn" data-act="close">${d.ok ? 'Huỷ' : 'Đóng'}</button>${d.ok && h`<button class="btn ${d.cls || 'pri'}">${d.ok}</button>`}</div></form></div>`.s : '';
}
const field = (label, name, value = '', attrs = '') => h`<label>${label}<input name="${name}" value="${value}" ${new Safe(attrs)}></label>`;
const confirmDlg = (title, text, ok, fn, cls = 'bad', reason = false) => open({ title, body: h`<p>${text}</p>${reason && field('Lý do (bắt buộc)', 'reason', '', 'required')}`, ok, cls, submit: fn });

// Hours and money are linked both ways; every added hour produces a payment.
function timeFields(start = 720) {
  if (!timed().length) return h`<p class="tag expiring" style="white-space:normal">Chưa có bảng giá nên chưa tính được tiền.${S.sup ? '' : ' Hãy báo Super Admin thêm gói giá.'}</p>${S.sup && h`<button type="button" class="btn pri" data-act="seed">Dùng giá mẫu theo Figma</button>`}`;
  const chipsList = [[1, '1 giờ'], [24, '24 giờ'], [168, '168 giờ'], [720, '720 giờ']];
  return h`<div class="row">${chipsList.map(([v, t]) => h`<button type="button" class="btn" data-act="dur" data-id="${v}">${t}</button>`)}${lifePlan() && h`<button type="button" class="btn" data-act="dur" data-id="life">Vĩnh viễn</button>`}</div>
  <input type="hidden" name="life" value="">
  <div><span class="mut">Số giờ</span><div class="row" style="flex-wrap:nowrap"><button type="button" class="btn sq" data-act="step" data-id="-1">−</button><input name="hours" aria-label="Số giờ" inputmode="numeric" value="${start}" style="flex:1;text-align:center"><button type="button" class="btn sq" data-act="step" data-id="1">+</button></div></div>
  ${field('Số tiền (đ) — nhập tiền thì tự ra số giờ', 'amount', num(priceFor(start)), 'inputmode="numeric" style="font-size:20px;font-weight:700;color:var(--ac)"')}
  <p class="mut" data-sum aria-live="polite"></p>`;
}
// keep the other box, the new expiry and the summary up to date
function sync(f, from) {
  if (!f?.hours) return;
  const life = f.life.value === '1';
  if (from === 'amount') { const a = digits(f.amount.value); f.amount.value = num(a); f.hours.value = hoursFor(a) || ''; }
  if (from === 'hours') { const n = Math.min(MAXH, digits(f.hours.value)); f.hours.value = n || ''; f.amount.value = num(priceFor(n)); }
  f.hours.disabled = f.amount.disabled = life;
  if (life) { f.hours.value = ''; f.amount.value = num(lifePlan()?.price); }
  const hours = digits(f.hours.value), amount = digits(f.amount.value), qty = f.qty ? (norm(f.custom.value) ? 1 : Math.min(20, Math.max(1, digits(f.qty.value)))) : 1;
  const k = f.key && S.data.licenses.find((x) => x.id === f.key.value);
  const until = life ? 'Vĩnh viễn' : hours ? dt((k ? Math.max(Date.now(), k.expiresAt || 0) : Date.now()) + hours * HOUR) : '—';
  const spare = !life && amount > priceFor(hours) ? ` · dư ${money(amount - priceFor(hours))} so với bảng giá` : '';
  const out = f.querySelector('[data-sum]');
  if (out) out.textContent = !life && !hours ? `Số tiền chưa đủ mua 1 giờ (${money(priceFor(1))}).` : `${life ? 'Vĩnh viễn' : durText(hours)} · ${money(amount)}${qty > 1 ? ` mỗi key, tổng ${money(amount * qty)}` : ''}${spare} · Hạn mới: ${until} · Người thu: ${S.user.email}`;
}
function readTime(v) {
  if (!S.data.plans.length) throw new Error('Chưa có bảng giá.');
  const lifetime = v.life === '1';
  const hours = lifetime ? 0 : Math.min(MAXH, digits(v.hours));
  const amount = lifetime ? lifePlan()?.price || 0 : digits(v.amount);
  if (!lifetime && !hours) throw new Error('Nhập số giờ hoặc số tiền đủ mua ít nhất 1 giờ.');
  if (!amount) throw new Error('Thêm giờ phải có số tiền lớn hơn 0.');
  return { lifetime, hours, amount };
}
const saveError = (e) => (e?.code === 'permission-denied' ? new Error('Firestore từ chối. Chưa lưu KEY và khoản thu — kiểm tra đã Publish Rules mới.') : e);
function createDialog(machine = '') {
  open({ title: 'Tạo License Key mới', ok: 'Tạo key', body: h`<b>1. Mã máy (bắt buộc)</b>${field('Mã CPU máy *', 'machine', machine, 'required placeholder="VD: CPU-XXXX-XXXX"')}
    <b>2. Thông tin khách (không bắt buộc)</b>${field('Tên khách hàng', 'label', '', 'maxlength="120" list="cl"')}<datalist id="cl">${customers().map((c) => h`<option value="${c.name}"></option>`)}</datalist>
    <div class="row">${field('Số điện thoại', 'phone', '', 'maxlength="30" inputmode="tel"')}${field('Email', 'email', '', 'type="email" maxlength="120"')}</div>
    <b>3. Dùng trong bao lâu?</b>${timeFields()}
    <b>4. Thông tin key</b><div class="row">${field('Cần tạo mấy key', 'qty', 1, 'type="number" min="1" max="20"')}</div>${field('Tự đặt mã key (không bắt buộc)', 'custom')}
    <p class="mut">Không nhập tên: hệ thống tự đặt noname_1, noname_2… và cấp mã KH.</p>`,
  submit: (v) => { let summary = ''; return run(async () => {
    const t = readTime(v), custom = norm(v.custom), bound = v.machine.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!/^[A-Z0-9_-]{8,64}$/.test(bound)) throw new Error('Mã CPU không hợp lệ (8–64 ký tự A-Z, 0-9, -, _).');
    if (custom && !/^[A-Z0-9_-]{6,40}$/.test(custom)) throw new Error('Mã key tuỳ chỉnh không hợp lệ (6–40 ký tự A-Z, 0-9, -, _).');
    const label = v.label.trim() || 'noname_' + (1 + Math.max(0, ...S.data.licenses.map((k) => Number(/^noname_(\d+)$/.exec(k.label || '')?.[1]) || 0)));
    const qty = custom ? 1 : Math.min(20, Math.max(1, digits(v.qty) || 1));
    const made = [], ops = [];
    for (let i = 0; i < qty; i++) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const part = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => chars[b % 32]).join('');
      const key = custom || `AAP-${part()}-${part()}-${part()}`;
      if (await store.get('licenses', key)) throw new Error(`Key "${key}" đã tồn tại.`);
      ops.push(['set', 'licenses', key, { key, label, status: 'active', isLifetime: t.lifetime, expiresAt: t.lifetime ? null : TS(Date.now() + t.hours * HOUR), durationDays: Math.floor(t.hours / 24), maxDevices: Math.min(20, Math.max(1, digits(v.max) || 1)), boundDevices: [bound], activatedAt: null, lastUsedAt: null, createdBy: S.user.uid, createdAt: NOW, updatedAt: NOW }]);
      ops.push(payOp({ key, customer: label, hours: t.hours, lifetime: t.lifetime, amount: t.amount }));
      made.push(key);
    }
    await store.batch(ops).catch((e) => { throw saveError(e); });
    const contact = [v.phone.trim(), v.email.trim()].filter(Boolean).join(' · ');
    if (contact) await store.set('customers', custId(label), { name: label, contact: contact.slice(0, 200), pinned: false }).catch(() => toast('Đã tạo key, nhưng chưa lưu được liên hệ khách.'));
    summary = `Đã tạo ${made.length} key cho ${label} · ${durText(t.hours, t.lifetime)} · ${money(t.amount * made.length)}`;
    setTimeout(() => open({ title: `Đã tạo ${made.length} key`, body: h`<pre>${made.join('\n')}</pre><p>${summary}</p>` }), 0);
  }, () => summary); } });
}
function renewDialog(keys) {
  const usable = keys.filter((k) => !k.isLifetime);
  if (!usable.length) return toast('Các KEY này đã là Vĩnh viễn.');
  open({ title: 'Cộng giờ cho khách', ok: 'Cộng giờ', body: h`<label>KEY<select name="key">${usable.map((k) => h`<option value="${k.id}">${k.key} · ${left(k.expiresAt || 0)} (${dt(k.expiresAt)})</option>`)}</select></label>${timeFields(1)}`,
  submit: (v) => { let summary = ''; return run(async () => {
    const k = await store.get('licenses', v.key), t = readTime(v);
    if (!k) throw new Error('Không tìm thấy KEY.');
    if (k.isLifetime) throw new Error('KEY đã là Vĩnh viễn.');
    const patch = t.lifetime ? { isLifetime: true, expiresAt: null, durationDays: 0, updatedAt: NOW }
      : { isLifetime: false, expiresAt: TS(Math.max(Date.now(), k.expiresAt || 0) + t.hours * HOUR), durationDays: Math.min(36500, (k.durationDays || 0) + Math.round(t.hours / 24)), updatedAt: NOW };
    await store.batch([['update', 'licenses', k.id, patch], payOp({ key: k.key, customer: k.label || '', hours: t.hours, lifetime: t.lifetime, amount: t.amount })]).catch((e) => { throw saveError(e); });
    summary = `Đã cộng ${durText(t.hours, t.lifetime)} cho ${k.key} · ${money(t.amount)}`;
  }, () => summary); } });
}
// Money received for a key whose time was already given (does not change the key).
function paymentDialog() {
  open({ title: 'Ghi nhận khoản thu', ok: 'Lưu khoản thu', body: h`<p class="mut">Chỉ ghi tiền, không cộng giờ. Dùng cho KEY đã cấp giờ nhưng chưa ghi thu.</p><label>KEY<select name="key">${S.data.licenses.map((k) => h`<option value="${k.id}">${k.key} · ${k.label || '—'}</option>`)}</select></label>${timeFields(1)}`,
  submit: (v) => run(async () => { const k = await store.get('licenses', v.key), t = readTime(v); await store.batch([payOp({ key: k.key, customer: k.label || '', hours: t.hours, lifetime: t.lifetime, amount: t.amount })]); }, 'Đã lưu khoản thu') });
}

/* ---------- actions ---------- */
const byId = (c, id) => S.data[c].find((x) => x.id === id);
const setTrial = (id, patch, msg) => run(() => store.update('trials', id, { ...patch, updatedAt: NOW }), msg);
const ACT = {restart:()=>location.reload(),
  page: (id) => { S.page = id; S.q = ''; S.f = {}; S.sel.clear(); S.member = null; render(); },
  chip: (id) => { S.f.state = id; render(); },
  clear: () => { S.q = ''; S.f = {}; render(); },
  sort: (id) => { const [c, d] = S.sort[S.page] || []; S.sort[S.page] = [id, c === id ? -d : 1]; render(); },
  close, refresh: () => load().then(() => toast('Đã làm mới dữ liệu')),
  hide: () => { S.hide = !S.hide; render(); },
  theme: () => setPref('theme', document.documentElement.dataset.theme === 'dark' ? '' : 'dark'),
  accent: (c) => setPref('accent', c),
  out: () => location.reload(),
  google: () => signin(() => store.google()),
  forgot: async () => { const e = $('[name=email]').value.trim(); if (!e) return toast('Nhập email trước.'); try { await store.reset(e); } catch { /* do not reveal whether the account exists */ } toast('Nếu email có tài khoản, thư đặt lại mật khẩu đã được gửi.'); },
  pick: (id) => { S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); render(); },
  all: () => { const l = keyList(), on = l.every((k) => S.sel.has(k.id)); S.sel = new Set(on ? [] : l.map((k) => k.id)); render(); },
  copykey: (id) => copy(byId('licenses', id).key),
  msg: (id) => copy(message(byId('licenses', id))),
  dur: (id) => { const f = $('#modal form'); f.life.value = id === 'life' ? '1' : ''; f.hours.disabled = f.amount.disabled = false; if (id !== 'life') f.hours.value = id; sync(f, id === 'life' ? '' : 'hours'); },
  step: (id) => { const f = $('#modal form'); if (f.life.value) return; f.hours.value = Math.max(1, digits(f.hours.value) + Number(id)); sync(f, 'hours'); },
  seed: () => run(async () => { for (const [id, name, hours, price] of DEFAULT_PLANS) await store.set('plans', id, { name, hours, price }); }, 'Đã thêm bảng giá mẫu — hãy sửa lại giá thật ở mục Bảng giá'),
  addpay: () => paymentDialog(),
  history: (id) => {
    const c = customers().find((x) => x.id === id), list = S.data.payments.filter((p) => custId(p.customer || '') === id && (S.sup || p.by === S.user.uid)).sort((a, b) => b.at - a.at), ok = list.filter((p) => !p.refunded);
    open({ title: `Lịch sử mua · ${c.name} (${c.code})`, wide: true, body: h`<p><b>Tổng đã mua: ${ok.reduce((a, p) => a + (p.hours || 0), 0)} giờ · Tổng đã trả: ${money(ok.reduce((a, p) => a + p.amount, 0))}</b></p>${table([th('Ngày'), th('Mã key'), th('Loại'),th('Gói đã mua'), th('Thời hạn'), th('Số tiền'), th('Người cộng')], list.map((p) => h`<tr><td>${dt(p.at)}</td><td>${p.key}</td><td>${kind(p)}${p.refunded ? ' (hoàn tiền)' : ''}</td><td>${soldAs(p)}</td><td>${soldTerm(p)}</td><td>${money(p.amount)}</td><td>${p.byEmail}</td></tr>`))}` });
  },
  new: (id) => createDialog(id ? byId('trials', id)?.machineId || id : ''),
  renew: (id) => renewDialog([byId('licenses', id)]),
  unbind: (id) => confirmDlg('Gỡ máy khỏi KEY?', (byId('licenses', id).boundDevices || []).join(', ') + ' — máy này phải kích hoạt lại mới dùng được.', 'Gỡ máy', () => run(() => store.update('licenses', id, { boundDevices: [], updatedAt: NOW }), `Đã gỡ máy khỏi ${id}`), 'warn'),
  lock: (id) => {
    const off = byId('licenses', id).status === 'revoked';
    confirmDlg(off ? 'Mở khoá KEY này?' : 'Khoá KEY này?', off ? id + ' sẽ dùng lại được.' : id + ' sẽ ngừng dùng được, có thể mở lại.', off ? 'Mở khoá' : 'Khoá KEY', (v) => run(() => store.update('licenses', id, { status: off ? 'active' : 'revoked', updatedAt: NOW }), `${off ? 'Đã mở khoá' : 'Đã khoá'} ${id}${v.reason ? ' · ' + v.reason : ''}`), off ? 'ok' : 'warn', !off);
  },
  bulk: () => { const ids = [...S.sel]; confirmDlg('Khoá hàng loạt?', `Khoá ${ids.length} KEY đã chọn.`, 'Khoá các KEY', () => run(async () => { for (const id of ids) await store.update('licenses', id, { status: 'revoked', updatedAt: NOW }); S.sel.clear(); }, `Đã khoá ${ids.length} KEY`)); },
  delkey: (id) => confirmDlg('Xoá vĩnh viễn KEY?', id + ' — không thể hoàn tác.', 'Xoá KEY', (v) => run(() => store.del('licenses', id), `Đã xoá ${id} · ${v.reason}`), 'bad', true),
  xkeys: () => csv('license-key', [['Mã KEY', 'Khách', 'Trạng thái', 'Hết hạn', 'Số máy', 'Thiết bị'], ...keyList().map((k) => [k.key, k.label, STATE_TEXT[health(k)], k.isLifetime ? 'Vĩnh viễn' : dt(k.expiresAt), k.maxDevices, (k.boundDevices || []).join(' ')])]),
  cust: (id) => {
    const c = customers().find((x) => x.id === id);
    open({ title: c ? 'Sửa khách hàng' : 'Thêm khách hàng', ok: 'Lưu', body: h`${field('Tên khách', 'name', c?.name || '', `required maxlength="120" ${c ? 'readonly' : ''}`)}${field('Liên hệ (SĐT / email)', 'contact', c?.contact || '', 'maxlength="200"')}`,
      submit: (v) => run(() => store.set('customers', custId(v.name), { name: v.name.trim(), contact: v.contact.trim(), pinned: !!c?.pinned }), 'Đã cập nhật khách hàng') });
  },
  pin: (id) => { const c = customers().find((x) => x.id === id); run(() => store.set('customers', id, { name: c.name, contact: c.contact, pinned: !c.pinned }), 'Đã cập nhật ghim'); },
  hours: (id) => renewDialog(customers().find((x) => x.id === id).keys),
  ckeys: (id) => { const c = customers().find((x) => x.id === id); open({ title: 'KEY của khách: ' + c.name, wide: true, body: table([th('Mã KEY'), th('Thời hạn'), th('Thiết bị'), th('Trạng thái')], c.keys.map((k) => h`<tr><td><b>${k.key}</b></td><td>${k.isLifetime ? 'Vĩnh viễn' : dt(k.expiresAt)}</td><td>${(k.boundDevices || []).length}/${k.maxDevices || 1}</td><td><span class="tag ${health(k)}">${STATE_TEXT[health(k)]}</span></td></tr>`)) }); },
  xcust: () => csv('khach-hang', [['Khách', 'Liên hệ', 'Số KEY'], ...customers().map((c) => [c.name, c.contact, c.keys.length])]),
  ttime: (id) => open({ title: 'Đổi thời gian dùng thử', ok: 'Áp dụng', body: field('Số phút cộng thêm (số âm để trừ)', 'min', 60, 'type="number" required'), submit: (v) => setTrial(id, { expiresAt: TS(Math.max(Date.now(), byId('trials', id).expiresAt || 0) + Number(v.min) * 6e4) }, `Đã đổi giờ máy ${id}`) }),
  treset: (id) => confirmDlg('Đặt lại 1 giờ dùng thử?', 'Hạn mới được tính từ bây giờ.', 'Đặt lại', () => setTrial(id, { expiresAt: TS(Date.now() + HOUR), blocked: false }, `Đã đặt lại 1 giờ cho ${id}`), 'warn'),
  tblock: (id) => { const b = !byId('trials', id).blocked; confirmDlg(b ? 'Khoá máy dùng thử?' : 'Mở khoá máy?', id, b ? 'Khoá máy' : 'Mở khoá', () => setTrial(id, { blocked: b }, `${b ? 'Đã khoá' : 'Đã mở khoá'} máy ${id}`), b ? 'warn' : 'ok'); },
  tdel: (id) => confirmDlg('Xoá máy dùng thử?', id + ' — máy có thể được dùng thử lại.', 'Xoá', () => run(() => store.del('trials', id), `Đã xoá máy ${id}`)),
  refund: (id) => confirmDlg('Ghi nhận hoàn tiền?', 'Khoản thu này sẽ bị trừ khỏi doanh thu.', 'Hoàn tiền', () => run(() => store.update('payments', id, { refunded: true }), 'Đã ghi hoàn tiền'), 'warn'),
  delpay: (id) => confirmDlg('Xoá khoản thu?', money(byId('payments', id).amount) + ' — tổng doanh thu sẽ giảm tương ứng.', 'Xoá khoản thu', () => run(() => store.del('payments', id), 'Đã xoá khoản thu')),
  xrev: () => csv('doanh-thu', [['Ngày', 'Khách', 'KEY', 'Giờ', 'Tiền', 'Người thu', 'Hoàn tiền'], ...S.data.payments.filter((p) => S.sup || p.by === S.user.uid).map((p) => [dt(p.at), p.customer, p.key, p.hours, p.amount, p.byEmail, p.refunded ? 'Có' : ''])]),
  plan: (id) => {
    const p = byId('plans', id);
    open({ title: p ? 'Sửa gói giá' : 'Thêm gói giá', ok: 'Lưu', body: h`${field('Tên gói', 'name', p?.name || '', 'required maxlength="60"')}${field('Số giờ (0 = Vĩnh viễn)', 'hours', p?.hours ?? 720, 'type="number" min="0" required')}${field('Giá bán (đ)', 'price', p?.price ?? 0, 'type="number" min="0" required')}`,
      submit: (v) => run(async () => {
        await store.set('plans', id || uid(), { name: v.name.trim(), hours: Number(v.hours), price: Number(v.price) });
        if (p && p.price !== Number(v.price)) { try { await store.set('priceHistory', uid(), { name: v.name, from: p.price, to: Number(v.price), by: S.user.email, at: NOW }); } catch { /* optional */ } }
      }, p ? 'Đã cập nhật gói' : 'Đã thêm gói') });
  },
  delplan: (id) => confirmDlg('Xoá gói giá?', 'Gói không còn dùng cho giao dịch mới. Doanh thu cũ giữ nguyên.', 'Xoá gói', () => run(() => store.del('plans', id), 'Đã xoá gói giá')),
  tplreset: () => run(() => store.set('settings', 'template', { text: TPL }), 'Đã khôi phục mẫu mặc định'),
  member: (id) => { S.member = id; render(); }, back: () => { S.member = null; render(); },
  grant: (id) => { const r = byId('accessRequests', id); run(async () => { await store.set('admins', id, { email: r.email, role: 'admin', addedBy: S.user.uid, createdAt: NOW }); await store.del('accessRequests', id); }, `Đã cấp quyền cho ${r.email}`); },
  dismiss: (id) => run(() => store.del('accessRequests', id), 'Đã bỏ qua yêu cầu'),
  revoke: (id) => confirmDlg('Thu hồi quyền Admin?', (byId('admins', id).email || id) + ' sẽ không vào được trang quản trị nữa.', 'Thu hồi quyền', () => { S.member = null; run(() => store.del('admins', id), 'Đã thu hồi quyền'); }),
  staff: () => open({ title: 'Thêm nhân viên', ok: 'Tạo và gửi link', body: h`${field('Email đăng nhập', 'email', '', 'type="email" required')}<p class="mut">Hệ thống gửi link đặt mật khẩu và xác minh email. Admin không biết mật khẩu.</p>`,
    submit: (v) => run(async () => { const email = v.email.trim().toLowerCase(); const id = await store.createAccount(email); await store.set('admins', id, { email, role: 'admin', addedBy: S.user.uid, createdAt: NOW }); }, 'Đã tạo tài khoản và gửi link') }),
  sendreset: (id) => store.reset(byId('admins', id).email).then(() => toast('Đã gửi link đặt mật khẩu')).catch(() => toast('Không gửi được email.')),
  pass: () => open({ title: 'Đổi mật khẩu', ok: 'Đổi mật khẩu', body: h`${field('Mật khẩu hiện tại', 'old', '', 'type="password" required')}${field('Mật khẩu mới (tối thiểu 8 ký tự)', 'next', '', 'type="password" minlength="8" required')}<p class="mut">Tài khoản đăng nhập bằng Google đổi mật khẩu tại Google.</p>`, submit: (v) => run(() => store.changePassword(v.old, v.next), 'Đã đổi mật khẩu') }),
  backup: () => { const { accessRequests, ...d } = S.data; download(`anti-ai-photo-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), exportedBy: S.user.email, ...d }, null, 2), 'application/json'); toast('Đã sao lưu JSON (hãy cất ở nơi riêng tư).'); },
};

/* ---------- events ---------- */
document.addEventListener('click', (e) => { const t = e.target.closest('[data-act]'); if (t && !t.disabled) ACT[t.dataset.act]?.(t.dataset.id || ''); });
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { S.q = e.target.value; if (!e.isComposing) render(); }
  const f = e.target.form, n = e.target.name;
  if (f?.hours && f.dataset.form === 'dlg') sync(f, n === 'hours' || n === 'amount' ? n : '');
});
document.addEventListener('compositionend', (e) => { if (e.target.id === 'q') { S.q = e.target.value; render(); } });
document.addEventListener('change', (e) => { if (e.target.name === 'key' && e.target.form?.hours) sync(e.target.form); const k = e.target.dataset.f; if (k) { S.f[k] = e.target.value; render(); } });
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target, v = Object.fromEntries(new FormData(f));
  if (f.dataset.form === 'login') signin(() => store.signIn(v.email.trim().toLowerCase(), v.password));
  if (f.dataset.form === 'dlg') S.dlg?.submit?.(v);
  if (f.dataset.form === 'tpl') run(() => store.set('settings', 'template', { text: v.text.slice(0, 2000) }), 'Đã lưu mẫu tin nhắn');
  if (f.dataset.form === 'perms') {
    const perms = {};
    for (const [sec, acts] of Object.entries(MATRIX)) { perms[sec] = {}; for (const a of Object.keys(acts)) perms[sec][a] = v[`${sec}.view`] && v[`${sec}.${a}`] ? 1 : 0; }
    run(() => store.update('admins', S.member, { perms }), 'Đã lưu quyền');
  }
});
async function signin(fn) {
  S.err = '';
  try { await fn(); } catch (e) { S.err = /invalid-credential|wrong-password|user-not-found/.test(e?.code) ? 'Email hoặc mật khẩu không đúng.' : e?.message || 'Đăng nhập thất bại.'; render(); }
}
function setPref(k, v) { try { localStorage.setItem('adm2-' + k, v); } catch { /* private mode */ } if (k === 'theme') document.documentElement.dataset.theme = v; else document.documentElement.style.setProperty('--ac', v); }
try { for (const k of ['theme', 'accent']) { const v = localStorage.getItem('adm2-' + k); if (v) setPref(k, v); } } catch { /* ignore */ }

// sign out after 30 idle minutes; refresh every 30s when nothing is being edited
let idle;
const bump = () => { clearTimeout(idle); if (S.user && !DEMO) idle = setTimeout(() => store.signOut(), 30 * 60e3); };
['click', 'keydown', 'mousemove', 'scroll', 'touchstart'].forEach((n) => addEventListener(n, bump, { passive: true }));
setInterval(() => { if (S.admin && !DEMO && !S.dlg && !S.busy && !document.hidden && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) load(true); }, 30e3);


const boss={uid:'admin',super:true},staff={uid:'nv01',perms:{sell:true,lock:true}},staff2={uid:'nv02',perms:{sell:true,lock:false}};
const people={admin:'Admin chính',nv01:'Nhân viên Linh',nv02:'Nhân viên Nam'};
const reqId=()=>crypto.randomUUID();
const sum=(a,k)=>a.reduce((t,r)=>t+Number(r[k]||0),0);
const remaining=m=>'Còn '+Math.floor((m||0)/60)+' giờ '+((m||0)%60)+' phút';
function world(){
 let db=new Map(), pending=Promise.resolve();
 const all=(c,src=db)=>[...src].filter(([k])=>k.startsWith(c+'/')).map(([k,v])=>({id:k.slice(c.length+1),...structuredClone(v)}));
 return {all,get:(c,id)=>structuredClone(db.get(c+'/'+id)||null),config:(v)=>db.set('v3_config/main',v),
  run(params,actor,now=Date.now()){const work=pending.then(async()=>{let next=structuredClone(db);const tx={get:async(c,id)=>structuredClone(next.get(c+'/'+id)||null),rows:async(keys)=>all('v3_ledger',next).filter(r=>keys.includes(r.key)),set:(c,id,o)=>next.set(c+'/'+id,structuredClone(o))};const result=await apply(tx,actor,params,now);db=next;return result;});pending=work.catch(()=>{});return work}
 };
}

let actor=boss,priceHistory=[];
function connectedWorld(){
 let entries=new Map(); const load=v=>{entries=new Map(v.entries)};
 async function request(route,body){let res=await fetch('./api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});let out=await res.json();if(!res.ok)throw Error(out.error||'Không kết nối được app demo');load(out);return out}
 return {refresh:()=>request('state'),all:c=>[...entries].filter(([k])=>k.startsWith(c+'/')).map(([k,v])=>({id:k.slice(c.length+1),...structuredClone(v)})),get:(c,id)=>structuredClone(entries.get(c+'/'+id)||null),run:async(req,a)=>(await request('op',{request:req,actor:a.uid})).result,config:async v=>request('config',{config:v,actor:actor.uid})};
}
let db=connectedWorld();
const SAMPLE_PLANS=[{id:'hour',name:'Gói 1 giờ',hours:1,price:5000},{id:'day1',name:'Gói 1 ngày',hours:24,price:50000},{id:'day7',name:'Gói 7 ngày',hours:168,price:200000},{id:'day30',name:'Gói 30 ngày',hours:720,price:450000},{id:'day90',name:'Gói 90 ngày',hours:2160,price:1000000},{id:'life',name:'Vĩnh viễn',hours:0,price:1200000}];
const config=()=>({hourPrice:5000,lifetimePrice:1200000,plans:structuredClone(SAMPLE_PLANS),...db.get('v3_config','main')});
async function savePlans(plans){const hourly=plans.find(p=>p.hours===1),life=plans.find(p=>p.hours===0);await db.config({...config(),plans,hourPrice:hourly?.price||config().hourPrice,lifetimePrice:life?.price||config().lifetimePrice})}
const soldAs=p=>p.packageName||(p.type==='upgrade'?'Vĩnh viễn':p.type==='gift'?'Tặng giờ':p.type==='transfer'?'Chuyển máy':'Bán lẻ theo giờ');
const planDuration=p=>p.hours===0?'Vĩnh viễn':p.hours%24===0? (p.hours/24)+' ngày':p.hours+' giờ';
const soldTerm=p=>p.type==='refund'?p.hours+' giờ':p.packageId?planDuration({hours:p.packageHours??p.hours}):p.lifetime?'Vĩnh viễn':p.hours+' giờ';

const call=(op,id,params={},rid=reqId())=>db.run({op,id,requestId:rid,method:'cash',...params},actor);
const origDemo=demoStore();
store={...origDemo,list:async c=>{
  if(c==='licenses')return db.all('v3_keys').filter(k=>k.status!=='deleted').map(k=>({id:k.id,key:k.id,label:k.customer,status:k.status==='locked'?'revoked':k.status,isLifetime:k.lifetime,balanceMin:k.balanceMin,paid:k.paid,expiresAt:Date.now()+k.balanceMin*60000,maxDevices:1,boundDevices:[k.cpu],createdAt:db.all('v3_audit').find(r=>r.key===k.id&&r.op==='create')?.at||Date.now()}));
  if(c==='payments')return db.all('v3_ledger').filter(r=>actor.super||r.credit===actor.uid).map(r=>({...r,customer:r.customer||db.get('v3_keys',r.key)?.customer||'',by:r.credit,byEmail:people[r.credit],refunded:false,lifetime:r.type==='upgrade' && r.hours===0}));
  if(c==='plans')return config().plans;
  if(c==='priceHistory')return priceHistory;
  if(c==='trials')return [];
  if(c==='auditLog')return db.all('v3_audit').map(r=>({id:r.id,action:r.op+' · '+r.key+(r.reason?' · '+r.reason:''),by:people[r.by],at:r.at}));
  if(c==='admins')return [{id:'nv01',email:people.nv01,role:'admin',perms:rolePerms(staff)},{id:'nv02',email:people.nv02,role:'admin',perms:rolePerms(staff2)}];
  if(c==='accessRequests')return [];
  if(c==='customers')return (await origDemo.list(c)).filter(c=>db.all('v3_keys').some(k=>k.customer===c.name));
  return origDemo.list(c);
},get:async(c,id)=>c==='licenses'?(await store.list(c)).find(k=>k.id===id):origDemo.get(c,id),update:async(c,id,o)=>{if(c==='admins'&&o.perms){let a=[staff,staff2].find(a=>a.uid===id);if(a){a.perms.sell=!!o.perms.keys?.create;a.perms.lock=!!o.perms.keys?.lock;}return;}if(['licenses','payments','trials'].includes(c))throw Error('Thao tác chưa hỗ trợ trong V3');return origDemo.update(c,id,o)},set:async(c,id,o)=>{if(['licenses','payments','trials'].includes(c))throw Error('Thao tác chưa hỗ trợ trong V3');return origDemo.set(c,id,o)},del:async(c,id)=>{if(['licenses','payments','trials'].includes(c))throw Error('Thao tác chưa hỗ trợ trong V3');return origDemo.del(c,id)},batch:()=>{throw Error('V3 chỉ sử dụng giao dịch lõi') }};
function rolePerms(a){return {keys:{view:1,create:a.perms.sell?1:0,lock:a.perms.lock?1:0,export:1},customers:{view:1,hours:a.perms.sell?1:0,edit:1,export:1},trials:{view:1},revenue:{view:1},pricing:{view:1},templates:{view:1}};}
function switchRole(a){actor=a;S.user={uid:a.uid,email:people[a.uid],emailVerified:true};S.sup=!!a.super;S.perms=a.super?{}:rolePerms(a);S.data.payments=[];S.dlg=null;S.ready=S.admin=true;S.page='keys';S.f={};S.q='';S.sel.clear();return load();}
async function seedV3(){savePlans(structuredClone(SAMPLE_PLANS));for(const [id,cpu,customer,packageId,hours,a] of [['AAP-24H-MAU','CPU-MAU0001','Studio Minh Anh','day1',24,staff],['AAP-720H-MAU','CPU-MAU0002','Ảnh cưới Ánh Dương','day30',720,staff2],['AAP-LOCK-MAU','CPU-MAU0003','Studio Mộc',null,2,boss]])await db.run({op:'create',id,cpu,customer,...(packageId?{packageId}:{hours}),method:'cash',requestId:reqId()},a);await db.run({op:'lock',id:'AAP-LOCK-MAU',reason:'Key mẫu',requestId:reqId()},boss);await switchRole(boss);}
const paymentMethod=h`<label>Thanh toán<select name="method"><option value="cash">Tiền mặt</option><option value="bank">Chuyển khoản</option></select></label>`;
function validateTime(v){
 const packageId=v.packageId;
 if(packageId){let p=config().plans.find(p=>p.id===packageId);if(!p)throw Error('Gói đã thay đổi. Vui lòng chọn lại.');return {life:p.hours===0,packageId};}
 const hours=digits(v.hours),amt=digits(v.amount),rate=config().plans.find(p=>p.hours===1)?.price;
 if(!rate)throw Error('Chưa có giá bán lẻ 1 giờ');
 if(!hours||amt!==hours*rate)throw Error('Số tiền phải là bội số của giá bán lẻ 1 giờ');return {hours};
}
timeFields=function(start=1){
 let plans=[...config().plans].sort((a,b)=>(a.hours||Infinity)-(b.hours||Infinity)), hourly=plans.find(p=>p.hours===1);
 return h`<div class="row">${plans.map(p=>h`<button type="button" class="btn chip ${p.hours===1?'on':''}" data-act="dur" data-id="${p.id}">${p.name}</button>`)}</div>
 <input type="hidden" name="life" value=""><input type="hidden" name="packageId" value="${hourly?'':plans[0]?.id||''}">
 <div><span class="mut" data-unit>Số giờ</span><div class="row" style="flex-wrap:nowrap"><button type="button" class="btn sq" data-act="step" data-id="-1">−</button><input name="hours" aria-label="Số giờ" inputmode="numeric" value="1" style="flex:1;text-align:center"><button type="button" class="btn sq" data-act="step" data-id="1">+</button></div></div>
 ${field('Số tiền (đ) — nhập tiền thì tự ra số giờ','amount',num(hourly?.price||0),'inputmode="numeric" style="font-size:20px;font-weight:700;color:var(--ac)"')}
 <p class="mut" data-sum aria-live="polite"></p>`;
};
sync=function(f,from){
 if(!f?.hours)return;
 let c=config(),hourly=c.plans.find(p=>p.hours===1),pkg=c.plans.find(p=>p.id===f.packageId.value),k=f.key&&S.data.licenses.find(x=>x.id===f.key.value),cap=Math.max(0,c.lifetimePrice-(k?.paid||0));
 if((from==='hours'||from==='amount')&&!pkg&&hourly){if(from==='amount'){let a=digits(f.amount.value);f.amount.value=num(a);f.hours.value=Math.floor(a/hourly.price)||''}else{f.hours.value=Math.min(MAXH,digits(f.hours.value))||'';f.amount.value=num(digits(f.hours.value)*hourly.price)}}
 const life=pkg?.hours===0;
 f.life.value=life?'1':'';
 const amount=pkg?Math.min(pkg.price,cap):digits(f.amount.value),hours=pkg?pkg.hours:digits(f.hours.value);
 f.hours.readOnly=!!pkg||!hourly;f.amount.readOnly=!!pkg||!hourly;
 f.querySelectorAll('[data-act="step"]').forEach(b=>b.disabled=!!pkg||!hourly);
 if(pkg){f.hours.value=life?'Vĩnh viễn':planDuration(pkg);f.amount.value=num(amount)}
 f.querySelector('[data-unit]').textContent=pkg?'Thời hạn gói':'Số giờ';f.hours.setAttribute('aria-label',pkg?'Thời hạn gói':'Số giờ');
 f.querySelectorAll('[data-act="dur"]').forEach(b=>b.classList.toggle('on',pkg?b.dataset.id===pkg.id:b.dataset.id===hourly?.id));
 f.querySelector('[data-sum]').textContent=(pkg?pkg.name:hours+' giờ · Bán lẻ theo giờ')+' · Thu '+money(Math.min(amount,cap))+(amount>=cap?' · Vĩnh viễn':'')+' · '+(!pkg&&(!hourly||!hours||amount!==hours*hourly.price)?'Số tiền không hợp lệ':'Người thu: '+S.user.email);
};
ACT.dur=id=>{let f=$('#modal form'),p=config().plans.find(p=>p.id===id);if(!f||!p)return;f.packageId.value=p.hours===1?'':p.id;if(p.hours===1){f.hours.value='1';f.amount.value=num(p.price)}sync(f)};
ACT.step=id=>{let f=$('#modal form');if(f.packageId.value)return;f.hours.value=Math.max(1,digits(f.hours.value)+Number(id));sync(f,'hours')};
createDialog=function(machine=''){let rid=reqId();open({title:'Tạo License Key mới',ok:'Tạo key',body:h`<b>1. Mã máy (bắt buộc)</b>${field('Mã CPU máy *','machine',machine,'required placeholder="VD: CPU-00000001"')}<b>2. Thông tin khách (không bắt buộc)</b>${field('Tên khách hàng','label','','maxlength="120"')}<div class="row">${field('Số điện thoại','phone','','maxlength="30"')}${field('Email','email','','type="email"')}</div><b>3. Dùng trong bao lâu?</b>${timeFields(24)}${paymentMethod}<b>4. Thông tin key</b>${field('Mã key tuỳ chỉnh','custom','','placeholder="Tự tạo nếu bỏ trống"')}<p class="mut">Mỗi key gắn một CPU cố định.</p>`,submit:v=>run(async()=>{let t=validateTime(v),id=norm(v.custom)||'AAP-'+crypto.randomUUID().slice(0,8).toUpperCase();await call('create',id,{cpu:norm(v.machine),customer:v.label,...(t.packageId?{packageId:t.packageId}:{hours:t.hours}),method:v.method},rid);if(v.phone||v.email)await origDemo.set('customers',custId(v.label||'noname'),{name:v.label||'noname',contact:[v.phone,v.email].filter(Boolean).join(' · ')});toast('Đã tạo '+id)},'Đã tạo key')})};
renewDialog=function(ks){let usable=ks.filter(k=>!k.isLifetime&&k.status!=='revoked');if(!usable.length)return toast('Key đã khóa hoặc Vĩnh viễn');let rid=reqId();open({title:'Cộng giờ cho khách',ok:'Cộng giờ',body:h`<label>KEY<select name="key">${usable.map(k=>h`<option value="${k.id}">${k.key} · ${remaining(k.balanceMin)}</option>`)}</select></label>${timeFields(24)}${paymentMethod}`,submit:v=>run(async()=>{let t=validateTime(v);await call(t.life?'upgrade':'sell',v.key,{...(t.packageId?{packageId:t.packageId}:{hours:t.hours}),method:v.method},rid)},'Đã cộng giờ / nâng Vĩnh viễn')})};
ACT.lock=id=>{let k=byId('licenses',id),off=k.status==='revoked',rid=reqId();confirmDlg(off?'Mở khoá KEY này?':'Khoá KEY này?',id,off?'Mở khoá':'Khoá KEY',v=>run(()=>call(off?'unlock':'lock',id,{reason:v.reason},rid),'Đã cập nhật KEY'),off?'ok':'warn',!off)};
ACT.bulk=()=>{let ids=[...S.sel];confirmDlg('Khoá hàng loạt?', 'Khoá '+ids.length+' KEY.', 'Khoá các KEY',v=>run(async()=>{for(let id of ids)await call('lock',id,{reason:v.reason});S.sel.clear()},'Đã khoá hàng loạt'),'warn',true)};
ACT.delkey=id=>confirmDlg('Xoá KEY?',id,'Xoá KEY',v=>run(()=>call('remove',id,{reason:v.reason}),'Đã xoá key'),'bad',true);
ACT.transfer=id=>open({title:'Chuyển máy hỏng',ok:'Chuyển máy',cls:'warn',body:h`<p class="mut">Key cũ bị khóa, key mới nhận giờ còn lại và lịch sử tiền.</p>${field('Mã CPU mới','cpu','','required')}${field('Lý do','reason','','required')}`,submit:v=>run(()=>call('transfer',id,{cpu:norm(v.cpu),newId:'AAP-'+crypto.randomUUID().slice(0,8).toUpperCase(),reason:v.reason}),'Đã chuyển máy')});
ACT.refund=id=>{let p=byId('payments',id),k=byId('licenses',p.key);if(!k)return toast('Key không tồn tại');open({title:'Hoàn tiền',ok:'Hoàn tiền',cls:'warn',body:h`<p>${k.key} · ${k.isLifetime?'Vĩnh viễn':remaining(k.balanceMin)}</p>${field(k.isLifetime?'Số tiền hoàn':'Số giờ hoàn','value',1,'type="number" min="1" required')}${paymentMethod}${field('Lý do','reason','','required')}`,submit:v=>run(()=>call('refund',k.id,{...(k.isLifetime?{money:Number(v.value)}:{hours:Number(v.value)}),reason:v.reason,method:v.method}),'Đã ghi hoàn tiền')})};
ACT.plan=id=>{if(!S.sup)return toast('Không có quyền');let p=config().plans.find(p=>p.id===id);open({title:p?'Sửa gói giá':'Thêm gói giá',ok:'Lưu',body:h`${field('Tên gói','name',p?.name||'','required maxlength="60"')}${field('Giá bán (đ)','price',p?.price||5000,'required type="number" min="1" step="1"')}<label>Đơn vị<select name="unit"><option value="hour" ${p?.hours===1?'selected':''}>Giờ</option><option value="day" ${p?.hours>1&&p.hours%24===0?'selected':''}>Ngày</option><option value="life" ${p?.hours===0?'selected':''}>Vĩnh viễn</option></select></label>${field('Số giờ / ngày (bỏ qua nếu Vĩnh viễn)','duration',p?.hours===0?1:p?.hours>1&&p.hours%24===0?p.hours/24:p?.hours||1,'type="number" min="1" step="1" required')}`,submit:v=>run(async()=>{let hours=v.unit==='life'?0:Number(v.duration)*(v.unit==='day'?24:1),price=Number(v.price),name=v.name.trim(),all=config().plans;if(!name||!Number.isSafeInteger(hours)||hours<0||hours>100000||!Number.isSafeInteger(price)||price<1)throw Error('Giá hoặc thời hạn không hợp lệ');if((hours===0||hours===1)&&all.some(x=>x.id!==id&&x.hours===hours))throw Error('Chỉ một gói 1 giờ hoặc Vĩnh viễn');if(p&&(p.hours===0||p.hours===1)&&p.hours!==hours)throw Error('Giữ loại gói cơ bản, có thể đổi tên và giá');let next={id:p?.id||reqId(),name,hours,price};await savePlans([...all.filter(x=>x.id!==id),next]);priceHistory.unshift({at:Date.now(),name,from:p?.price||0,to:price,by:S.user.email})},'Đã lưu gói giá')})};
ACT.price=()=>ACT.plan(config().plans.find(p=>p.hours===1)?.id||'');
ACT.delplan=id=>{if(!S.sup)return;let p=config().plans.find(x=>x.id===id);if(!p)return;confirmDlg('Xoá gói giá?',p.name+' — Lịch sử bán trước đây vẫn giữ nguyên.','Xoá gói',()=>run(async()=>{await savePlans(config().plans.filter(x=>x.id!==id));priceHistory.unshift({at:Date.now(),name:p.name+' (đã xóa)',from:p.price,to:0,by:S.user.email})},'Đã xoá gói'),'bad')};
ACT.unbind=ACT.delpay=ACT.addpay=ACT.ttime=ACT.treset=ACT.tblock=ACT.tdel=()=>toast('Không hỗ trợ trong V3');
ACT.pass=()=>toast('Tài khoản thử, không sử dụng mật khẩu thật');
ACT.out=()=>switchRole(boss);
ACT.role=id=>switchRole([boss,staff,staff2].find(a=>a.uid===id)||boss);
ACT.test=async()=>{let results=[];for(const [label,desc,fn] of testCases){let w=world(),r=(op,p={},a=staff)=>w.run({id:'KEY-TEST1',op,cpu:'CPU-TEST01',method:'cash',requestId:reqId(),...p},a);try{await fn(w,r);results.push([label,'Đạt',desc])}catch(ex){results.push([label,'Lỗi',ex.message])}}open({title:'Kiểm thử V3 · '+results.filter(r=>r[1]==='Đạt').length+'/'+testCases.length+' đạt',wide:true,body:table([th('Bài kiểm thử'),th('Kết quả'),th('Chi tiết')],results.map(r=>h`<tr><td>${r[0]}</td><td><span class="tag ${r[1]==='Đạt'?'active':'expired'}">${r[1]}</span></td><td>${r[2]}</td></tr>`))})};
const testCases=[
 ['Bán 24 giờ','Thu 120.000 ₫, cộng 1.440 phút',async(w,r,a)=>{let x=await r('create',{hours:24});check(x.amount===120000&&x.balanceMin===1440)}],
 ['720 giờ rồi nâng Vĩnh viễn','Thu thêm 400.000 ₫',async(w,r)=>{await r('create',{hours:720});check((await r('upgrade')).amount===400000)}],
 ['Giới hạn 4 triệu','Mua 900 giờ chỉ thu 4.000.000 ₫',async(w,r)=>{let x=await r('create',{hours:900});check(x.amount===4000000&&x.lifetime)}],
 ['Hoàn 10 giờ','Trừ 50.000 ₫, giữ dòng bán gốc',async(w,r)=>{await r('create',{hours:24});let x=await r('refund',{hours:10,reason:'Test'},boss);let a=w.all('v3_ledger');check(x.balanceMin===840&&x.amount===-50000&&a[0].amount===120000&&a[1].credit===staff.uid)}],
 ['Giờ tặng không hoàn','Từ chối hoàn vượt giờ đã mua',async(w,r)=>{await r('create',{hours:1});await r('gift',{hours:5},boss);await reject(()=>r('refund',{hours:2,reason:'Test'},boss))}],
 ['Bấm hai lần','Một dòng sổ cho cùng requestId',async(w,r)=>{await r('create',{hours:1});let p={hours:2,requestId:reqId()};await Promise.all([r('sell',p),r('sell',p)]);check(w.all('v3_ledger').length===2)}],
 ['Phân quyền nhân viên','Từ chối hoàn, tặng, xóa',async(w,r)=>{await r('create',{hours:1});for(let op of ['refund','gift','remove'])await reject(()=>r(op,{hours:1,reason:'Test'}))}],
 ['Hai key 24 giờ','Tổng thu 240.000 ₫',async(w,r)=>{await r('create',{hours:24});await r('create',{id:'KEY-TEST2',hours:24});check(sum(w.all('v3_ledger'),'amount')===240000)}],
 ['Key khóa không gia hạn','Lõi máy chủ từ chối',async(w,r)=>{await r('create',{hours:1});await r('lock',{reason:'Test'},boss);await reject(()=>r('sell',{hours:1}))}],
 ['Tiền lẻ','7.000 ₫ bị từ chối',async(w,r)=>{await reject(()=>r('create',{money:7000}))}],
 ['Chuyển máy','Giữ số đã trả, khóa key cũ',async(w,r)=>{await r('create',{hours:720});await r('transfer',{cpu:'CPU-TEST02',newId:'KEY-TEST2',reason:'Hỏng'},boss);check((await r('upgrade',{id:'KEY-TEST2'})).amount===400000);await reject(()=>r('unlock',{},boss))}]
];
testCases.push(
 ['Bán gói 1 ngày','24 giờ, thu 50.000 ₫ theo gói',async(w,r)=>{w.config({plans:SAMPLE_PLANS,hourPrice:5000,lifetimePrice:1200000});let x=await r('create',{packageId:'day1'});check(x.amount===50000&&x.balanceMin===1440&&w.all('v3_ledger')[0].packageName==='Gói 1 ngày')}],
 ['Bán lẻ 24 giờ','24 giờ, thu 120.000 ₫ theo giờ',async(w,r)=>{w.config({plans:SAMPLE_PLANS,hourPrice:5000,lifetimePrice:1200000});let x=await r('create',{hours:24});check(x.amount===120000&&w.all('v3_ledger')[0].packageId===null)}],
 ['Giá gói và lịch sử','Đổi giá, giao dịch cũ giữ nguyên',async(w,r)=>{w.config({plans:SAMPLE_PLANS,hourPrice:5000,lifetimePrice:1200000});await r('create',{packageId:'day1'});w.config({plans:SAMPLE_PLANS.map(p=>p.id==='day1'?{...p,price:60000,name:'Gói ngày mới'}:p),hourPrice:5000,lifetimePrice:1200000});await r('sell',{packageId:'day1'});let [a,b]=w.all('v3_ledger');check(a.amount===50000&&a.packageName==='Gói 1 ngày'&&b.amount===60000&&b.packageName==='Gói ngày mới')}],
 ['Hoàn gói theo giá đã bán','Hoàn hết 24 giờ đúng 50.000 ₫',async(w,r)=>{w.config({plans:SAMPLE_PLANS,hourPrice:5000,lifetimePrice:1200000});await r('create',{packageId:'day1'});await r('refund',{hours:1,reason:'Test'},boss);await r('refund',{hours:23,reason:'Test'},boss);check(sum(w.all('v3_ledger'),'amount')===0)}],
 ['Bán Vĩnh viễn theo bảng giá','Thu 1.200.000 ₫',async(w,r)=>{w.config({plans:SAMPLE_PLANS,hourPrice:5000,lifetimePrice:1200000});let x=await r('create',{packageId:'life'});check(x.lifetime&&x.amount===1200000)}]
);
function check(x){if(!x)throw Error('Kết quả không đúng kỳ vọng')}
async function reject(fn){let failed=false;try{await fn()}catch{failed=true}check(failed)}

// Keep V2 sales table visual layout; add required refund and net columns.
VIEW.sales=function(){
 const all=S.data.payments,rows=all.filter(p=>!S.f.month||ym(p.at)===S.f.month);
 const by={};for(const a of (S.sup?[boss,staff,staff2]:[actor]))by[a.uid]={name:people[a.uid],n:0,h:0,g:0,r:0};
 for(const p of rows){let r=by[p.by]||={name:p.byEmail,n:0,h:0,g:0,r:0};if(p.amount>0){r.n++;r.g+=p.amount;r.h+=p.hours||0}if(p.amount<0)r.r+=p.amount;}
 let list=Object.entries(by).sort((a,b)=>b[1].g+b[1].r-a[1].g-a[1].r),total=list.reduce((t,[,r])=>t+Math.max(0,r.g+r.r),0);
 return h`<div class="row">${sel('month','Tháng',[['','Tất cả'],...[...new Set(all.map(p=>ym(p.at)))].sort().reverse().map(m=>[m,m])])}</div>${table([th('Hạng'),th('Nhân viên'),th('Số khoản'),th('Số giờ đã bán'),th('Doanh số'),th('Hoàn tiền'),th('Thực thu'),th('Tỷ trọng'),th('Thao tác')],list.map(([id,r],i)=>h`<tr><td>${i+1}</td><td><b>${r.name}</b></td><td>${r.n}</td><td>${r.h}</td><td>${money(r.g)}</td><td style="color:var(--bad)">${money(r.r)}</td><td><b>${money(r.g+r.r)}</b></td><td>${r.g+r.r>0&&total?Math.round((r.g+r.r)/total*100)+'%':'—'}</td><td>${btn('salesdetail',id,'Chi tiết','pri')}</td></tr>`))}`;
};
ACT.salesdetail=id=>{if(!S.sup&&id!==S.user.uid)return toast('Không có quyền');let rows=S.data.payments.filter(p=>p.by===id&&(!S.f.month||ym(p.at)===S.f.month)).sort((a,b)=>b.at-a.at),gross=sum(rows.filter(p=>p.amount>0),'amount'),refund=sum(rows.filter(p=>p.amount<0),'amount'),groups={};for(const p of rows.filter(p=>p.amount>0)){const n=soldAs(p);let g=groups[n]||={n:0,total:0};g.n++;g.total+=p.amount}open({title:'Lịch sử bán hàng · '+(people[id]||id),wide:true,body:h`<div class="stats">${stat('Doanh số',money(gross))}${stat('Hoàn tiền',money(refund),'var(--bad)')}${stat('Thực thu',money(gross+refund),'var(--ok)')}</div><h2>Gói đã bán</h2>${table([th('Gói'),th('Số lượt'),th('Doanh số')],Object.entries(groups).map(([name,g])=>h`<tr><td>${name}</td><td>${g.n}</td><td>${money(g.total)}</td></tr>`))}<h2>Chi tiết giao dịch</h2>${table([th('Ngày'),th('Khách hàng'),th('KEY'),th('Gói / bán lẻ'),th('Thời hạn'),th('Loại'),th('Số tiền')],rows.map(p=>h`<tr><td>${dt(p.at)}</td><td>${p.customer||'—'}</td><td>${p.key}</td><td>${soldAs(p)}</td><td>${soldTerm(p)}</td><td>${kind(p)}</td><td style="color:${p.amount<0?'var(--bad)':'var(--tx)'}">${money(p.amount)}</td></tr>`))}`})};
VIEW.trials=function(){return h`<div class="stats">${stat('Tổng máy',0)}${stat('Đang dùng thử',0,'var(--ok)')}${stat('Đã hết giờ',0,'var(--wn)')}${stat('Đã khoá',0,'var(--bad)')}</div><div class="row">${search('Tìm theo mã máy hoặc cấu hình')}</div><div class="card tag expiring">Chưa tích hợp dùng thử và EXE trong V3.</div>${table([th('Máy'),th('Hạn'),th('Trạng thái'),th('Thao tác')],[])}`};
ACT.refresh=()=>db.refresh().then(()=>load()).catch(e=>toast(e.message));await db.refresh();await switchRole(boss);setInterval(async()=>{if(!S.busy&&!S.dlg){try{await db.refresh();await load(true)}catch{}}},5000);
