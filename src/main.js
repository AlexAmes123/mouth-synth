import { analyzeBuffer, trimSilence } from './analyze.js';
import { encodeWav } from './wav.js';
import { SAMPLE_TAKES, getSampleTakeById } from './samples.js';
import { PATCH_REGISTRY, getPatchById, renderPatch } from './patches.js';
import { startMicRecording, decodeAudioFile } from './recorder.js';
import { INITIAL_STATE, reduceState } from './state.js';
import { drawAnalysisCanvas } from './visualizer.js';

const VU_SEGMENTS = 16;
const KNOB_SWEEP_DEG = 270;
const KNOB_MIN_DEG = -135;

const PATCH_ICONS = {
  wood: '<svg class="patch-icon" viewBox="0 0 28 28" aria-hidden="true"><ellipse cx="14" cy="14" rx="10" ry="8"/><ellipse cx="14" cy="14" rx="6" ry="4.5"/><ellipse cx="14" cy="14" rx="2.2" ry="1.6"/></svg>',
  metal: '<svg class="patch-icon" viewBox="0 0 28 28" aria-hidden="true"><polygon points="14,3 23,8.5 23,19.5 14,25 5,19.5 5,8.5"/><line x1="14" y1="3" x2="14" y2="25"/><line x1="5" y1="8.5" x2="23" y2="19.5"/></svg>',
  glass: '<svg class="patch-icon" viewBox="0 0 28 28" aria-hidden="true"><polygon points="14,3 24,14 14,25 4,14"/><line x1="14" y1="3" x2="14" y2="25"/><line x1="4" y1="14" x2="24" y2="14"/></svg>',
  retro: '<svg class="patch-icon" viewBox="0 0 28 28" aria-hidden="true"><polyline points="3,19 3,9 9,9 9,19 15,19 15,9 21,9 21,19 25,19"/></svg>',
  wind: '<svg class="patch-icon" viewBox="0 0 28 28" aria-hidden="true"><path d="M3 10h14a3 3 0 1 0-3-3"/><path d="M3 15h19a3 3 0 1 1-3 3"/><path d="M5 20h9"/></svg>',
};

const el = {
  phaseBadge: document.getElementById('phase-badge'),
  errorBanner: document.getElementById('error-banner'),
  errorText: document.getElementById('error-text'),
  errorDismiss: document.getElementById('error-dismiss'),
  btnRecord: document.getElementById('btn-record'),
  btnRecordLabel: document.getElementById('btn-record-label'),
  vuLeds: document.getElementById('vu-leds'),
  levelFill: document.getElementById('level-fill'),
  recTimer: document.getElementById('rec-timer'),
  fileUpload: document.getElementById('file-upload'),
  samplesList: document.getElementById('samples-list'),
  canvasWrap: document.getElementById('canvas-wrap'),
  canvas: document.getElementById('analysis-canvas'),
  patchesGrid: document.getElementById('patches-grid'),
  activeSourceLabel: document.getElementById('active-source-label'),
  sliderPitch: document.getElementById('slider-pitch'),
  sliderTail: document.getElementById('slider-tail'),
  sliderGate: document.getElementById('slider-gate'),
  valPitch: document.getElementById('val-pitch'),
  valTail: document.getElementById('val-tail'),
  valGate: document.getElementById('val-gate'),
  btnPlaySynth: document.getElementById('btn-play-synth'),
  btnPlayOrig: document.getElementById('btn-play-orig'),
  btnStop: document.getElementById('btn-stop'),
  exportMeta: document.getElementById('export-meta'),
  btnDownload: document.getElementById('btn-download'),
  telDuration: document.getElementById('tel-duration'),
  telFrames: document.getElementById('tel-frames'),
  telHop: document.getElementById('tel-hop'),
  telRender: document.getElementById('tel-render'),
  telPitch: document.getElementById('tel-pitch'),
  telNoise: document.getElementById('tel-noise'),
};

let state = INITIAL_STATE;
let renderSeq = 0;
let sliderTimer = null;
let micSession = null;

let playCtx = null;
let playSource = null;
let playBuffer = null;
let playRafId = 0;
let playStartedAt = 0;
let playDurationSec = 0;
let currentPlayheadSec = -1;
let recordingLevel = 0;

