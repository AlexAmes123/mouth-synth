import { DEFAULT_SYNTH_PARAMS, clamp } from './types.js';

function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applyCurve(param, values, duration) {
  const safeDuration = Math.max(0.001, Number.isFinite(duration) ? duration : 0.001);
  const srcLen = values ? values.length : 0;
  const outLen = Math.max(2, srcLen);
  const safeValues = new Float32Array(outLen);

  if (srcLen === 0) {
    safeValues[0] = 0;
    safeValues[1] = 0;
  } else if (srcLen === 1) {
    const v = Number.isFinite(values[0]) ? values[0] : 0;
    safeValues[0] = v;
    safeValues[1] = v;
  } else {
    for (let i = 0; i < srcLen; i += 1) {
      safeValues[i] = Number.isFinite(values[i]) ? values[i] : 0;
    }
  }

  param.setValueCurveAtTime(safeValues, 0, safeDuration);
}

function mapCurve(values, fn) {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const v = fn(values[i], i);
    out[i] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

function createNoiseBuffers(ctx, length) {
  const bufLen = Math.max(2, length);

  const white = ctx.createBuffer(1, bufLen, ctx.sampleRate);
  const whiteData = white.getChannelData(0);
  const randWhite = mulberry32(0x1f2e3d4c);
  for (let i = 0; i < bufLen; i += 1) {
    whiteData[i] = randWhite() * 2 - 1;
  }

  const pink = ctx.createBuffer(1, bufLen, ctx.sampleRate);
  const pinkData = pink.getChannelData(0);
  const randPink = mulberry32(0x5a6b7c8d);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let maxPink = 0;
  for (let i = 0; i < bufLen; i += 1) {
    const w = randPink() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    pinkData[i] = sample;
    const abs = Math.abs(sample);
    if (abs > maxPink) maxPink = abs;
  }
  const pinkScale = maxPink > 0.0001 ? 0.95 / maxPink : 1;
  for (let i = 0; i < bufLen; i += 1) {
    pinkData[i] *= pinkScale;
  }

  const lfsr = ctx.createBuffer(1, bufLen, ctx.sampleRate);
  const lfsrData = lfsr.getChannelData(0);
  let reg = 0xace1;
  let held = 0;
  for (let i = 0; i < bufLen; i += 1) {
    if (i % 6 === 0) {
      const bit = ((reg >> 0) ^ (reg >> 2) ^ (reg >> 3) ^ (reg >> 5)) & 1;
      reg = (reg >> 1) | (bit << 15);
      const raw = ((reg & 0xff) / 127.5) - 1;
      held = Math.round(raw * 7) / 7;
    }
    lfsrData[i] = held;
  }

  return { whiteNoise: white, pinkNoise: pink, lfsrNoise: lfsr };
}

function createNoiseSource(ctx, buffer) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.start(0);
  return src;
}

