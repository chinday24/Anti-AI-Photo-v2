import { applyAntiAiNoise, type AntiAiNoiseParams } from '../utils/antiAiNoise';

self.onmessage = (
  e: MessageEvent<{ buffer: ArrayBuffer; width: number; height: number; params: AntiAiNoiseParams }>
) => {
  const { buffer, width, height, params } = e.data;
  applyAntiAiNoise(new Uint8ClampedArray(buffer), width, height, params);
  (self as unknown as Worker).postMessage(buffer, [buffer]);
};