const sampleButtons = new Map();
const patchButtons = new Map();
const vuSegments = [];
const knobControllers = [];

function formatPitchShift(st) {
  const n = Math.round(st);
  return `${n >= 0 ? '+' : ''}${n} st`;
}

function getActiveAccent() {
  try {
    return getPatchById(state.activePatchId).accent;
  } catch {
    return '#e08a42';
  }
}

function setVuLevel(norm) {
  const clamped = Math.max(0, Math.min(1, norm));
  if (el.levelFill) {
    el.levelFill.style.width = `${Math.round(clamped * 100)}%`;
  }
  const litCount = Math.round(clamped * VU_SEGMENTS);
  for (let i = 0; i < vuSegments.length; i += 1) {
    vuSegments[i].classList.toggle('is-lit', i < litCount);
  }
}

function sampleBufferRms(buffer, timeSec) {
  if (!buffer || typeof buffer.getChannelData !== 'function') return 0;
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const center = Math.floor(timeSec * sr);
  const win = 512;
  const start = Math.max(0, center - win);
  const end = Math.min(data.length, center + win);
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i += 1) {
    sum += data[i] * data[i];
  }
  return Math.min(1, Math.sqrt(sum / (end - start)) * 2.2);
}

function syncKnobs() {
  for (const ctrl of knobControllers) {
    const val = Number(ctrl.input.value);
    const min = Number(ctrl.input.min);
    const max = Number(ctrl.input.max);
    const norm = max > min ? (val - min) / (max - min) : 0;
    const deg = KNOB_MIN_DEG + norm * KNOB_SWEEP_DEG;
    ctrl.dial.setAttribute('transform', `rotate(${deg.toFixed(1)} 40 40)`);
    if (ctrl.arcLength > 0) {
      ctrl.arc.style.strokeDasharray = `${ctrl.arcLength} ${ctrl.arcLength}`;
      ctrl.arc.style.strokeDashoffset = `${(ctrl.arcLength * (1 - norm)).toFixed(2)}`;
    }
    ctrl.control.setAttribute('aria-valuenow', String(val));
  }
}

function buildVuMeter() {
  if (!el.vuLeds) return;
  for (let i = 0; i < VU_SEGMENTS; i += 1) {
    const seg = document.createElement('span');
    seg.className = 'vu-seg';
    if (i >= 13) seg.classList.add('is-red');
    else if (i >= 9) seg.classList.add('is-amber');
    else seg.classList.add('is-green');
    el.vuLeds.appendChild(seg);
    vuSegments.push(seg);
  }
}

function buildRotaryKnobs() {
  const units = document.querySelectorAll('.knob-unit');
  units.forEach((unit) => {
    const key = unit.dataset.knob;
    const control = unit.querySelector('.knob-control');
    const dial = unit.querySelector(`[data-dial="${key}"]`);
    const arc = unit.querySelector(`[data-arc="${key}"]`);
    const input = document.getElementById(control.dataset.target);
    if (!control || !dial || !arc || !input) return;

    const arcLength = typeof arc.getTotalLength === 'function' ? arc.getTotalLength() : 160;
    const defaultVal = Number(control.dataset.default);

    const setValue = (raw) => {
      const min = Number(input.min);
      const max = Number(input.max);
      const step = Number(input.step) || 1;
      const clamped = Math.max(min, Math.min(max, raw));
      const snapped = Math.round((clamped - min) / step) * step + min;
      const formatted = Number(snapped.toFixed(4));
      if (Number(input.value) !== formatted) {
        input.value = String(formatted);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      syncKnobs();
    };

    control.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      control.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startVal = Number(input.value);
      const span = Number(input.max) - Number(input.min);

      const onMove = (moveEvent) => {
        const deltaY = startY - moveEvent.clientY;
        const sensitivity = moveEvent.shiftKey ? 420 : 140;
        setValue(startVal + (deltaY / sensitivity) * span);
      };

      const onUp = () => {
        control.removeEventListener('pointermove', onMove);
        control.removeEventListener('pointerup', onUp);
        control.removeEventListener('pointercancel', onUp);
      };

      control.addEventListener('pointermove', onMove);
      control.addEventListener('pointerup', onUp);
      control.addEventListener('pointercancel', onUp);
    });

    control.addEventListener('wheel', (event) => {
      event.preventDefault();
      const step = Number(input.step) || 1;
      const dir = event.deltaY < 0 ? 1 : -1;
      setValue(Number(input.value) + dir * step);
    }, { passive: false });

    control.addEventListener('dblclick', () => {
      setValue(defaultVal);
    });

    control.addEventListener('keydown', (event) => {
      const step = Number(input.step) || 1;
      if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
        event.preventDefault();
        setValue(Number(input.value) + step);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
        event.preventDefault();
        setValue(Number(input.value) - step);
      }
    });

    knobControllers.push({ control, dial, arc, arcLength, input });
  });

  syncKnobs();
}

