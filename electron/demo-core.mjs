'use strict';
// Toàn bộ quy tắc tiền và giờ. `tx` là giao dịch: get(col,id), rows(keys), set(col,id,data).
// Luôn đọc hết rồi mới ghi (yêu cầu của Firestore transaction).
const DEFAULTS = { hourPrice: 5000, lifetimePrice: 4000000 };
class Fail extends Error {}
const need = (ok, msg) => { if (!ok) throw new Fail(msg); };
const posInt = (n) => Number.isInteger(n) && n > 0;
// quyền: 'super' = chỉ Admin chính; còn lại là tên quyền của nhân viên
const PERM = { create: 'sell', sell: 'sell', upgrade: 'sell', lock: 'lock', unlock: 'lock', gift: 'super', refund: 'super', transfer: 'super', remove: 'super' };

async function apply(tx, actor, req, now) {
  const { op, id, requestId } = req;
  need(Object.hasOwn(PERM, op), 'Thao tác không hợp lệ');
  need(actor && !actor.disabled && (actor.super || actor.perms?.[PERM[op]] === true), 'Không có quyền');
  need(/^[\w-]{8,64}$/.test(requestId || ''), 'Thiếu requestId');
  need(/^[A-Z0-9_-]{6,40}$/.test(id || ''), 'Mã key không hợp lệ');
  const done = await tx.get('v3_ops', requestId);
  if (done) return done.result; // bấm hai lần chỉ ghi một
  const cfg = { ...DEFAULTS, ...(await tx.get('v3_config', 'main')) };
  const plans = Array.isArray(cfg.plans) ? cfg.plans : [];
  const pkg = req.packageId ? plans.find(p => p.id === req.packageId) : null;
  if (req.packageId) need(pkg && Number.isInteger(pkg.hours) && pkg.hours >= 0 && posInt(pkg.price), 'Gói giá không còn khả dụng');
  if (req.packageId) need(['create','sell','upgrade'].includes(op), 'Gói không hợp lệ');
  let key = await tx.get('v3_keys', id);
  const rows = [], extra = [];
  const reason = String(req.reason || '').trim();
  const row = (type, data) => rows.push({ key: id, type, hours: 0, amount: 0, unitPrice: cfg.hourPrice, method: null, by: actor.uid, credit: actor.uid, ref: null, reason, at: now, customer: key?.customer || '', ...data });
  const method = () => { need(['cash', 'bank'].includes(req.method), 'Chọn tiền mặt hoặc chuyển khoản'); return req.method; };

  if (op === 'create') {
    need(!key, 'Key đã tồn tại');
    need(/^[A-Z0-9_-]{8,64}$/.test(req.cpu || ''), 'Mã CPU bắt buộc');
    key = { cpu: req.cpu, customer: String(req.customer || '').trim() || 'noname', status: 'new', lifetime: false, balanceMin: 0, freeMin: 0, paid: 0, chain: [id] };
  }
  need(key && key.status !== 'deleted', 'Không tìm thấy key');
  if (['lock', 'refund', 'transfer'].includes(op)) need(reason, 'Bắt buộc nhập lý do');

  if (op === 'create' || op === 'sell' || op === 'gift') {
    need(key.status !== 'locked', 'Key đang khoá');
    need(!key.lifetime, 'Key đã Vĩnh viễn');
    if (!pkg && Array.isArray(cfg.plans) && op !== 'gift') need(plans.some(p=>p.hours===1), 'Chưa có giá bán lẻ 1 giờ');
    let hours = pkg ? pkg.hours : req.hours;
    if (hours === undefined && req.money !== undefined) {
      need(posInt(req.money) && req.money % cfg.hourPrice === 0, 'Số tiền phải là bội số của giá 1 giờ');
      hours = req.money / cfg.hourPrice;
    }
    need((posInt(hours) && hours <= 100000) || (pkg && pkg.hours === 0 && op === 'create'), 'Số giờ không hợp lệ');
    key.balanceMin += hours * 60;
    if (op === 'gift') { key.freeMin += hours * 60; row('gift', { hours }); }
    else {
      const listedPrice = pkg ? pkg.price : hours * cfg.hourPrice;
      const amount = Math.max(0, Math.min(listedPrice, cfg.lifetimePrice - key.paid));
      key.paid += amount;
      key.lifetime = key.paid >= cfg.lifetimePrice;
      row(key.lifetime ? 'upgrade' : 'sale', { hours, amount, unitPrice: hours ? amount / hours : 0, method: method(),
        packageId: pkg?.id || null, packageName: pkg?.name || 'Bán lẻ theo giờ', packageHours: pkg?.hours ?? hours, listedPrice });
    }
  } else if (op === 'upgrade') {
    need(key.status !== 'locked' && !key.lifetime, 'Không nâng cấp được key này');
    const amount = Math.max(0, cfg.lifetimePrice - key.paid);
    key.paid += amount; key.lifetime = true;
    row('upgrade', { amount, method: method(), packageId: pkg?.id || null, packageName: pkg?.name || 'Vĩnh viễn', packageHours: 0, listedPrice: cfg.lifetimePrice });
  } else if (op === 'refund') {
    const all = await tx.rows(key.chain);
    const sales = all.filter((r) => r.amount > 0).sort((a, b) => b.at - a.at);
    const back = (s, f) => all.filter((r) => r.ref === s.id).reduce((t, r) => t - r[f], 0);
    let want = key.lifetime ? req.money : req.hours;
    need(posInt(want), 'Nhập số cần hoàn');
    // trừ giờ miễn phí trước, nên giờ còn hoàn được = còn lại − giờ miễn phí còn lại
    if (key.lifetime) need(want <= key.paid, 'Vượt số đã trả');
    else need(want * 60 <= key.balanceMin - key.freeMin, 'Vượt số giờ mua còn lại');
    const pay = method();
    for (const s of sales) {
      if (!want) break;
      const left = key.lifetime ? s.amount - back(s, 'amount') : s.hours - back(s, 'hours');
      const n = Math.min(want, left);
      if (n <= 0) continue;
      const hours = key.lifetime ? 0 : n;
      const refundedHours = back(s, 'hours'), refundedAmount = back(s, 'amount');
      const amount = key.lifetime ? n : Math.min(s.amount - refundedAmount, Math.max(0, Math.round(s.amount * (refundedHours + n) / s.hours) - refundedAmount));
      row('refund', { hours: -hours, amount: -amount, unitPrice: s.unitPrice, credit: s.credit, ref: s.id, method: pay, packageId: s.packageId || null, packageName: s.packageName || 'Bán lẻ theo giờ', packageHours: s.packageHours ?? s.hours, listedPrice: s.listedPrice ?? s.amount });
      key.balanceMin -= hours * 60; key.paid -= amount; want -= n;
    }
    need(!want, 'Không đủ lần mua để hoàn');
    if (key.lifetime) key.status = 'locked';
  } else if (op === 'lock') {
    key.status = 'locked';
  } else if (op === 'unlock') {
    need(key.status === 'locked' && !key.movedTo, 'Không mở khoá được');
    need(!(key.lifetime && key.paid < cfg.lifetimePrice && (await tx.rows(key.chain)).some((r) => r.type === 'refund')), 'Key Vĩnh viễn đã hoàn tiền');
    key.status = 'active';
  } else if (op === 'transfer') {
    need(!key.movedTo && key.status !== 'locked', 'Key đã khoá hoặc đã chuyển');
    need(/^[A-Z0-9_-]{6,40}$/.test(req.newId || '') && !(await tx.get('v3_keys', req.newId)), 'Mã key mới không hợp lệ');
    need(/^[A-Z0-9_-]{8,64}$/.test(req.cpu || '') && req.cpu !== key.cpu, 'Mã CPU mới không hợp lệ');
    const hours = key.balanceMin / 60;
    // key mới kế thừa số đã trả và chuỗi lịch sử
    extra.push([req.newId, { ...key, cpu: req.cpu, status: 'new', chain: [...key.chain, req.newId] }]);
    row('transfer', { hours: -hours });
    row('transfer', { key: req.newId, hours });
    key = { ...key, status: 'locked', movedTo: req.newId, balanceMin: 0, freeMin: 0, paid: 0, lifetime: false };
  } else if (op === 'remove') {
    need(key.status === 'new' && (await tx.rows(key.chain)).length === 0, 'Chỉ xoá key chưa kích hoạt, chưa có khoản thu');
    key.status = 'deleted';
  }

  const result = { id, amount: rows.reduce((t, r) => t + r.amount, 0), lifetime: key.lifetime, balanceMin: key.balanceMin };
  tx.set('v3_keys', id, key);
  extra.forEach(([k, d]) => tx.set('v3_keys', k, d));
  rows.forEach((r, i) => tx.set('v3_ledger', `${requestId}-${i}`, r));
  tx.set('v3_audit', requestId, { by: actor.uid, op, key: id, reason, at: now });
  tx.set('v3_ops', requestId, { result });
  return result;
}
export { apply, Fail };
