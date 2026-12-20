import { DSP_CONFIG, createAudioTake } from './types.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generatePuhTok(sampleRate = DSP_CONFIG.defaultSampleRate) {
  const duration = 1.1;
  const len = Math.round(duration * sampleRate);
  const out = new Float32Array(len);
  const rand = mulberry32(101);
  const hits = [
    { time: 0.12, f0: 160, drop: 0.55, decay: 0.045, noiseMix: 0.45 },
    { time: 0.42, f0: 290, drop: 0.5, decay: 0.038, noiseMix: 0.4 },
    { time: 0.78, f0: 420, drop: 0.45, decay: 0.032, noiseMix: 0.5 },
  ];

  for (const hit of hits) {
    const start = Math.round(hit.time * sampleRate);
    const span = Math.round(0.16 * sampleRate);
    let phase = 0;
    let prevNoise = 0;
    for (let j = 0; j < span && start + j < len; j++) {
      const t = j / sampleRate;
      const env = Math.min(1, t / 0.002) * Math.exp(-t / hit.decay);
      const freq = hit.f0 * (1 - hit.drop * (1 - Math.exp(-t / 0.025)));
      phase += (2 * Math.PI * freq) / sampleRate;
      const tone = Math.sin(phase) + 0.3 * Math.sin(phase * 2);
      const white = rand() * 2 - 1;
      const hp = white - 0.65 * prevNoise;
      prevNoise = white;
      const puffEnv = Math.exp(-t / 0.014);
      out[start + j] += env * 0.65 * tone + puffEnv * hit.noiseMix * hp;
    }
  }

  return createAudioTake({ samples: out, sampleRate, sourceLabel: 'puh-tok' });
}

function generateWoooEeep(sampleRate = DSP_CONFIG.defaultSampleRate) {
  const duration = 1.3;
  const len = Math.round(duration * sampleRate);
  const out = new Float32Array(len);
  const rand = mulberry32(202);
  let phase = 0;

  for (let i = 0; i < len; i++) {
    const u = i / len;
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.06);
    const release = Math.min(1, (duration - t) / 0.08);
    const env = attack * release * (0.75 + 0.25 * Math.sin(Math.PI * u));

    let freq;
    if (u < 0.55) {
      const p = u / 0.55;
      const s = p * p * (3 - 2 * p);
      freq = 220 + (860 - 220) * s;
    } else {
      const p = (u - 0.55) / 0.45;
      const s = p * p * (3 - 2 * p);
      freq = 860 + (320 - 860) * s;
    }

    phase += (2 * Math.PI * freq) / sampleRate;
    const bright = 0.2 + 0.6 * Math.sin(Math.PI * u);
    const tone =
      Math.sin(phase) +
      bright * 0.4 * Math.sin(phase * 2) +
      bright * 0.18 * Math.sin(phase * 3);
    const breath = (rand() * 2 - 1) * 0.04;
    out[i] = env * (0.55 * tone + breath);
  }

  return createAudioTake({ samples: out, sampleRate, sourceLabel: 'wooo-eeep' });
}

function generateShhhKhh(sampleRate = DSP_CONFIG.defaultSampleRate) {
  const duration = 1.2;
  const len = Math.round(duration * sampleRate);
  const out = new Float32Array(len);
  const rand = mulberry32(303);
  let lp = 0;
  let prev = 0;

  for (let i = 0; i < len; i++) {
    const u = i / len;
    const white = rand() * 2 - 1;
    lp += 0.25 * (white - lp);
    const hp = white - 0.88 * prev;
    prev = white;

    const swell = u < 0.65 ? Math.pow(u / 0.65, 1.4) * 0.65 : 0;
    const burst = u >= 0.65 && u < 0.92 ? Math.exp(-(u - 0.65) / 0.08) * 0.95 : 0;
    const env = Math.min(1, u / 0.04) * Math.min(1, (1 - u) / 0.04) * (swell + burst);
    const mix = u < 0.65 ? 0.6 * (white - lp) + 0.4 * white : 0.75 * hp + 0.25 * white;
    out[i] = env * 0.7 * mix;
  }

  return createAudioTake({ samples: out, sampleRate, sourceLabel: 'shhh-khh' });
}

function generateBzzzPew(sampleRate = DSP_CONFIG.defaultSampleRate) {
  const duration = 1.4;
  const len = Math.round(duration * sampleRate);
  const out = new Float32Array(len);
  const rand = mulberry32(404);
  let phase = 0;

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const white = rand() * 2 - 1;
    let sample = 0;

    if (t < 0.62) {
      const env = Math.min(1, t / 0.03) * Math.min(1, (0.62 - t) / 0.05);
      const freq = 140 + 8 * Math.sin(2 * Math.PI * 6 * t);
      phase += (2 * Math.PI * freq) / sampleRate;
      const buzz = Math.sin(phase) + 0.5 * Math.sin(phase * 2) + 0.35 * Math.sin(phase * 3) + 0.2 * Math.sin(phase * 4);
      sample = env * (0.35 * buzz + 0.06 * white);
    } else if (t >= 0.68 && t < 1.12) {
      const p = (t - 0.68) / 0.44;
      const env = Math.min(1, p / 0.03) * Math.exp(-p * 2.2);
      const freq = 1320 * Math.pow(180 / 1320, p);
      phase += (2 * Math.PI * freq) / sampleRate;
      sample = env * 0.65 * (Math.sin(phase) + 0.2 * Math.sin(phase * 2));
    } else if (t >= 1.16 && t < 1.32) {
      const p = (t - 1.16) / 0.16;
      const env = Math.exp(-p * 5);
      const freq = 260 * Math.exp(-p * 1.4);
      phase += (2 * Math.PI * freq) / sampleRate;
      sample = env * (0.45 * Math.sin(phase) + 0.45 * white * Math.exp(-p * 7));
    }

    out[i] = sample;
  }

  return createAudioTake({ samples: out, sampleRate, sourceLabel: 'bzzz-pew' });
}

export const SAMPLE_TAKES = Object.freeze([
  Object.freeze({
    id: 'puh-tok',
    label: 'Puh-Tok',
    description: 'Three crisp plosive clicks with short pitch bursts and silence gaps.',
    generate: generatePuhTok,
  }),
  Object.freeze({
    id: 'wooo-eeep',
    label: 'Wooo-Eeep',
    description: 'Smooth voiced harmonic sweep rising from 220 Hz to 860 Hz and back.',
    generate: generateWoooEeep,
  }),
  Object.freeze({
    id: 'shhh-khh',
    label: 'Shhh-Khh',
    description: 'Soft fricative hiss swelling into a sharp high-centroid aspirated burst.',
    generate: generateShhhKhh,
  }),
  Object.freeze({
    id: 'bzzz-pew',
    label: 'Bzzz-Pew',
    description: 'Voiced buzz into a downward arcade chirp and a breathy pop.',
    generate: generateBzzzPew,
  }),
]);

export function getSampleTakeById(id) {
  const found = SAMPLE_TAKES.find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`Unknown sample take id: ${id}`);
  }
  return found;
}