function prepareAutomationData(curves, sampleRate, tailSeconds, pitchShiftSemitones) {
  const frameCount = Math.max(0, curves.frameCount | 0);
  const baseDuration = Math.max(curves.durationSec || 0, 0.05);
  const hopDuration = frameCount > 0 ? baseDuration / frameCount : 0.01;
  const tailFrames = Math.max(2, Math.ceil(tailSeconds / hopDuration));
  const totalFrames = Math.max(2, frameCount + tailFrames);
  const totalDuration = baseDuration + tailSeconds;
  const nyquist = sampleRate * 0.5;
  const maxFreq = Math.max(30, nyquist * 0.45);
  const shiftRatio = Math.pow(2, (Number.isFinite(pitchShiftSemitones) ? pitchShiftSemitones : 0) / 12);

  const pitchHz = new Float32Array(totalFrames);
  const amplitude = new Float32Array(totalFrames);
  const centroidNorm = new Float32Array(totalFrames);
  const noiseRatio = new Float32Array(totalFrames);
  const onset = new Float32Array(totalFrames);
  const voiced = new Float32Array(totalFrames);

  let lastPitch = 220;
  let lastAmp = 0;
  let lastCentroid = 0.5;
  let lastNoise = 0;
  let lastVoiced = 0;

  for (let i = 0; i < frameCount; i += 1) {
    const rawVoiced = curves.voiced && Number.isFinite(curves.voiced[i]) ? curves.voiced[i] : 0;
    const rawPitch = curves.pitchHz && Number.isFinite(curves.pitchHz[i]) ? curves.pitchHz[i] : 0;
    if (rawVoiced > 0.2 && rawPitch > 0) {
      lastPitch = rawPitch;
    }

    pitchHz[i] = clamp(lastPitch * shiftRatio, 30, maxFreq);
    amplitude[i] = clamp(curves.amplitude && Number.isFinite(curves.amplitude[i]) ? curves.amplitude[i] : 0, 0, 1);
    centroidNorm[i] = clamp(curves.centroidNorm && Number.isFinite(curves.centroidNorm[i]) ? curves.centroidNorm[i] : 0.5, 0, 1);
    noiseRatio[i] = clamp(curves.noiseRatio && Number.isFinite(curves.noiseRatio[i]) ? curves.noiseRatio[i] : 0, 0, 1);
    onset[i] = clamp(curves.onset && Number.isFinite(curves.onset[i]) ? curves.onset[i] : 0, 0, 1);
    voiced[i] = clamp(rawVoiced, 0, 1);

    lastAmp = amplitude[i];
    lastCentroid = centroidNorm[i];
    lastNoise = noiseRatio[i];
    lastVoiced = voiced[i];
  }

  for (let i = frameCount; i < totalFrames; i += 1) {
    const t = totalFrames - frameCount > 1 ? (i - frameCount) / (totalFrames - frameCount - 1) : 1;
    const decay = (1 - t) * (1 - t);
    pitchHz[i] = clamp(lastPitch * shiftRatio, 30, maxFreq);
    amplitude[i] = lastAmp * decay;
    centroidNorm[i] = lastCentroid;
    noiseRatio[i] = clamp(lastNoise * (1 - 0.35 * t), 0, 1);
    onset[i] = 0;
    voiced[i] = clamp(lastVoiced * (1 - t), 0, 1);
  }

  amplitude[totalFrames - 1] = 0;
  voiced[totalFrames - 1] = 0;

  const noiseLen = Math.min(Math.max(2, Math.ceil(totalDuration * sampleRate)), sampleRate * 2);
  return {
    pitchHz,
    amplitude,
    centroidNorm,
    noiseRatio,
    onset,
    voiced,
    duration: totalDuration,
    maxFreq,
    noiseLen,
  };
}

function buildWood(ctx, data) {
  const { pitchHz, amplitude, centroidNorm, noiseRatio, onset, duration, maxFreq, noise } = data;
  const output = ctx.createGain();
  const bodyGain = ctx.createGain();
  const ratios = [1.0, 2.756, 5.404];
  const baseWeights = [0.65, 0.28, 0.16];
  const woodyPitch = mapCurve(pitchHz, (p) => clamp(p, 120, Math.min(950, maxFreq)));

  ratios.forEach((ratio, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx === 0 ? 'triangle' : 'sine';
    const partialGain = ctx.createGain();
    applyCurve(osc.frequency, mapCurve(woodyPitch, (p) => clamp(p * ratio, 30, maxFreq)), duration);
    applyCurve(
      partialGain.gain,
      mapCurve(centroidNorm, (c) => {
        const brightness = idx === 0 ? 1 : 0.2 + c * (idx === 1 ? 0.9 : 1.1);
        return baseWeights[idx] * brightness;
      }),
      duration,
    );
    osc.connect(partialGain);
    partialGain.connect(bodyGain);
    osc.start(0);
  });

  const bodyEnv = ctx.createGain();
  applyCurve(bodyEnv.gain, mapCurve(amplitude, (a, i) => a * (1 - noiseRatio[i] * 0.45)), duration);
  bodyGain.connect(bodyEnv);
  bodyEnv.connect(output);

  const malletSrc = createNoiseSource(ctx, noise.whiteNoise);
  const malletFilter = ctx.createBiquadFilter();
  malletFilter.type = 'bandpass';
  malletFilter.Q.value = 2.6;
  applyCurve(malletFilter.frequency, mapCurve(woodyPitch, (p) => clamp(p * 2.2, 260, maxFreq)), duration);
  const malletGain = ctx.createGain();
  applyCurve(
    malletGain.gain,
    mapCurve(onset, (o, i) => o * (0.25 + amplitude[i] * 0.85) * 0.75),
    duration,
  );
  malletSrc.connect(malletFilter);
  malletFilter.connect(malletGain);
  malletGain.connect(output);

  const scrapeSrc = createNoiseSource(ctx, noise.pinkNoise);
  const scrapeFilter = ctx.createBiquadFilter();
  scrapeFilter.type = 'bandpass';
  scrapeFilter.Q.value = 3.5;
  applyCurve(scrapeFilter.frequency, mapCurve(centroidNorm, (c) => clamp(280 + c * 2400, 120, maxFreq)), duration);
  const scrapeGain = ctx.createGain();
  applyCurve(scrapeGain.gain, mapCurve(noiseRatio, (n, i) => n * amplitude[i] * 0.65), duration);
  scrapeSrc.connect(scrapeFilter);
  scrapeFilter.connect(scrapeGain);
  scrapeGain.connect(output);

  return output;
}