function dispatch(action) {
  state = reduceState(state, action);
  renderUI();
}

function drawCanvas() {
  const takeDur = state.take ? state.take.durationSec : 0;
  const renderedDur = state.renderedBuffer ? state.renderedBuffer.duration : 0;
  const totalDurationSec = Math.max(takeDur, renderedDur, 0.5);

  drawAnalysisCanvas(el.canvas, {
    take: state.take,
    curves: state.curves,
    renderedBuffer: state.renderedBuffer,
    activeAccent: getActiveAccent(),
    playheadSec: currentPlayheadSec,
    totalDurationSec,
    recordingLevel,
    isRecording: state.phase === 'recording',
  });
}

function computeTelemetry(curves) {
  if (!curves || curves.frameCount === 0) {
    return { pitchRange: '—', meanNoise: '—' };
  }

  let minP = Infinity;
  let maxP = -Infinity;
  let activeFrames = 0;
  let noiseSum = 0;

  for (let i = 0; i < curves.frameCount; i += 1) {
    if (curves.voiced[i] > 0.2 && curves.pitchHz[i] > 0) {
      const p = curves.pitchHz[i];
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
    }
    if (curves.amplitude[i] > 0) {
      activeFrames += 1;
      noiseSum += curves.noiseRatio[i];
    }
  }

  const pitchRange =
    Number.isFinite(minP) && Number.isFinite(maxP)
      ? `${Math.round(minP)}–${Math.round(maxP)} Hz`
      : 'Unvoiced';
  const meanNoise =
    activeFrames > 0 ? `${Math.round((noiseSum / activeFrames) * 100)}%` : '0%';

  return { pitchRange, meanNoise };
}

function renderUI() {
  const accent = getActiveAccent();
  document.documentElement.style.setProperty('--accent', accent);

  el.phaseBadge.dataset.phase = state.phase;
  el.phaseBadge.textContent = state.phase.toUpperCase();

  if (state.errorMessage) {
    el.errorText.textContent = state.errorMessage;
    el.errorBanner.hidden = false;
  } else {
    el.errorBanner.hidden = true;
    el.errorText.textContent = '';
  }

  const isRecording = state.phase === 'recording';
  el.btnRecord.classList.toggle('is-recording', isRecording);
  el.btnRecordLabel.innerHTML = isRecording ? 'STOP <kbd class="kbd">R</kbd>' : 'REC <kbd class="kbd">R</kbd>';
  if (!isRecording && state.playback === 'stopped') {
    recordingLevel = 0;
    setVuLevel(0);
    el.recTimer.textContent = '0.0s';
  }

  for (const [id, btn] of sampleButtons.entries()) {
    btn.classList.toggle('is-active', state.activeSampleId === id);
  }

  for (const [id, btn] of patchButtons.entries()) {
    btn.classList.toggle('is-active', state.activePatchId === id);
  }

  el.activeSourceLabel.textContent = state.take
    ? `${state.take.sourceLabel} · ${state.take.durationSec.toFixed(2)}s`
    : '—';

  el.valPitch.textContent = formatPitchShift(state.params.pitchShiftSemitones);
  el.valTail.textContent = `${Math.round(state.params.tailSeconds * 1000)} ms`;
  el.valGate.textContent = `${Math.round(state.params.gateThreshold * 100)}%`;

  syncKnobs();

  const hasAudio = Boolean(state.renderedBuffer && state.wavBytes);
  el.btnPlaySynth.disabled = !state.renderedBuffer || isRecording;
  el.btnPlayOrig.disabled = !state.take || isRecording;
  el.btnStop.disabled = state.playback === 'stopped';
  el.btnDownload.disabled = !hasAudio;

  el.btnPlaySynth.classList.toggle('is-active', state.playback === 'synth');
  el.btnPlayOrig.classList.toggle('is-active', state.playback === 'original');

  if (hasAudio) {
    const kb = (state.wavBytes.byteLength / 1024).toFixed(1);
    const dur = state.renderedBuffer.duration.toFixed(2);
    const khz = (state.renderedBuffer.sampleRate / 1000).toFixed(1);
    el.exportMeta.textContent = `${kb} KB · ${dur}s · ${khz} kHz`;
  } else {
    el.exportMeta.textContent = '—';
  }

  if (state.curves) {
    const { pitchRange, meanNoise } = computeTelemetry(state.curves);
    el.telDuration.textContent = `${state.curves.durationSec.toFixed(2)}s`;
    el.telFrames.textContent = String(state.curves.frameCount);
    el.telHop.textContent = `${(state.curves.hopDurationSec * 1000).toFixed(1)} ms`;
    el.telRender.textContent = `${state.renderTimeMs.toFixed(1)} ms`;
    el.telPitch.textContent = pitchRange;
    el.telNoise.textContent = meanNoise;
  } else {
    el.telDuration.textContent = '—';
    el.telFrames.textContent = '—';
    el.telHop.textContent = '—';
    el.telRender.textContent = '—';
    el.telPitch.textContent = '—';
    el.telNoise.textContent = '—';
  }

  drawCanvas();
}

