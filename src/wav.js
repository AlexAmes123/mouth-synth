import { clamp } from './types.js';

function normalizeInput(input, sampleRateOverride) {
  if (input instanceof Float32Array) {
    if (!Number.isFinite(sampleRateOverride) || sampleRateOverride <= 0) {
      throw new RangeError('sampleRateOverride must be a positive finite number');
    }
    return { channels: [input], sampleRate: sampleRateOverride };
  }
  if (input && typeof input.getChannelData === 'function' && Number.isInteger(input.numberOfChannels)) {
    const channels = [];
    for (let c = 0; c < input.numberOfChannels; c++) {
      channels.push(input.getChannelData(c));
    }
    return { channels, sampleRate: input.sampleRate };
  }
  if (input && Array.isArray(input.channels) && input.channels.length > 0) {
    if (!Number.isFinite(input.sampleRate) || input.sampleRate <= 0) {
      throw new RangeError('sampleRate must be a positive finite number');
    }
    return { channels: input.channels, sampleRate: input.sampleRate };
  }
  throw new TypeError('encodeWav expects an AudioBuffer, { channels, sampleRate }, or Float32Array');
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function readAscii(view, offset, len) {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

export function encodeWav(input, sampleRateOverride) {
  const { channels, sampleRate } = normalizeInput(input, sampleRateOverride);
  const numChannels = channels.length;
  const frameCount = channels[0].length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = Math.round(sampleRate) * blockAlign;
  const dataByteLength = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = clamp(channels[c][i] || 0, -1, 1);
      const pcm = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
      view.setInt16(offset, clamp(pcm, -32768, 32767), true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

export function parseWavHeader(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.byteLength < 44) {
    throw new RangeError('WAV data too short');
  }
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Invalid RIFF/WAVE header');
  }

  let offset = 12;
  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let dataOffset = 0;
  let dataByteLength = 0;

  while (offset + 8 <= u8.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(chunkDataStart, true);
      numChannels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      byteRate = view.getUint32(chunkDataStart + 8, true);
      blockAlign = view.getUint16(chunkDataStart + 12, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataByteLength = chunkSize;
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize & 1);
  }

  const sampleCount = blockAlign > 0 ? Math.floor(dataByteLength / blockAlign) : 0;

  return {
    riff,
    wave,
    audioFormat,
    numChannels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataOffset,
    dataByteLength,
    sampleCount,
  };
}