function buildMetal(ctx, data) {
  const { pitchHz, amplitude, centroidNorm, noiseRatio, duration, maxFreq, noise } = data;
  const output = ctx.createGain();
  const carrier = ctx.createOscillator();
  carrier.type = 'sine';
  const modulator = ctx.createOscillator();
  modulator.type = 'sine';
  const modGain = ctx.createGain();

  applyCurve(carrier.frequency, pitchHz, duration);
  applyCurve(modulator.frequency, mapCurve(pitchHz, (p) => clamp(p * 1.414, 30, maxFreq)), duration);
  applyCurve(
    modGain.gain,
    mapCurve(centroidNorm, (c, i) => pitchHz[i] * (0.35 + c * 3.8)),
    duration,
  );

  modulator.connect(modGain);
  modGain.connect(carrier.frequency);

  const carrierGain = ctx.createGain();
  carrierGain.gain.value = 0.55;
  carrier.connect(carrierGain);

  const partialsMix = ctx.createGain();
  carrierGain.connect(partialsMix);
  [2.76, 3.89].forEach((ratio, idx) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const g = ctx.createGain();
    applyCurve(osc.frequency, mapCurve(pitchHz, (p) => clamp(p * ratio, 30, maxFreq)), duration);
    applyCurve(g.gain, mapCurve(centroidNorm, (c) => (idx === 0 ? 0.24 : 0.16) * (0.25 + c * 1.1)), duration);
    osc.connect(g);
    g.connect(partialsMix);
    osc.start(0);
  });

  const tonalEnv = ctx.createGain();
  applyCurve(tonalEnv.gain, mapCurve(amplitude, (a, i) => a * (1 - noiseRatio[i] * 0.4)), duration);
  partialsMix.connect(tonalEnv);
  tonalEnv.connect(output);

  const brushSrc = createNoiseSource(ctx, noise.whiteNoise);
  const brushFilter = ctx.createBiquadFilter();
  brushFilter.type = 'bandpass';
  brushFilter.Q.value = 9;
  applyCurve(brushFilter.frequency, mapCurve(centroidNorm, (c) => clamp(1800 + c * 5500, 400, maxFreq)), duration);
  const brushGain = ctx.createGain();
  applyCurve(brushGain.gain, mapCurve(noiseRatio, (n, i) => n * amplitude[i] * 0.72), duration);
  brushSrc.connect(brushFilter);
  brushFilter.connect(brushGain);
  brushGain.connect(output);

  carrier.start(0);
  modulator.start(0);

  return output;
}

function buildGlass(ctx, data) {
  const { pitchHz, amplitude, centroidNorm, noiseRatio, duration, maxFreq, noise } = data;
  const output = ctx.createGain();
  const glassPitch = mapCurve(pitchHz, (p) => clamp(p * 2, 450, Math.min(3600, maxFreq)));
  const ratios = [1.0, 2.32, 4.25, 6.63];
  const weights = [0.5, 0.26, 0.16, 0.1];

  const mix = ctx.createGain();
  ratios.forEach((ratio, idx) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const g = ctx.createGain();
    applyCurve(osc.frequency, mapCurve(glassPitch, (p) => clamp(p * ratio, 30, maxFreq)), duration);
    applyCurve(
      g.gain,
      mapCurve(centroidNorm, (c) => weights[idx] * (idx === 0 ? 1 : 0.15 + c * 1.15)),
      duration,
    );
    osc.connect(g);
    g.connect(mix);
    osc.start(0);
  });

  const env = ctx.createGain();
  applyCurve(env.gain, mapCurve(amplitude, (a, i) => a * (1 - noiseRatio[i] * 0.35)), duration);
  mix.connect(env);
  env.connect(output);

  const sparkleSrc = createNoiseSource(ctx, noise.whiteNoise);
  const sparkleFilter = ctx.createBiquadFilter();
  sparkleFilter.type = 'highpass';
  sparkleFilter.Q.value = 1.8;
  applyCurve(sparkleFilter.frequency, mapCurve(centroidNorm, (c) => clamp(3200 + c * 2800, 3200, maxFreq)), duration);
  const sparkleGain = ctx.createGain();
  applyCurve(sparkleGain.gain, mapCurve(noiseRatio, (n, i) => n * amplitude[i] * 0.6), duration);
  sparkleSrc.connect(sparkleFilter);
  sparkleFilter.connect(sparkleGain);
  sparkleGain.connect(output);

  return output;
}

