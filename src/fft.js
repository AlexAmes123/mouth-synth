export function createHannWindow(size) {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError('Window size must be a positive integer');
  }
  const win = new Float32Array(size);
  if (size === 1) {
    win[0] = 1;
    return win;
  }
  const scale = (2 * Math.PI) / (size - 1);
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos(scale * i));
  }
  return win;
}

export function fftRadix2(re, im) {
  const n = re.length;
  if (n !== im.length) {
    throw new RangeError('Real and imaginary arrays must have equal length');
  }
  if (n <= 0 || (n & (n - 1)) !== 0) {
    throw new RangeError('FFT length must be a power of 2');
  }

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angle = (-2 * Math.PI) / size;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);

    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const even = start + k;
        const odd = even + half;
        const tRe = wRe * re[odd] - wIm * im[odd];
        const tIm = wRe * im[odd] + wIm * re[odd];
        re[odd] = re[even] - tRe;
        im[odd] = im[even] - tIm;
        re[even] += tRe;
        im[even] += tIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

export function computeMagnitudeSpectrum(frame, window, re, im, outMag) {
  const size = re.length;
  const frameLen = frame.length;
  for (let i = 0; i < size; i++) {
    re[i] = i < frameLen ? frame[i] * window[i] : 0;
    im[i] = 0;
  }

  fftRadix2(re, im);

  const bins = (size >> 1) + 1;
  for (let k = 0; k < bins; k++) {
    outMag[k] = Math.hypot(re[k], im[k]);
  }
}
