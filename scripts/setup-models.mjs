#!/usr/bin/env node
/**
 * Sets up the offline AI assets that are NOT stored in git:
 *   - public/models/bisenet_resnet18.onnx  (BiSeNet face parsing, ~53 MB, downloaded + SHA256 verified)
 *   - public/ort/ort-wasm-simd-threaded.*  (onnxruntime-web runtime, copied from node_modules)
 *
 * Safe to run repeatedly: files that already exist and verify are skipped.
 * Usage:  npm run setup:models           (add --force to re-download)
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, copyFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');

const MODEL = {
  url: 'https://github.com/yakhyo/face-parsing/releases/download/weights/resnet18.onnx',
  file: join(root, 'public', 'models', 'bisenet_resnet18.onnx'),
  size: 53205364,
  sha256: '0d9bd318e46987c3bdbfacae9e2c0f461cae1c6ac6ea6d43bbe541a91727e33f',
};

const ORT_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

function sha256(file) {
  return new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('end', () => res(h.digest('hex')))
      .on('error', rej);
  });
}

async function isModelValid() {
  if (!existsSync(MODEL.file) || statSync(MODEL.file).size !== MODEL.size) return false;
  return (await sha256(MODEL.file)) === MODEL.sha256;
}

async function setupModel() {
  if (!force && (await isModelValid())) {
    console.log('[setup:models] BiSeNet model OK, skipping download.');
    return;
  }
  mkdirSync(dirname(MODEL.file), { recursive: true });
  const tmp = `${MODEL.file}.download`;
  console.log(`[setup:models] Downloading BiSeNet model (${(MODEL.size / 1048576).toFixed(0)} MB)...`);
  const res = await fetch(MODEL.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    const got = await sha256(tmp);
    if (got !== MODEL.sha256) {
      throw new Error(`SHA256 mismatch (expected ${MODEL.sha256}, got ${got}). File discarded.`);
    }
    renameSync(tmp, MODEL.file);
    console.log('[setup:models] BiSeNet model downloaded and verified.');
  } finally {
    rmSync(tmp, { force: true });
  }
}

function setupOrtRuntime() {
  const srcDir = join(root, 'node_modules', 'onnxruntime-web', 'dist');
  const dstDir = join(root, 'public', 'ort');
  mkdirSync(dstDir, { recursive: true });
  for (const name of ORT_FILES) {
    const src = join(srcDir, name);
    const dst = join(dstDir, name);
    if (!existsSync(src)) {
      throw new Error(`Missing ${src}. Run "npm install" first.`);
    }
    if (force || !existsSync(dst) || statSync(dst).size !== statSync(src).size) {
      copyFileSync(src, dst);
      console.log(`[setup:models] Copied ${name}`);
    }
  }
}

try {
  setupOrtRuntime();
  await setupModel();
} catch (err) {
  console.error(`[setup:models] ${err instanceof Error ? err.message : err}`);
  console.error('[setup:models] Auto lip will fall back to the heuristic mask until the model is installed.');
  process.exitCode = 1;
}
