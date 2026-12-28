/** A canvas that works both on the page and inside a Web Worker (OffscreenCanvas). */
export function createCanvas(width = 1, height = 1): HTMLCanvasElement {
  if (typeof document === 'undefined') {
    // Same 2D API for everything the render engine uses
    return new OffscreenCanvas(width, height) as unknown as HTMLCanvasElement;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
