#!/usr/bin/env node
/**
 * Downloads the offline AI models that are NOT stored in git (Google's official files):
 *   public/mediapipe/face_landmarker.task              (Face Mesh, ~3.7 MB)
 *   public/mediapipe/selfie_multiclass_256x256.tflite  (person / backdrop, ~16 MB)
 *   public/models/lama_int4_int8_r4.onnx                (LaMa AI erase, ~37 MB)
 *
 * Safe to run repeatedly. Usage:  npm run setup:models   (add --force to re-download)
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = [
  {
    name: 'face_landmarker.task',
    url: `${base}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
    minBytes: 3_000_000,
  },
  {
    name: 'selfie_multiclass_256x256.tflite',
    url: `${base}/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`,
    minBytes: 14_000_000,
  },
  {
    // LaMa inpainting (Apache-2.0), int4/int8 weights, used by "Xoá bằng AI" and spot repair
    name: 'lama_int4_int8_r4.onnx',
    dir: 'models',
    url: 'https://huggingface.co/othytenk/lama-int4-int8/resolve/main/lama_int4_int8_r4.onnx',
    minBytes: 30_000_000,
  },
];

for (const model of MODELS) {
  const file = join(root, 'public', model.dir ?? 'mediapipe', model.name);
  try {
    if (!process.argv.includes('--force') && existsSync(file) && statSync(file).size > model.minBytes) {
      console.log(`[setup:models] ${model.name} OK.`);
      continue;
    }
    const res = await fetch(model.url);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < model.minBytes) throw new Error(`File too small (${bytes.length} bytes).`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    console.log(`[setup:models] ${model.name} downloaded (${bytes.length} bytes).`);
  } catch (err) {
    console.error(`[setup:models] ${model.name}: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  }
}
