#!/usr/bin/env node
/** CI check: start the packaged app, then confirm the UI renders and the Face Mesh model is served. */
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const exe = resolve('release/win-unpacked/Anti AI Photo.exe');
const app = spawn(exe, ['--remote-debugging-port=9222', '--remote-allow-origins=*'], { stdio: 'inherit' });

async function findPage() {
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    if (app.exitCode !== null) throw new Error(`App exited early with code ${app.exitCode}`);
    try {
      const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
      const page = pages.find((p) => p.type === 'page' && p.url.startsWith('http'));
      if (page) return page;
    } catch {
      // not ready yet
    }
  }
  throw new Error('App window did not appear within 60s');
}

function evaluate(wsUrl, expression) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => rej(new Error('Evaluate timed out')), 30000);
    ws.onerror = () => rej(new Error('DevTools connection failed'));
    ws.onopen = () =>
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    ws.onmessage = (event) => {
      clearTimeout(timer);
      ws.close();
      res(JSON.parse(event.data).result?.result?.value);
    };
  });
}

try {
  const page = await findPage();
  await sleep(5000);
  const result = await evaluate(
    page.webSocketDebuggerUrl,
    `(async () => {
      const model = await fetch('/mediapipe/face_landmarker.task');
      const yunet = await fetch('/models/face_detection_yunet_2023mar.onnx');
      const verify = await fetch('/models/face_verify_blazeface.onnx');
      const system = await window.antiAiDesktop.getSystemInfo();
      const person = await fetch('/mediapipe/selfie_multiclass_256x256.tflite');
      const lama = await fetch('models/lama_int4_int8_r4.onnx');
      return {
        yunetBytes: (await yunet.arrayBuffer()).byteLength,
        verifyBytes: (await verify.arrayBuffer()).byteLength,
        threads: system.threads,
        personBytes: (await person.arrayBuffer()).byteLength,
        lamaBytes: (await lama.arrayBuffer()).byteLength,
        ui: document.querySelector('#root')?.children.length > 0,
        modelOk: model.ok,
        modelBytes: (await model.arrayBuffer()).byteLength,
      };
    })()`
  );
  console.log('[smoke-test]', result);
  if (!result?.ui) throw new Error('The UI did not render');
  if (!result.modelOk || result.modelBytes < 3_000_000) throw new Error('Face Mesh model is missing');
  if (result.yunetBytes < 200_000) throw new Error('Face detection (YuNet) model is missing');
  if (result.verifyBytes < 400_000) throw new Error('Face verification model is missing');
  if (!(result.threads > 0)) throw new Error('System info is unavailable');
  if (result.personBytes < 14_000_000) throw new Error('Person segmentation model is missing');
  if (result.lamaBytes < 30_000_000) throw new Error('LaMa (Xoá bằng AI) model is missing');
  if (!readdirSync('dist/assets').some((f) => /^ort-wasm.*\.wasm$/.test(f))) {
    throw new Error('onnxruntime wasm (Xoá bằng AI) is missing from the build');
  }
  console.log('[smoke-test] PASSED');
} catch (err) {
  console.error('[smoke-test] FAILED:', err.message);
  process.exitCode = 1;
} finally {
  spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
}