function buildRetro(ctx, data) {
  const { pitchHz, amplitude, centroidNorm, noiseRatio, duration, maxFreq, noise } = data;
  const output = ctx.createGain();

  const mainOsc = ctx.createOscillator();
  mainOsc.type = 'square';
  applyCurve(mainOsc.frequency, pitchHz, duration);

  const subOsc = ctx.createOscillator();
  subOsc.type = 'square';
  applyCurve(subOsc.frequency, mapCurve(pitchHz, (p) => clamp(p * 0.5, 30, maxFreq)), duration);

  const mainGain = ctx.createGain();
  mainGain.gain.value = 0.55;
  const subGain = ctx.createGain();
  subGain.gain.value = 0.24;

  const oscMix = ctx.createGain();
  mainOsc.connect(mainGain);
  subOsc.connect(subGain);
  mainGain.connect(oscMix);
  subGain.connect(oscMix);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 3.2;
  applyCurve(filter.frequency, mapCurve(centroidNorm, (c) => clamp(400 + c * 8600, 200, maxFreq)), duration);
  oscMix.connect(filter);

  const tonalGain = ctx.createGain();
  applyCurve(tonalGain.gain, mapCurve(noiseRatio, (n) => 1 - n * 0.72), duration);
  filter.connect(tonalGain);

  const crunchSrc = createNoiseSource(ctx, noise.lfsrNoise);
  const crunchGain = ctx.createGain();
  applyCurve(crunchGain.gain, mapCurve(noiseRatio, (n) => n * 0.78), duration);
  crunchSrc.connect(crunchGain);

  const preEnv = ctx.createGain();
  tonalGain.connect(preEnv);
  crunchGain.connect(preEnv);

  const env = ctx.createGain();
  applyCurve(env.gain, amplitude, duration);
  preEnv.connect(env);
  env.connect(output);

  mainOsc.start(0);
  subOsc.start(0);

  return output;
}

