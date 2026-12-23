import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EXPORT_NAMING,
  planExportPaths,
  resolveFolderName,
  type ExportNamingConfig,
} from './exportNaming';

const cfg = (patch: Partial<ExportNamingConfig>): ExportNamingConfig => ({
  ...DEFAULT_EXPORT_NAMING,
  enabled: true,
  ...patch,
});
const names = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `IMG_${i}.jpg`, relativeFolder: i % 2 ? 'B' : 'A' }));

test('prefix + main + number + suffix matches the requested example', () => {
  const plan = planExportPaths(
    names(3),
    cfg({ nameMode: 'custom', prefix: 'Anh', mainName: 'khach', suffix: 'Studio', numbering: true, startNumber: 1, digits: 3, singleFolder: true, folderName: 'Bộ ảnh Tết 2026' })
  );
  assert.deepEqual(
    plan.map((p) => `${p.folder}/${p.baseName}.jpg`),
    [
      'Bộ ảnh Tết 2026/Anh_khach_001_Studio.jpg',
      'Bộ ảnh Tết 2026/Anh_khach_002_Studio.jpg',
      'Bộ ảnh Tết 2026/Anh_khach_003_Studio.jpg',
    ]
  );
});

test('components are independent: empty parts are skipped, start/digits/separator honoured', () => {
  const plan = planExportPaths(names(2), cfg({ nameMode: 'custom', mainName: 'a', numbering: true, startNumber: 98, digits: 4, separator: '-' }));
  assert.deepEqual(plan.map((p) => p.baseName), ['a-0098', 'a-0099']);
  const orig = planExportPaths(names(1), cfg({ nameMode: 'original', suffix: 'Studio' }));
  assert.equal(orig[0].baseName, 'IMG_0_Studio');
});

test('single folder flattens; off keeps sub folders under the typed folder name', () => {
  const flat = planExportPaths(names(2), cfg({ singleFolder: true, folderName: 'X' }));
  assert.deepEqual(flat.map((p) => p.folder), ['X', 'X']);
  const tree = planExportPaths(names(2), cfg({ singleFolder: false, folderName: 'X' }));
  assert.deepEqual(tree.map((p) => p.folder), ['X/A', 'X/B']);
});

test('colliding names get _2/_3 and are case-insensitive', () => {
  const items = [{ name: 'a.jpg' }, { name: 'A.jpg' }, { name: 'a.png' }];
  const plan = planExportPaths(items, cfg({ singleFolder: true, folderName: 'F' }));
  assert.deepEqual(plan.map((p) => p.baseName), ['a', 'A_2', 'a_3']);
});

test('disabled config keeps legacy structure and original base names', () => {
  const plan = planExportPaths(names(2), { ...DEFAULT_EXPORT_NAMING });
  assert.deepEqual(plan.map((p) => `${p.folder}|${p.baseName}`), ['A|IMG_0', 'B|IMG_1']);
});

test('folder name tokens and illegal characters', () => {
  assert.equal(resolveFolderName('Tết {ngay}/x:y', { date: new Date(2026, 0, 5) }), 'Tết 2026-01-05 x y');
  assert.equal(resolveFolderName('CON'), 'CON_');
});
