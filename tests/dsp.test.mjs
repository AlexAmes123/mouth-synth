import { createHannWindow, computeMagnitudeSpectrum } from '../src/fft.js';
import { estimatePitchYin, analyzeBuffer, trimSilence } from '../src/analyze.js';
import { encodeWav, parseWavHeader } from '../src/wav.js';
import { SAMPLE_TAKES, getSampleTakeById } from '../src/samples.js';
import { createAudioTake } from '../src/types.js';

const log = typeof print === 'function' ? print : console.log;

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`FAIL: ${msg}`);
  }
}

function makeSine(freq, durationSec, sampleRate = 44100, amp = 0.8) {
  const n = Math.round(durationSec * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

function mean(arr) {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return arr.length ? sum / arr.length : 0;
}

function testFftPeakBin() {
  const sr = 44100;
  const size = 2048;
  const freq = 440;
  const sine = makeSine(freq, size / sr, sr);
  const win = createHannWindow(size);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const mag = new Float32Array((size >> 1) + 1);
  computeMagnitudeSpectrum(sine, win, re, im, mag);

  let peakBin = 0;
  for (let k = 1; k < mag.length; k++) {
    if (mag[k] > mag[peakBin]) peakBin = k;
  }
  const expectedBin = Math.round((freq * size) / sr);
  assert(Math.abs(peakBin - expectedBin) <= 1, `FFT peak bin ${peakBin} expected ~${expectedBin}`);
  log(`PASS fft peak bin (${peakBin} vs ${expectedBin})`);
}

function testYinPitch() {
  const sr = 44100;
  const size = 2048;
  for (const freq of [220, 440, 880]) {
    const sine = makeSine(freq, size / sr, sr);
    const { pitchHz, clarity } = estimatePitchYin(sine, sr);
    const err = Math.abs(pitchHz - freq) / freq;
    assert(err < 0.02, `YIN ${freq} Hz got ${pitchHz.toFixed(2)} Hz (err ${(err * 100).toFixed(2)}%)`);
    assert(clarity > 0.9, `YIN ${freq} Hz clarity ${clarity.toFixed(3)} too low`);
  }

  const dur = 0.5;
  const n = Math.round(dur * sr);
  const chirp = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f = 200 + (400 * i) / n;
    phase += (2 * Math.PI * f) / sr;
    chirp[i] = 0.8 * Math.sin(phase);
  }
  const analysis = analyzeBuffer(createAudioTake({ samples: chirp, sampleRate: sr, sourceLabel: 'chirp' }));
  let voiced = [];
  for (let i = 0; i < analysis.frameCount; i++) {
    if (analysis.voiced[i] === 1) voiced.push(analysis.pitchHz[i]);
  }
  assert(voiced.length > 10, `expected >10 voiced chirp frames, got ${voiced.length}`);
  assert(voiced[voiced.length - 1] > voiced[0] * 2, `chirp did not rise: ${voiced[0]} -> ${voiced[voiced.length - 1]}`);
  let drops = 0;
  for (let i = 1; i < voiced.length; i++) {
    if (voiced[i] + 5 < voiced[i - 1]) drops++;
  }
  assert(drops === 0, `chirp pitch dropped ${drops} times`);
  log(`PASS yin pitch accuracy & chirp monotonicity (${voiced[0].toFixed(1)} -> ${voiced[voiced.length - 1].toFixed(1)} Hz)`);
}

function testAmplitudeEnvelopeTiming() {
  const sr = 44100;
  const n = Math.round(0.8 * sr);
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if ((t >= 0.05 && t < 0.25) || (t >= 0.5 && t < 0.7)) {
      sig[i] = 0.8 * Math.sin(2 * Math.PI * 300 * t);
    }
  }
  const trimmed = trimSilence(sig, sr);
  assert(trimmed.length < sig.length, 'trimSilence did not trim');

  const analysis = analyzeBuffer(createAudioTake({ samples: sig, sampleRate: sr, sourceLabel: 'bursts' }));
  const idx = (sec) => Math.floor((sec * sr) / analysis.hopSize);
  assert(analysis.amplitude[idx(0.15)] > 0.7, 'first burst amplitude low');
  assert(analysis.amplitude[idx(0.37)] === 0, `silence gap amplitude nonzero: ${analysis.amplitude[idx(0.37)]}`);
  assert(analysis.amplitude[idx(0.6)] > 0.7, 'second burst amplitude low');
  log('PASS amplitude envelope timing & silence gate');
}