function buildStaticControls() {
  SAMPLE_TAKES.forEach((sample, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sample-btn';
    btn.title = sample.description;

    const bankId = document.createElement('span');
    bankId.className = 'sample-bank-id';
    bankId.textContent = `A${idx + 1}`;

    const label = document.createElement('span');
    label.textContent = sample.label;

    btn.appendChild(bankId);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      loadSample(sample.id);
    });
    el.samplesList.appendChild(btn);
    sampleButtons.set(sample.id, btn);
  });

  PATCH_REGISTRY.forEach((patch, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'patch-pad';
    btn.style.setProperty('--pad-accent', patch.accent);
    btn.title = patch.summary;

    const led = document.createElement('span');
    led.className = 'patch-led';
    led.setAttribute('aria-hidden', 'true');

    const iconWrap = document.createElement('div');
    iconWrap.innerHTML = PATCH_ICONS[patch.id] || '';
    const iconSvg = iconWrap.firstChild;

    const meta = document.createElement('div');
    meta.className = 'patch-pad-meta';

    const head = document.createElement('div');
    head.className = 'patch-pad-head';

    const indexEl = document.createElement('span');
    indexEl.className = 'patch-index';
    indexEl.textContent = String(idx + 1);

    const name = document.createElement('span');
    name.className = 'patch-name';
    name.textContent = patch.label.replace(' Square', '');

    const summary = document.createElement('span');
    summary.className = 'patch-summary';
    summary.textContent = patch.summary;

    head.appendChild(indexEl);
    head.appendChild(name);
    meta.appendChild(head);
    meta.appendChild(summary);

    btn.appendChild(led);
    if (iconSvg) btn.appendChild(iconSvg);
    btn.appendChild(meta);

    btn.addEventListener('click', () => {
      selectPatch(patch.id);
    });

    el.patchesGrid.appendChild(btn);
    patchButtons.set(patch.id, btn);
  });
}

function stopPlayback() {
  if (playRafId) {
    cancelAnimationFrame(playRafId);
    playRafId = 0;
  }
  if (playSource) {
    playSource.onended = null;
    try {
      playSource.stop();
    } catch {
    }
    try {
      playSource.disconnect();
    } catch {
    }
    playSource = null;
  }
  playBuffer = null;
  currentPlayheadSec = -1;
  setVuLevel(0);
  if (state.playback !== 'stopped') {
    dispatch({ type: 'STOP_PLAYBACK' });
  } else {
    drawCanvas();
  }
}

function ensurePlayContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  if (!playCtx || playCtx.state === 'closed') {
    playCtx = new AudioCtx();
  }
  return playCtx;
}

