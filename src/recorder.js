import { createAudioTake, DSP_CONFIG } from './types.js';

function createAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  return new AudioCtx();
}

function concatChunks(chunks) {
  let total = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    total += chunks[i].length;
  }
  const result = new Float32Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    result.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return result;
}

function computeRms(chunk) {
  if (chunk.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < chunk.length; i += 1) {
    const s = chunk[i];
    sum += s * s;
  }
  return Math.sqrt(sum / chunk.length);
}

export async function startMicRecording({
  onLevel,
  onElapsed,
  maxSeconds = DSP_CONFIG.maxRecordingSeconds,
} = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Microphone access is not available in this browser.');
  }

  let stream = null;
  let ctx = null;
  let source = null;
  let captureNode = null;
  let mutedSink = null;
  let timer = null;
  let finalized = false;
  let stopPromise = null;
  const chunks = [];

  const cleanup = async () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    if (captureNode) {
      if (captureNode.port) {
        captureNode.port.onmessage = null;
      }
      if ('onaudioprocess' in captureNode) {
        captureNode.onaudioprocess = null;
      }
      try {
        captureNode.disconnect();
      } catch {
        // Already disconnected.
      }
      captureNode = null;
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
      source = null;
    }
    if (mutedSink) {
      try {
        mutedSink.disconnect();
      } catch {
        // Already disconnected.
      }
      mutedSink = null;
    }
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors.
      }
    }
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    ctx = createAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const sampleRate = ctx.sampleRate;
    source = ctx.createMediaStreamSource(stream);
    mutedSink = ctx.createGain();
    mutedSink.gain.value = 0;

    const handleChunk = (chunk) => {
      if (finalized) return;
      chunks.push(chunk);
      if (typeof onLevel === 'function') {
        onLevel(Math.min(1, computeRms(chunk) * 4));
      }
    };

    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const workletUrl = new URL('./recorder-worklet.js', import.meta.url).href;
        await ctx.audioWorklet.addModule(workletUrl);
        const workletNode = new AudioWorkletNode(ctx, 'pcm-capture-processor');
        workletNode.port.onmessage = (event) => {
          if (event.data instanceof Float32Array) {
            handleChunk(event.data);
          }
        };
        captureNode = workletNode;
      } catch {
        captureNode = null;
      }
    }

    if (!captureNode) {
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        handleChunk(new Float32Array(input));
      };
      captureNode = processor;
    }

    source.connect(captureNode);
    captureNode.connect(mutedSink);
    mutedSink.connect(ctx.destination);

    const startedAt = performance.now();

    const stop = () => {
      if (stopPromise) return stopPromise;
      finalized = true;
      stopPromise = (async () => {
        await cleanup();
        const samples = concatChunks(chunks);
        return createAudioTake({
          samples,
          sampleRate,
          sourceLabel: 'Mic Take',
        });
      })();
      return stopPromise;
    };

    const cancel = () => {
      if (finalized) return;
      finalized = true;
      chunks.length = 0;
      cleanup();
    };

    timer = setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1000;
      if (typeof onElapsed === 'function') {
        onElapsed(Math.min(elapsed, maxSeconds));
      }
      if (elapsed >= maxSeconds) {
        stop();
      }
    }, 50);

    return { stop, cancel };
  } catch (err) {
    finalized = true;
    await cleanup();
    throw err;
  }
}

export async function decodeAudioFile(file) {
  const arrayBuffer = await file.arrayBuffer();
  const ctx = createAudioContext();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelCount = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;
    const mono = new Float32Array(length);

    if (channelCount > 0) {
      const scale = 1 / channelCount;
      for (let ch = 0; ch < channelCount; ch += 1) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < length; i += 1) {
          mono[i] += data[i] * scale;
        }
      }
    }

    return createAudioTake({
      samples: mono,
      sampleRate: audioBuffer.sampleRate,
      sourceLabel: file.name || 'Uploaded Audio',
    });
  } finally {
    if (ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors.
      }
    }
  }
}
