/** Anti-AI adversarial RGB micro-perturbation. Pure, so it can run inside a Web Worker. */
export interface AntiAiNoiseParams {
  intensity: number;
  extreme: boolean;
  /** Seeds the noise, so the same photo always gets the same pattern. */
  photoCode: string;
}

export function applyAntiAiNoise(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  { intensity, extreme, photoCode }: AntiAiNoiseParams
): void {
  const amp = Math.max(1, Math.min(24, intensity));
  const scaleR = amp * (extreme ? 1.65 : 1.45) * (1 / 255);
  const waveBias = amp * (extreme ? 0.34 : 0.25);
  const chromaBias = extreme ? amp * 0.22 : 0;
  let seed = 2166136261;
  for (let i = 0; i < photoCode.length; i++) {
    seed ^= photoCode.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  if (seed === 0) seed = 2463534242;

  let idx = 0;
  for (let y = 0; y < imgH; y++) {
    const yMod = y & 3;
    const yMod8 = y & 7;
    const yParity = (y & 1) === 0 ? chromaBias : -chromaBias;
    for (let x = 0; x < imgW; x++, idx += 4) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const n = ((seed & 255) - 127.5) * scaleR;
      const wave = ((x + yMod) & 3) === 0 ? waveBias : -waveBias;

      let r = data[idx] + n + wave;
      let g = data[idx + 1] - n * (extreme ? 0.78 : 0.6);
      let b = data[idx + 2] + n * 0.85 - wave;

      if (extreme) {
        const counterWave = ((x - yMod8) & 7) < 2 ? chromaBias : -chromaBias * 0.5;
        const edgeShift = ((x & 1) === 0 ? yParity : -yParity) * 0.65;
        r += counterWave + edgeShift;
        g -= counterWave * 0.55;
        b -= counterWave - edgeShift;
      }

      data[idx] = r < 0 ? 0 : r > 255 ? 255 : r;
      data[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      data[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }
}