function testCentroidOrdering() {
  const sr = 44100;
  const low = analyzeBuffer(createAudioTake({ samples: makeSine(300, 0.2, sr), sampleRate: sr, sourceLabel: 'low' }));
  const high = analyzeBuffer(createAudioTake({ samples: makeSine(2400, 0.2, sr), sampleRate: sr, sourceLabel: 'high' }));
  const cLow = mean(low.centroidHz);
  const cHigh = mean(high.centroidHz);
  assert(cHigh - cLow > 1500, `centroid diff too small: ${cLow.toFixed(1)} vs ${cHigh.toFixed(1)}`);
  log(`PASS spectral centroid ordering (${cLow.toFixed(1)} Hz vs ${cHigh.toFixed(1)} Hz)`);
}

function testNoiseRatioSeparation() {
  const sr = 44100;
  const sine = analyzeBuffer(createAudioTake({ samples: makeSine(440, 0.3, sr), sampleRate: sr, sourceLabel: 'sine' }));
  const sineNoise = mean(sine.noiseRatio);

  let seed = 42;
  const white = new Float32Array(Math.round(0.3 * sr));
  for (let i = 0; i < white.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    white[i] = (seed / 4294967296) * 2 - 1;
  }
  const noiseAnalysis = analyzeBuffer(createAudioTake({ samples: white, sampleRate: sr, sourceLabel: 'noise' }));
  const whiteNoise = mean(noiseAnalysis.noiseRatio);

  assert(sineNoise < 0.12, `sine noiseRatio too high: ${sineNoise.toFixed(3)}`);
  assert(whiteNoise > 0.7, `white noiseRatio too low: ${whiteNoise.toFixed(3)}`);
  log(`PASS noise ratio separation (sine ${sineNoise.toFixed(3)}, white ${whiteNoise.toFixed(3)})`);
}

function testWavRoundtrip() {
  const sr = 44100;
  const left = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25, -0.75]);
  const right = new Float32Array([0.1, -0.2, 0.3, -0.4, 0.8, -0.9, 0]);
  const wav = encodeWav({ channels: [left, right], sampleRate: sr });
  const header = parseWavHeader(wav);

  assert(header.riff === 'RIFF', 'bad RIFF');
  assert(header.wave === 'WAVE', 'bad WAVE');
  assert(header.audioFormat === 1, 'bad audioFormat');
  assert(header.numChannels === 2, 'bad numChannels');
  assert(header.sampleRate === sr, 'bad sampleRate');
  assert(header.bitsPerSample === 16, 'bad bitsPerSample');
  assert(header.sampleCount === left.length, 'bad sampleCount');

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  for (let i = 0; i < left.length; i++) {
    const lOut = view.getInt16(header.dataOffset + i * 4, true) / (left[i] < 0 ? 32768 : 32767);
    const rOut = view.getInt16(header.dataOffset + i * 4 + 2, true) / (right[i] < 0 ? 32768 : 32767);
    assert(Math.abs(lOut - left[i]) <= 1 / 32767 + 1e-6, `left mismatch at ${i}: ${lOut} vs ${left[i]}`);
    assert(Math.abs(rOut - right[i]) <= 1 / 32767 + 1e-6, `right mismatch at ${i}: ${rOut} vs ${right[i]}`);
  }
  log('PASS wav encode/parse roundtrip & stereo interleaving');
}

function testSampleTakes() {
  assert(SAMPLE_TAKES.length === 4, `expected 4 sample takes, got ${SAMPLE_TAKES.length}`);
  const analyses = {};
  for (const entry of SAMPLE_TAKES) {
    const byId = getSampleTakeById(entry.id);
    assert(byId.id === entry.id, 'getSampleTakeById mismatch');
    const take = entry.generate();
    assert(take.samples.length > 0, `${entry.id} empty`);
    let maxAbs = 0;
    for (let i = 0; i < take.samples.length; i++) {
      const s = take.samples[i];
      assert(Number.isFinite(s), `${entry.id} non-finite sample`);
      if (Math.abs(s) > maxAbs) maxAbs = Math.abs(s);
    }
    assert(maxAbs > 0.1, `${entry.id} too quiet: ${maxAbs}`);
    analyses[entry.id] = analyzeBuffer(take);
  }

  const shhhNoise = mean(analyses['shhh-khh'].noiseRatio);
  const woooNoise = mean(analyses['wooo-eeep'].noiseRatio);
  assert(shhhNoise > woooNoise, `expected shhh-khh noise (${shhhNoise.toFixed(3)}) > wooo-eeep (${woooNoise.toFixed(3)})`);
  log(`PASS built-in sample takes (shhh-khh noise ${shhhNoise.toFixed(3)} > wooo-eeep ${woooNoise.toFixed(3)})`);
}

testFftPeakBin();
testYinPitch();
testAmplitudeEnvelopeTiming();
testCentroidOrdering();
testNoiseRatioSeparation();
testWavRoundtrip();
testSampleTakes();
log('ALL DSP TESTS PASSED');
