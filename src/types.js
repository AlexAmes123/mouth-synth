export const DSP_CONFIG = Object.freeze({
  frameSize: 2048,
  hopSize: 256,
  minPitchHz: 65,
  maxPitchHz: 2400,
  yinThreshold: 0.15,
  centroidMinHz: 150,
  centroidMaxHz: 8000,
  defaultSampleRate: 44100,
  maxRecordingSeconds: 12,
});

export const PATCH_IDS = Object.freeze(['wood', 'metal', 'glass', 'retro', 'wind']);

export const DEFAULT_SYNTH_PARAMS = Object.freeze({
  pitchShiftSemitones: 0,
  tailSeconds: 0.25,
  gateThreshold: 0.04,
});

export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function createAudioTake({ samples, sampleRate, sourceLabel }) {
  if (!(samples instanceof Float32Array)) {
    throw new TypeError('AudioTake samples must be a Float32Array');
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('AudioTake sampleRate must be a positive finite number');
  }
  const label = typeof sourceLabel === 'string' && sourceLabel.trim() ? sourceLabel.trim() : 'Take';
  return Object.freeze({
    samples,
    sampleRate,
    sourceLabel: label,
    durationSec: samples.length / sampleRate,
  });
}
