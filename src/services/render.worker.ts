/** Renders one export photo at a time off the page thread. */
import { loadAppFonts } from '../utils/fonts';
import { renderProtectedCanvas, type RenderOptions } from '../utils/watermarkEngine';
import type { StageTimings } from '../utils/concurrency';
import { setFaceModelBaseUrl } from './faceDetector';

export interface RenderRequest {
  id: number;
  baseUrl: string;
  src: string;
  options: RenderOptions;
  format: string;
  quality: number | undefined;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<RenderRequest>) => void) | null;
  postMessage: (data: unknown) => void;
};
const canvas = new OffscreenCanvas(1, 1);

scope.onmessage = async (event) => {
  const { id, baseUrl, src, options, format, quality } = event.data;
  try {
    setFaceModelBaseUrl(baseUrl);
    await loadAppFonts();
    const timings: StageTimings = {};
    const { width, height } = await renderProtectedCanvas(
      canvas as unknown as HTMLCanvasElement,
      src,
      { ...options, timings }
    );
    const started = performance.now();
    const blob = await canvas.convertToBlob({ type: format, quality });
    timings.encode = performance.now() - started;
    scope.postMessage({ id, ok: true, blob, width, height, timings });
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