async function playAudioBuffer(buffer, mode) {
  stopPlayback();
  if (!buffer) return;
  try {
    const ctx = ensurePlayContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    playSource = source;
    playBuffer = buffer;
    playDurationSec = buffer.duration;
    playStartedAt = ctx.currentTime;
    currentPlayheadSec = 0;
    dispatch({ type: 'SET_PLAYBACK', playback: mode });

    source.onended = () => {
      if (playSource !== source) return;
      stopPlayback();
    };

    source.start(0);

    const tick = () => {
      if (!playSource || playSource !== source) return;
      const elapsed = ctx.currentTime - playStartedAt;
      if (elapsed >= playDurationSec) {
        stopPlayback();
        return;
      }
      currentPlayheadSec = elapsed;
      setVuLevel(sampleBufferRms(playBuffer, elapsed));
      drawCanvas();
      playRafId = requestAnimationFrame(tick);
    };
    playRafId = requestAnimationFrame(tick);
  } catch (err) {
    dispatch({ type: 'ERROR', message: err instanceof Error ? err.message : 'Playback failed.' });
  }
}

function playOriginal() {
  if (!state.take) return;
  try {
    const ctx = ensurePlayContext();
    const buf = ctx.createBuffer(1, state.take.samples.length, state.take.sampleRate);
    buf.getChannelData(0).set(state.take.samples);
    playAudioBuffer(buf, 'original');
  } catch (err) {
    dispatch({ type: 'ERROR', message: err instanceof Error ? err.message : 'Playback failed.' });
  }
}

async function runPipeline({ take, activeSampleId, reanalyze }) {
  const reqId = ++renderSeq;
  const patchId = state.activePatchId;
  const params = { ...state.params };

  dispatch({
    type: 'PROCESS_START',
    activeSampleId,
    activePatchId: patchId,
  });

  try {
    const curves =
      reanalyze || !state.curves
        ? analyzeBuffer(take, { gateThreshold: params.gateThreshold })
        : state.curves;

    const t0 = performance.now();
    const renderedBuffer = await renderPatch(curves, patchId, params);
    const renderTimeMs = performance.now() - t0;

    if (reqId !== renderSeq) return;

    const wavBytes = encodeWav(renderedBuffer);
    dispatch({
      type: 'PROCESS_SUCCESS',
      take,
      curves,
      renderedBuffer,
      wavBytes,
      renderTimeMs,
      activeSampleId,
      activePatchId: patchId,
    });
  } catch (err) {
    if (reqId !== renderSeq) return;
    dispatch({
      type: 'ERROR',
      message: err instanceof Error ? err.message : 'Synthesis failed.',
    });
  }
}

function loadSample(sampleId) {
  stopPlayback();
  if (micSession) {
    micSession.cancel();
    micSession = null;
  }
  try {
    const sample = getSampleTakeById(sampleId);
    const take = sample.generate();
    runPipeline({ take, activeSampleId: sampleId, reanalyze: true });
  } catch (err) {
    dispatch({ type: 'ERROR', message: err instanceof Error ? err.message : 'Failed to load sample.' });
  }
}

function selectPatch(patchId) {
  stopPlayback();
  dispatch({ type: 'SELECT_PATCH', patchId });
  if (state.take) {
    runPipeline({ take: state.take, activeSampleId: state.activeSampleId, reanalyze: false });
  }
}

function scheduleParamUpdate(reanalyze) {
  if (sliderTimer !== null) {
    clearTimeout(sliderTimer);
  }
  sliderTimer = setTimeout(() => {
    sliderTimer = null;
    if (!state.take) return;
    runPipeline({ take: state.take, activeSampleId: state.activeSampleId, reanalyze });
  }, 120);
}

