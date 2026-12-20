import { DSP_CONFIG, DEFAULT_SYNTH_PARAMS, clamp } from './types.js';
import { createHannWindow, computeMagnitudeSpectrum } from './fft.js';

// Spectral flatness of white noise equals exp(-EulerGamma) ≈ 0.5615.
const WHITE_NOISE_SFM = 0.5615;
const UNVOICED_CMNDF_CUTOFF = 0.45;

export function trimSilence(samples, sampleRate, threshold = 0.008, padSec = 0.03) {
  const n = samples.length;
  let first = -1;
  for (let i = 0; i < n; i++) {
    if (Math.abs(samples[i]) >= threshold) {
      first = i;
      break;
    }
  }
  if (first === -1) {
    return samples;
  }

  let last = first;
  for (let i = n - 1; i > first; i--) {
    if (Math.abs(samples[i]) >= threshold) {
      last = i;
      break;
    }
  }

  const pad = Math.max(0, Math.round(padSec * sampleRate));
  const start = Math.max(0, first - pad);
  const end = Math.min(n, last + 1 + pad);
  return samples.slice(start, end);
}

export function estimatePitchYin(
  frame,
  sampleRate,
  minHz = DSP_CONFIG.minPitchHz,
  maxHz = DSP_CONFIG.maxPitchHz,
  threshold = DSP_CONFIG.yinThreshold
) {
  const halfLen = frame.length >> 1;
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(halfLen - 1, Math.ceil(sampleRate / minHz));
  if (minTau >= maxTau || halfLen < 4) {
    return { pitchHz: 0, clarity: 0 };
  }

  const diff = new Float32Array(maxTau + 1);
  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;

  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < halfLen; i++) {
      const delta = frame[i] - frame[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
    runningSum += sum;
    cmndf[tau] = runningSum > 0 ? (sum * tau) / runningSum : 1;
  }

  if (runningSum <= 1e-12) {
    return { pitchHz: 0, clarity: 0 };
  }

  let bestTau = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    let minVal = Infinity;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
  }

  const minCmndf = bestTau >= minTau ? cmndf[bestTau] : 1;
  const clarity = clamp(1 - minCmndf, 0, 1);
  if (bestTau < minTau || !Number.isFinite(minCmndf) || minCmndf >= UNVOICED_CMNDF_CUTOFF) {
    return { pitchHz: 0, clarity };
  }

  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < maxTau) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (Math.abs(denom) > 1e-12) {
      refinedTau = bestTau + clamp((s0 - s2) / denom, -1, 1);
    }
  }

  const pitchHz = refinedTau > 0 ? sampleRate / refinedTau : 0;
  if (!Number.isFinite(pitchHz) || pitchHz < minHz * 0.9 || pitchHz > maxHz * 1.1) {
    return { pitchHz: 0, clarity };
  }

  return { pitchHz, clarity };
}

function median3(a, b, c) {
  if (a > b) {
    if (b > c) return b;
    return a > c ? c : a;
  }
  if (a > c) return a;
  return b > c ? c : b;
}

