#!/usr/bin/env node
/**
 * Downloads the offline AI model that is NOT stored in git:
 *   public/mediapipe/face_landmarker.task  (MediaPipe Face Mesh, ~3.7 MB, Google's official file)
 *
 * Safe to run repeatedly. Usage:  npm run setup:models   (add --force to re-download)
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const url =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const file = join(root, 'public', 'mediapipe', 'face_landmarker.task');
const MIN_BYTES = 3_000_000;

try {
  if (!process.argv.includes('--force') && existsSync(file) && statSync(file).size > MIN_BYTES) {
    console.log('[setup:models] Face Mesh model OK.');
  } else {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < MIN_BYTES) throw new Error(`File too small (${bytes.length} bytes).`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    console.log(`[setup:models] Face Mesh model downloaded (${bytes.length} bytes).`);
  }
} catch (err) {
  console.error(`[setup:models] ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
}