async function toggleRecording() {
  stopPlayback();

  if (state.phase === 'recording' && micSession) {
    const session = micSession;
    micSession = null;
    recordingLevel = 0;
    setVuLevel(0);
    try {
      const rawTake = await session.stop();
      if (!rawTake.samples.length) {
        dispatch({ type: 'ERROR', message: 'Recording was empty. Try again.' });
        return;
      }
      const trimmed = trimSilence(rawTake.samples, rawTake.sampleRate);
      const take = {
        ...rawTake,
        samples: trimmed,
        durationSec: trimmed.length / rawTake.sampleRate,
      };
      runPipeline({ take, activeSampleId: null, reanalyze: true });
    } catch (err) {
      dispatch({ type: 'ERROR', message: err instanceof Error ? err.message : 'Recording failed.' });
    }
    return;
  }

  dispatch({ type: 'RECORD_START' });
  try {
    micSession = await startMicRecording({
      onLevel: (level) => {
        recordingLevel = Math.min(1, level);
        setVuLevel(recordingLevel);
        drawCanvas();
      },
      onElapsed: (elapsed) => {
        el.recTimer.textContent = `${elapsed.toFixed(1)}s`;
      },
    });
  } catch (err) {
    micSession = null;
    recordingLevel = 0;
    setVuLevel(0);
    dispatch({
      type: 'ERROR',
      message: err instanceof Error ? err.message : 'Microphone access denied or unavailable.',
    });
  }
}

async function handleFileUpload(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  stopPlayback();
  if (micSession) {
    micSession.cancel();
    micSession = null;
  }

  try {
    const rawTake = await decodeAudioFile(file);
    const trimmed = trimSilence(rawTake.samples, rawTake.sampleRate);
    const take = {
      ...rawTake,
      samples: trimmed,
      durationSec: trimmed.length / rawTake.sampleRate,
    };
    runPipeline({ take, activeSampleId: null, reanalyze: true });
  } catch (err) {
    dispatch({
      type: 'ERROR',
      message: err instanceof Error ? err.message : 'Could not decode uploaded audio file.',
    });
  }
}

function downloadWav() {
  if (!state.wavBytes) return;
  const blob = new Blob([state.wavBytes], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mouth-sfx-${state.activePatchId}.wav`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bindEvents() {
  el.btnRecord.addEventListener('click', toggleRecording);
  el.fileUpload.addEventListener('change', handleFileUpload);
  el.errorDismiss.addEventListener('click', () => dispatch({ type: 'DISMISS_ERROR' }));

  el.sliderPitch.addEventListener('input', () => {
    const pitchShiftSemitones = Number(el.sliderPitch.value);
    dispatch({ type: 'UPDATE_PARAMS', params: { pitchShiftSemitones } });
    scheduleParamUpdate(false);
  });

  el.sliderTail.addEventListener('input', () => {
    const tailSeconds = Number(el.sliderTail.value) / 1000;
    dispatch({ type: 'UPDATE_PARAMS', params: { tailSeconds } });
    scheduleParamUpdate(false);
  });

  el.sliderGate.addEventListener('input', () => {
    const gateThreshold = Number(el.sliderGate.value) / 100;
    dispatch({ type: 'UPDATE_PARAMS', params: { gateThreshold } });
    scheduleParamUpdate(true);
  });

  el.btnPlaySynth.addEventListener('click', () => {
    if (state.renderedBuffer) {
      playAudioBuffer(state.renderedBuffer, 'synth');
    }
  });
  el.btnPlayOrig.addEventListener('click', playOriginal);
  el.btnStop.addEventListener('click', stopPlayback);
  el.btnDownload.addEventListener('click', downloadWav);

  el.canvasWrap.addEventListener('click', () => {
    if (state.renderedBuffer && state.phase !== 'recording') {
      playAudioBuffer(state.renderedBuffer, 'synth');
    }
  });

  window.addEventListener('keydown', (event) => {
    const tag = event.target && event.target.tagName ? event.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.code === 'KeyR') {
      event.preventDefault();
      toggleRecording();
    } else if (event.code === 'Space') {
      event.preventDefault();
      if (state.playback === 'synth') {
        stopPlayback();
      } else if (state.renderedBuffer && state.phase !== 'recording') {
        playAudioBuffer(state.renderedBuffer, 'synth');
      }
    } else if (event.key >= '1' && event.key <= '5') {
      const idx = Number(event.key) - 1;
      if (PATCH_REGISTRY[idx]) {
        event.preventDefault();
        selectPatch(PATCH_REGISTRY[idx].id);
      }
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => drawCanvas());
    observer.observe(el.canvasWrap);
  } else {
    window.addEventListener('resize', drawCanvas);
  }
}

buildVuMeter();
buildStaticControls();
buildRotaryKnobs();
bindEvents();
renderUI();
loadSample('bzzz-pew');