export function analyzeBuffer(take, options = {}) {
  const { samples, sampleRate } = take;
  const frameSize = options.frameSize ?? DSP_CONFIG.frameSize;
  const hopSize = options.hopSize ?? DSP_CONFIG.hopSize;
  const gateThreshold = options.gateThreshold ?? DEFAULT_SYNTH_PARAMS.gateThreshold;

  const frameCount =
    samples.length <= frameSize
      ? 1
      : Math.max(1, Math.ceil((samples.length - frameSize) / hopSize) + 1);

  const window = createHannWindow(frameSize);
  const frame = new Float32Array(frameSize);
  const re = new Float32Array(frameSize);
  const im = new Float32Array(frameSize);
  const bins = (frameSize >> 1) + 1;
  const mag = new Float32Array(bins);

  const binHz = sampleRate / frameSize;
  const nyquist = sampleRate * 0.5;
  const flatMinBin = Math.max(1, Math.floor(DSP_CONFIG.centroidMinHz / binHz));
  const flatMaxBin = Math.min(
    bins - 1,
    Math.ceil(Math.min(DSP_CONFIG.centroidMaxHz, nyquist) / binHz)
  );
  const logMin = Math.log(DSP_CONFIG.centroidMinHz);
  const logSpan = Math.log(DSP_CONFIG.centroidMaxHz) - logMin;

  const rawRms = new Float32Array(frameCount);
  const amplitude = new Float32Array(frameCount);
  const pitchHz = new Float32Array(frameCount);
  const voiced = new Float32Array(frameCount);
  const centroidHz = new Float32Array(frameCount);
  const centroidNorm = new Float32Array(frameCount);
  const noiseRatio = new Float32Array(frameCount);
  const onset = new Float32Array(frameCount);

  let peakRms = 0;

  for (let i = 0; i < frameCount; i++) {
    const start = i * hopSize;
    let sqSum = 0;
    for (let j = 0; j < frameSize; j++) {
      const idx = start + j;
      const s = idx < samples.length ? samples[idx] : 0;
      frame[j] = s;
      sqSum += s * s;
    }

    const rms = Math.sqrt(sqSum / frameSize);
    rawRms[i] = rms;
    if (rms > peakRms) peakRms = rms;

    computeMagnitudeSpectrum(frame, window, re, im, mag);

    let magSum = 0;
    let weightedSum = 0;
    for (let k = 1; k < bins; k++) {
      const m = mag[k];
      magSum += m;
      weightedSum += k * binHz * m;
    }
    centroidHz[i] = magSum > 1e-8 ? weightedSum / magSum : 0;

    let logPowerSum = 0;
    let linPowerSum = 0;
    let flatCount = 0;
    for (let k = flatMinBin; k <= flatMaxBin; k++) {
      const power = mag[k] * mag[k] + 1e-20;
      logPowerSum += Math.log(power);
      linPowerSum += power;
      flatCount++;
    }
    const linMean = flatCount > 0 ? linPowerSum / flatCount : 0;
    const sfm = linMean > 1e-18 ? Math.exp(logPowerSum / flatCount) / linMean : 0;

    const { pitchHz: f0, clarity } = estimatePitchYin(frame, sampleRate);
    pitchHz[i] = f0;
    voiced[i] = f0 > 0 ? 1 : 0;
    noiseRatio[i] = clamp(0.75 * clamp(sfm / WHITE_NOISE_SFM, 0, 1) + 0.25 * (1 - clarity), 0, 1);
  }

  for (let i = 0; i < frameCount; i++) {
    if (peakRms < 1e-6) {
      amplitude[i] = 0;
    } else {
      const norm = rawRms[i] / peakRms;
      if (norm < gateThreshold) {
        amplitude[i] = 0;
      } else {
        amplitude[i] = gateThreshold < 1 ? (norm - gateThreshold) / (1 - gateThreshold) : 1;
      }
    }

    if (amplitude[i] === 0) {
      pitchHz[i] = 0;
      voiced[i] = 0;
      centroidHz[i] = 0;
      centroidNorm[i] = 0;
      noiseRatio[i] = 0;
    } else {
      centroidNorm[i] =
        centroidHz[i] > 0 ? clamp((Math.log(centroidHz[i]) - logMin) / logSpan, 0, 1) : 0;
    }
  }

  const smoothedPitch = new Float32Array(pitchHz);
  for (let i = 1; i < frameCount - 1; i++) {
    if (voiced[i] === 1 && voiced[i - 1] === 1 && voiced[i + 1] === 1) {
      smoothedPitch[i] = median3(pitchHz[i - 1], pitchHz[i], pitchHz[i + 1]);
    }
  }

  onset[0] = amplitude[0];
  for (let i = 1; i < frameCount; i++) {
    onset[i] = clamp((amplitude[i] - amplitude[i - 1]) * 4, 0, 1);
  }

  return {
    sampleRate,
    frameSize,
    hopSize,
    frameCount,
    hopDurationSec: hopSize / sampleRate,
    durationSec: samples.length / sampleRate,
    pitchHz: smoothedPitch,
    voiced,
    amplitude,
    centroidHz,
    centroidNorm,
    noiseRatio,
    onset,
    peakRms,
  };
}