function buildWind(ctx, data) {
  const { pitchHz, amplitude, centroidNorm, noiseRatio, voiced, duration, maxFreq, noise } = data;
  const output = ctx.createGain();

  const pinkSrc = createNoiseSource(ctx, noise.pinkNoise);
  const whiteSrc = createNoiseSource(ctx, noise.whiteNoise);

  const gustMix = ctx.createGain();
  const gustPinkGain = ctx.createGain();
  gustPinkGain.gain.value = 0.72;
  const gustWhiteGain = ctx.createGain();
  gustWhiteGain.gain.value = 0.28;
  pinkSrc.connect(gustPinkGain);
  whiteSrc.connect(gustWhiteGain);
  gustPinkGain.connect(gustMix);
  gustWhiteGain.connect(gustMix);

  const gustFilter = ctx.createBiquadFilter();
  gustFilter.type = 'bandpass';
  gustFilter.Q.value = 1.4;
  applyCurve(gustFilter.frequency, mapCurve(centroidNorm, (c) => clamp(180 + c * 3820, 120, maxFreq)), duration);
  const gustGain = ctx.createGain();
  applyCurve(gustGain.gain, mapCurve(noiseRatio, (n) => 0.45 + n * 0.55), duration);
  gustMix.connect(gustFilter);
  gustFilter.connect(gustGain);

  const whistleFilter = ctx.createBiquadFilter();
  whistleFilter.type = 'bandpass';
  applyCurve(whistleFilter.frequency, mapCurve(pitchHz, (p) => clamp(p, 160, maxFreq)), duration);
  applyCurve(whistleFilter.Q, mapCurve(noiseRatio, (n) => 2 + (1 - n) * 14), duration);
  const whistleGain = ctx.createGain();
  applyCurve(whistleGain.gain, mapCurve(noiseRatio, (n) => 0.2 + (1 - n) * 0.55), duration);
  whiteSrc.connect(whistleFilter);
  whistleFilter.connect(whistleGain);

  const rumbleFilter = ctx.createBiquadFilter();
  rumbleFilter.type = 'lowpass';
  applyCurve(rumbleFilter.frequency, mapCurve(centroidNorm, (c) => clamp(140 + c * 180, 90, 420)), duration);
  const rumbleGain = ctx.createGain();
  rumbleGain.gain.value = 0.45;
  pinkSrc.connect(rumbleFilter);
  rumbleFilter.connect(rumbleGain);

  const howlOsc = ctx.createOscillator();
  howlOsc.type = 'sine';
  applyCurve(howlOsc.frequency, pitchHz, duration);
  const howlGain = ctx.createGain();
  applyCurve(howlGain.gain, mapCurve(noiseRatio, (n, i) => (1 - n) * voiced[i] * 0.22), duration);
  howlOsc.connect(howlGain);
  howlOsc.start(0);

  const preEnv = ctx.createGain();
  gustGain.connect(preEnv);
  whistleGain.connect(preEnv);
  rumbleGain.connect(preEnv);
  howlGain.connect(preEnv);

  const env = ctx.createGain();
  applyCurve(env.gain, amplitude, duration);
  preEnv.connect(env);
  env.connect(output);

  return output;
}

export const PATCH_REGISTRY = Object.freeze([
  Object.freeze({
    id: 'wood',
    label: 'Wood',
    accent: '#d98c4a',
    summary: 'Modal marimba & mallet resonance',
    buildGraph: buildWood,
  }),
  Object.freeze({
    id: 'metal',
    label: 'Metal',
    accent: '#7da7d9',
    summary: 'Inharmonic FM clang & shimmer',
    buildGraph: buildMetal,
  }),
  Object.freeze({
    id: 'glass',
    label: 'Glass',
    accent: '#7ee0d6',
    summary: 'Crystalline partials & sparkle',
    buildGraph: buildGlass,
  }),
  Object.freeze({
    id: 'retro',
    label: 'Retro Square',
    accent: '#f06595',
    summary: 'Filtered 8-bit square & crunch',
    buildGraph: buildRetro,
  }),
  Object.freeze({
    id: 'wind',
    label: 'Wind',
    accent: '#8fd19e',
    summary: 'Bandpass gusts & tonal whistle',
    buildGraph: buildWind,
  }),
]);

export function getPatchById(id) {
  const patch = PATCH_REGISTRY.find((entry) => entry.id === id);
  if (!patch) {
    throw new Error(`Unknown patch id: ${id}`);
  }
  return patch;
}

export async function renderPatch(curves, patchId, params = DEFAULT_SYNTH_PARAMS) {
  const patch = getPatchById(patchId);
  const merged = { ...DEFAULT_SYNTH_PARAMS, ...params };
  const tailSeconds = clamp(merged.tailSeconds ?? DEFAULT_SYNTH_PARAMS.tailSeconds, 0.02, 0.75);
  const totalDuration = Math.max(curves.durationSec, 0.05) + tailSeconds;
  const totalSamples = Math.max(2, Math.ceil(totalDuration * curves.sampleRate));

  const ctx = new OfflineAudioContext(1, totalSamples, curves.sampleRate);
  const autoData = prepareAutomationData(
    curves,
    curves.sampleRate,
    tailSeconds,
    merged.pitchShiftSemitones,
  );
  const noise = createNoiseBuffers(ctx, autoData.noiseLen);
  const patchOut = patch.buildGraph(ctx, { ...autoData, noise }, merged);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 12;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;

  patchOut.connect(limiter);
  limiter.connect(ctx.destination);

  const rendered = await ctx.startRendering();
  const samples = rendered.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    if (!Number.isFinite(s)) {
      samples[i] = 0;
      continue;
    }
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
  }

  if (peak > 0.005) {
    const gain = 0.89 / peak;
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] *= gain;
    }
  }

  return rendered;
}
