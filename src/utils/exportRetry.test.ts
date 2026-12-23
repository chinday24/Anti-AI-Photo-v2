import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyExportEvent,
  buildErrorReportCsv,
  canRetryItem,
  classifyExportError,
  countJob,
  createExportJob,
  isTransientKind,
  matchItemsToPhotos,
  parseExportJob,
  retryableItems,
  runBudget,
  serializeExportJob,
  sniffImageType,
  type ExportItem,
  type ExportItemEvent,
  type ExportJob,
} from './exportRetry';
import type { ProtectionConfig } from '../types/studio';

const photos = ['a', 'b', 'c'].map((n, i) => ({
  id: n,
  name: `${n}.jpg`,
  relativeFolder: 'Lop 1',
  originalSizeBytes: 100 + i,
}));

function makeJob(): ExportJob {
  return createExportJob(
    {
      target: 'local',
      mode: 'copy_to_folder',
      targetName: 'Out',
      options: { protection: {} as ProtectionConfig, skipWatermark: false, preserveOriginalName: true },
    },
    photos
  );
}

function run(item: ExportItem, ...events: Array<Record<string, unknown>>): ExportItem {
  return events.reduce<ExportItem>(
    (acc, e) => applyExportEvent(acc, { id: item.id, ...e } as ExportItemEvent),
    item
  );
}

const fail = { type: 'failed', kind: 'network', message: 'x' };
const attempt = { type: 'attempt' };

test('a photo gets at most 3 tries in total, 2 in the first run', () => {
  let item = makeJob().items[0];
  assert.equal(runBudget(item), 2);
  item = run(item, attempt, attempt, fail);
  assert.equal(item.attempts, 2);
  assert.equal(runBudget(item), 1);
  assert.ok(canRetryItem(item));
  item = run(item, attempt);
  assert.equal(item.status, 'retrying');
  item = run(item, fail);
  assert.equal(runBudget(item), 0);
  assert.equal(canRetryItem(item), false);
});

test('a successful photo is final and never queued again', () => {
  const job = makeJob();
  job.items[0] = run(job.items[0], attempt, { type: 'success' }, attempt, fail);
  job.items[1] = run(job.items[1], attempt, fail);
  assert.equal(job.items[0].status, 'success');
  assert.deepEqual(retryableItems(job).map((i) => i.id), ['b']);
  assert.deepEqual(retryableItems(job, ['a']), []);
  assert.deepEqual(countJob(job), { total: 3, success: 1, failed: 1, waiting: 1 });
});

test('stopping does not use up a try', () => {
  const first = run(makeJob().items[0], attempt, { type: 'released' });
  assert.equal(first.status, 'pending');
  assert.equal(first.attempts, 0);
  const again = run(makeJob().items[0], attempt, fail, attempt, { type: 'released' });
  assert.equal(again.status, 'failed');
  assert.equal(again.attempts, 1);
});

test('only temporary errors are retried automatically', () => {
  const kind = (e: unknown) => classifyExportError(e).kind;
  const drive = (status: number, reason?: string) => ({ name: 'DriveApiError', message: 'm', status, reason });
  assert.equal(kind(new TypeError('Failed to fetch')), 'network');
  assert.equal(kind(drive(503)), 'server');
  assert.equal(kind(drive(403, 'userRateLimitExceeded')), 'busy');
  assert.equal(kind(drive(403, 'storageQuotaExceeded')), 'quota');
  assert.equal(kind(drive(404)), 'target_missing');
  assert.equal(kind(new Error('EBUSY: resource busy')), 'locked');
  assert.equal(kind(new Error('ENOSPC: no space')), 'disk_full');
  assert.equal(kind(new Error('Định dạng không được hỗ trợ: .heic')), 'unsupported');
  for (const k of ['network', 'server', 'busy', 'locked'] as const) assert.ok(isTransientKind(k));
  for (const k of ['corrupt', 'unsupported', 'quota', 'auth', 'source_missing'] as const) assert.equal(isTransientKind(k), false);
});

test('error text never leaks URLs', () => {
  const { message } = classifyExportError(new Error('Lỗi http://localhost:1/__local-file?token=abc x'));
  assert.ok(!message.includes('token'));
});

test('file type comes from the bytes', () => {
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), 'png');
  assert.equal(sniffImageType(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])), 'other');
  assert.equal(sniffImageType(new Uint8Array()), 'other');
});

test('state survives a reload and re-added photos are found again', () => {
  const job = makeJob();
  job.items[0] = run(job.items[0], attempt, { type: 'success' });
  job.items[1] = run(job.items[1], attempt, fail);
  job.items[2] = run(job.items[2], attempt); // closed while running
  const back = parseExportJob(serializeExportJob(job), 'local')!;
  assert.deepEqual(countJob(back), { total: 3, success: 1, failed: 1, waiting: 1 });
  assert.equal(back.restored, true);
  assert.equal(back.running, false);
  assert.equal(back.items[0].error, 'x');

  const readded = photos.map((p) => ({ ...p, id: `new-${p.id}` }));
  const hit = matchItemsToPhotos(retryableItems(back), readded);
  assert.deepEqual(hit.matched.map((m) => m.photo.id), ['new-b']);
  const other = matchItemsToPhotos(retryableItems(back), [{ ...readded[1], originalSizeBytes: 9 }]);
  assert.equal(other.missing.length, 1);

  assert.equal(parseExportJob('{bad', 'local'), null);
  assert.equal(parseExportJob(serializeExportJob(job), 'drive'), null);
});

test('CSV report quotes cells and blocks formulas', () => {
  const job = makeJob();
  job.items[0] = { ...run(job.items[0], attempt, fail), name: '=1+1".jpg' };
  const csv = buildErrorReportCsv(job);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes(`"'=1+1"".jpg"`));
  assert.equal(csv.split('\r\n').length, 2);
});
