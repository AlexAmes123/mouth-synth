import { DSP_CONFIG } from './types.js';

const TRACK_META = [
  { index: '01', key: 'waveform', label: 'WAVEFORM', unit: 'In / Synth', color: '#C97A40' },
  { index: '02', key: 'pitch', label: 'PITCH', unit: 'Hz', color: '#7CC6FE' },
  { index: '03', key: 'amplitude', label: 'ENVELOPE', unit: '0–100%', color: '#E4A143' },
  { index: '04', key: 'centroid', label: 'CENTROID', unit: 'Hz', color: '#D9D5C9' },
  { index: '05', key: 'noise', label: 'NOISE', unit: '0–100%', color: '#6FC28E' },
];

const BG_CANVAS = '#121210';
const BG_TRACK = '#171614';
const BG_LABEL = '#141311';
const BORDER_COLOR = '#262420';
const GRID_COLOR = 'rgba(246, 244, 238, 0.055)';
const TEXT_INDEX = '#68645B';
const TEXT_PRIMARY = '#E8E5DD';
const TEXT_MUTED = '#858075';
const PLAYHEAD_COLOR = '#E85630';

function hexToRgba(hex, alpha) {
  if (typeof hex !== 'string' || !hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) {
    return `rgba(217, 140, 74, ${alpha})`;
  }
  const full =
    hex.length === 4
      ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
      : hex;
  const r = parseInt(full.slice(1, 3), 16);
  const g = parseInt(full.slice(3, 5), 16);
  const b = parseInt(full.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawWaveformEnvelope(ctx, samples, sampleRate, plotX, plotY, plotW, plotH, totalDuration, strokeStyle, fillStyle) {
  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0 || totalDuration <= 0) {
    return;
  }

  const midY = plotY + plotH * 0.5;
  const maxAmp = plotH * 0.44;
  const sampleDuration = samples.length / sampleRate;
  const activeWidth = Math.min(plotW, Math.max(1, (sampleDuration / totalDuration) * plotW));
  const pixelCount = Math.max(1, Math.floor(activeWidth));

  ctx.beginPath();
  const mins = new Float32Array(pixelCount);
  const maxs = new Float32Array(pixelCount);

  for (let px = 0; px < pixelCount; px += 1) {
    const t0 = (px / plotW) * totalDuration;
    const t1 = ((px + 1) / plotW) * totalDuration;
    const i0 = Math.max(0, Math.floor(t0 * sampleRate));
    const i1 = Math.min(samples.length, Math.max(i0 + 1, Math.ceil(t1 * sampleRate)));
    if (i0 >= samples.length) break;

    let min = 1;
    let max = -1;
    const step = Math.max(1, Math.floor((i1 - i0) / 64));
    for (let i = i0; i < i1; i += step) {
      const s = samples[i];
      if (s < min) min = s;
      if (s > max) max = s;
    }
    mins[px] = min;
    maxs[px] = max;
  }

  if (fillStyle) {
    ctx.beginPath();
    for (let px = 0; px < pixelCount; px += 1) {
      const x = plotX + px;
      const y = midY - maxs[px] * maxAmp;
      if (px === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let px = pixelCount - 1; px >= 0; px -= 1) {
      const x = plotX + px;
      const y = midY - mins[px] * maxAmp;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }

  ctx.beginPath();
  for (let px = 0; px < pixelCount; px += 1) {
    const x = plotX + px + 0.5;
    const yTop = midY - maxs[px] * maxAmp;
    const yBot = midY - mins[px] * maxAmp;
    ctx.moveTo(x, yTop);
    ctx.lineTo(x, Math.max(yTop + 0.75, yBot));
  }
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function formatHz(hz) {
  if (!Number.isFinite(hz) || hz <= 0) return '0 Hz';
  if (hz >= 1000) return `${(hz / 1000).toFixed(1)}k`;
  return `${Math.round(hz)}`;
}

function chooseTimeStep(totalDuration) {
  if (totalDuration <= 0.6) return 0.1;
  if (totalDuration <= 1.6) return 0.2;
  if (totalDuration <= 3.5) return 0.5;
  if (totalDuration <= 8) return 1.0;
  return 2.0;
}

export function drawAnalysisCanvas(
  canvas,
  {
    take = null,
    curves = null,
    renderedBuffer = null,
    activeAccent = '#C97A40',
    playheadSec = -1,
    totalDurationSec = 0,
  } = {}
) {
  if (!canvas || typeof canvas.getContext !== 'function') return;

  const rect = canvas.getBoundingClientRect();
  const width = Math.max(320, Math.floor(rect.width || canvas.clientWidth || 800));
  const height = Math.max(280, Math.floor(rect.height || canvas.clientHeight || 420));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const targetW = Math.floor(width * dpr);
  const targetH = Math.floor(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  ctx.fillStyle = BG_CANVAS;
  ctx.fillRect(0, 0, width, height);

  const padTop = 8;
  const padRight = 12;
  const axisHeight = 24;
  const labelWidth = width < 520 ? 84 : 112;
  const trackGap = 6;
  const trackCount = TRACK_META.length;
  const usableH = height - padTop - axisHeight - trackGap * (trackCount - 1);
  const waveformH = Math.round(usableH * 0.26);
  const curveH = Math.floor((usableH - waveformH) / (trackCount - 1));
  const plotX = labelWidth;
  const plotW = Math.max(10, width - labelWidth - padRight);

  const takeDur = take ? take.durationSec : 0;
  const curvesDur = curves ? curves.durationSec : 0;
  const renderedDur = renderedBuffer ? renderedBuffer.duration : 0;
  const totalDuration = Math.max(totalDurationSec || 0, takeDur, curvesDur, renderedDur, 0.5);

  const timeStep = chooseTimeStep(totalDuration);

  let yCursor = padTop;
  const trackBounds = [];

  for (let i = 0; i < trackCount; i += 1) {
    const h = i === 0 ? waveformH : i === trackCount - 1 ? height - axisHeight - yCursor : curveH;
    trackBounds.push({ y: yCursor, h: Math.max(24, h) });
    yCursor += h + trackGap;
  }

  for (let i = 0; i < trackCount; i += 1) {
    const meta = TRACK_META[i];
    const { y, h } = trackBounds[i];
    const color = i === 0 ? activeAccent : meta.color;

    ctx.fillStyle = BG_LABEL;
    ctx.fillRect(0, y, labelWidth - 1, h);

    ctx.fillStyle = BG_TRACK;
    ctx.fillRect(plotX, y, plotW, h);

    ctx.fillStyle = color;
    ctx.fillRect(0, y, 3, h);

    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1;
    ctx.strokeRect(plotX + 0.5, y + 0.5, plotW - 1, h - 1);

    ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.fillStyle = TEXT_INDEX;
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.index, 10, y + h * 0.28);

    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.fillStyle = TEXT_PRIMARY;
    ctx.fillText(meta.label, 10, y + h * 0.52);

    ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.fillStyle = TEXT_MUTED;
    ctx.fillText(meta.unit, 10, y + h * 0.74);

    ctx.strokeStyle = GRID_COLOR;
    ctx.beginPath();
    ctx.moveTo(plotX, Math.round(y + h * 0.5) + 0.5);
    ctx.lineTo(plotX + plotW, Math.round(y + h * 0.5) + 0.5);
    ctx.stroke();

    ctx.beginPath();
    for (let t = timeStep; t < totalDuration; t += timeStep) {
      const gx = Math.round(plotX + (t / totalDuration) * plotW) + 0.5;
      ctx.moveTo(gx, y);
      ctx.lineTo(gx, y + h);
    }
    ctx.stroke();
  }

  const axisY = height - axisHeight;
  ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  ctx.fillStyle = TEXT_MUTED;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (let t = 0; t <= totalDuration + 0.0001; t += timeStep) {
    const x = plotX + (t / totalDuration) * plotW;
    if (x > width - 16) continue;
    ctx.fillText(`${t.toFixed(1)}s`, Math.max(plotX + 12, x), axisY + axisHeight * 0.54);
  }
  ctx.textAlign = 'left';

  if (!take && !curves && !renderedBuffer) {
    ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.fillStyle = TEXT_MUTED;
    ctx.textAlign = 'center';
    ctx.fillText('Select a sample take, upload audio, or record a mouth sound', plotX + plotW * 0.5, height * 0.48);
    ctx.restore();
    return;
  }

  {
    const { y, h } = trackBounds[0];
    if (take && take.samples) {
      drawWaveformEnvelope(
        ctx,
        take.samples,
        take.sampleRate,
        plotX,
        y,
        plotW,
        h,
        totalDuration,
        'rgba(232, 229, 221, 0.28)',
        'rgba(232, 229, 221, 0.07)'
      );
    }
    if (renderedBuffer && typeof renderedBuffer.getChannelData === 'function') {
      const synthSamples = renderedBuffer.getChannelData(0);
      drawWaveformEnvelope(
        ctx,
        synthSamples,
        renderedBuffer.sampleRate,
        plotX,
        y,
        plotW,
        h,
        totalDuration,
        hexToRgba(activeAccent, 0.92),
        hexToRgba(activeAccent, 0.22)
      );
    }

    ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(232, 229, 221, 0.58)';
    ctx.fillText('ORIG', plotX + plotW - 48, y + 5);
    ctx.fillStyle = activeAccent;
    ctx.fillText('SYNTH', plotX + plotW - 6, y + 5);
    ctx.textAlign = 'left';
  }

  if (curves && curves.frameCount > 0) {
    const { frameCount, durationSec } = curves;
    const xForFrame = (idx) => {
      const t = frameCount > 1 ? (idx / (frameCount - 1)) * durationSec : 0;
      return plotX + (t / totalDuration) * plotW;
    };

      {
      const { y, h } = trackBounds[1];
      const pad = 6;
      const innerH = h - pad * 2;
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = 0; i < frameCount; i += 1) {
        if (curves.voiced[i] > 0.2 && curves.pitchHz[i] > 0) {
          if (curves.pitchHz[i] < minP) minP = curves.pitchHz[i];
          if (curves.pitchHz[i] > maxP) maxP = curves.pitchHz[i];
        }
      }
      const hasPitch = Number.isFinite(minP) && Number.isFinite(maxP);
      const loHz = hasPitch ? Math.max(DSP_CONFIG.minPitchHz, minP * 0.85) : 100;
      const hiHz = hasPitch ? Math.min(DSP_CONFIG.maxPitchHz, Math.max(loHz + 60, maxP * 1.15)) : 800;
      const logLo = Math.log(loHz);
      const logSpan = Math.log(hiHz) - logLo;

      ctx.strokeStyle = '#7CC6FE';
      ctx.lineWidth = 1.75;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i < frameCount; i += 1) {
        const isVoiced = curves.voiced[i] > 0.2 && curves.pitchHz[i] > 0;
        if (!isVoiced) {
          drawing = false;
          continue;
        }
        const x = xForFrame(i);
        const norm = Math.max(0, Math.min(1, (Math.log(Math.max(loHz, curves.pitchHz[i])) - logLo) / logSpan));
        const py = y + pad + (1 - norm) * innerH;
        if (!drawing) {
          ctx.moveTo(x, py);
          drawing = true;
        } else {
          ctx.lineTo(x, py);
        }
      }
      ctx.stroke();

      ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.fillStyle = TEXT_MUTED;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(hasPitch ? `${formatHz(hiHz)} Hz` : 'unvoiced', plotX + plotW - 6, y + 4);
      if (hasPitch) {
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${formatHz(loHz)} Hz`, plotX + plotW - 6, y + h - 4);
      }
      ctx.textAlign = 'left';
    }

      {
      const { y, h } = trackBounds[2];
      const pad = 5;
      const innerH = h - pad * 2;
      const baseY = y + h - pad;

      ctx.beginPath();
      ctx.moveTo(xForFrame(0), baseY);
      for (let i = 0; i < frameCount; i += 1) {
        const x = xForFrame(i);
        const py = baseY - Math.max(0, Math.min(1, curves.amplitude[i])) * innerH;
        ctx.lineTo(x, py);
      }
      ctx.lineTo(xForFrame(frameCount - 1), baseY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(228, 161, 67, 0.16)';
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < frameCount; i += 1) {
        const x = xForFrame(i);
        const py = baseY - Math.max(0, Math.min(1, curves.amplitude[i])) * innerH;
        if (i === 0) ctx.moveTo(x, py);
        else ctx.lineTo(x, py);
      }
      ctx.strokeStyle = '#E4A143';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.fillStyle = TEXT_MUTED;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('100%', plotX + plotW - 6, y + 4);
      ctx.textBaseline = 'bottom';
      ctx.fillText('0%', plotX + plotW - 6, y + h - 4);
      ctx.textAlign = 'left';
    }

      {
      const { y, h } = trackBounds[3];
      const pad = 5;
      const innerH = h - pad * 2;
      const baseY = y + h - pad;

      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i < frameCount; i += 1) {
        if (curves.amplitude[i] <= 0) {
          drawing = false;
          continue;
        }
        const x = xForFrame(i);
        const py = baseY - Math.max(0, Math.min(1, curves.centroidNorm[i])) * innerH;
        if (!drawing) {
          ctx.moveTo(x, py);
          drawing = true;
        } else {
          ctx.lineTo(x, py);
        }
      }
      ctx.strokeStyle = '#D9D5C9';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.fillStyle = TEXT_MUTED;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('8.0k Hz', plotX + plotW - 6, y + 4);
      ctx.textBaseline = 'bottom';
      ctx.fillText('150 Hz', plotX + plotW - 6, y + h - 4);
      ctx.textAlign = 'left';
    }

      {
      const { y, h } = trackBounds[4];
      const pad = 5;
      const innerH = h - pad * 2;
      const baseY = y + h - pad;

      ctx.beginPath();
      ctx.moveTo(xForFrame(0), baseY);
      for (let i = 0; i < frameCount; i += 1) {
        const x = xForFrame(i);
        const py = baseY - Math.max(0, Math.min(1, curves.noiseRatio[i])) * innerH;
        ctx.lineTo(x, py);
      }
      ctx.lineTo(xForFrame(frameCount - 1), baseY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(111, 194, 142, 0.13)';
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < frameCount; i += 1) {
        const x = xForFrame(i);
        const py = baseY - Math.max(0, Math.min(1, curves.noiseRatio[i])) * innerH;
        if (i === 0) ctx.moveTo(x, py);
        else ctx.lineTo(x, py);
      }
      ctx.strokeStyle = '#6FC28E';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.fillStyle = TEXT_MUTED;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('Noisy 100%', plotX + plotW - 6, y + 4);
      ctx.textBaseline = 'bottom';
      ctx.fillText('Tonal 0%', plotX + plotW - 6, y + h - 4);
      ctx.textAlign = 'left';
    }
  }

  if (Number.isFinite(playheadSec) && playheadSec >= 0 && playheadSec <= totalDuration) {
    const px = Math.round(plotX + (playheadSec / totalDuration) * plotW) + 0.5;
    ctx.strokeStyle = PLAYHEAD_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, padTop);
    ctx.lineTo(px, height - axisHeight);
    ctx.stroke();

    ctx.fillStyle = PLAYHEAD_COLOR;
    ctx.beginPath();
    ctx.moveTo(px - 4, padTop);
    ctx.lineTo(px + 4, padTop);
    ctx.lineTo(px, padTop + 5);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}
