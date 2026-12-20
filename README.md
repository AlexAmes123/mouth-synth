# VOX-04 Mouth Synth

Mouth Synth turns a short mouth sound recorded into your browser microphone into a clean procedural sound effect. It runs local digital signal processing in Web Audio with no machine learning models, no external dependencies, and no server, then exports the result as a 16-bit PCM WAV file.

![VOX-04 Mouth Synth interface](docs/screenshot.png)

## Quick start

Serve the repository over HTTP so the browser can load ES modules and `AudioWorklet`.

```bash
git clone https://github.com/AlexAmes123/mouth-synth.git
cd mouth-synth
python3 -m http.server 8765 --bind 127.0.0.1
```

Open `http://127.0.0.1:8765/index.html` in Chrome, Safari, or Firefox. The app loads the built-in **Bzzz-Pew** sample on the **Wood** patch at startup so you can audition and export a WAV file before recording from your microphone.

## Controls and shortcuts

| Control | Input | Behavior |
| --- | --- | --- |
| **REC** | Click or press `R` | Records microphone audio with echo cancellation, noise suppression, and auto-gain disabled. Stops automatically at 12 seconds. |
| **LOAD AUDIO FILE** | File picker | Decodes a local `.wav`, `.mp3`, `.ogg`, `.m4a`, or `.webm` clip to mono and trims excess silence. |
| **A1** to **A4** | Click | Loads one of four built-in synthetic mouth-sound takes (`Puh-Tok`, `Wooo-Eeep`, `Shhh-Khh`, `Bzzz-Pew`). |
| Material keys `1` to `5` | Click or press `1` to `5` | Switches the active procedural synth patch without re-analyzing the input take. |
| Rotary knobs (**PITCH**, **TAIL**, **GATE**) | Drag, wheel, arrow keys, or double-click | Adjusts pitch shift (`-12` to `+12` semitones), tail decay (`20` to `750 ms`), or amplitude gate (`0` to `25%`). Hold `Shift` while dragging for fine control. Double-click to reset. |
| **PLAY** / **ORIG** / **STOP** | Click or press `Space` | Plays the synthesized sound or the original input take. |
| Scope display | Click | Auditions the synthesized output immediately. |
| **EXPORT WAV** | Click | Downloads `mouth-sfx-<patchId>.wav` as 16-bit signed little-endian PCM. |

## DSP pipeline

Every take passes through `analyzeBuffer` in `src/analyze.js` with `frameSize = 2048` and `hopSize = 256` (`5.8 ms` at `44.1 kHz`). The analyzer writes these per-frame curves as `Float32Array` buffers:

- **Pitch contour (`pitchHz`, `voiced`).** YIN difference function with cumulative mean normalized difference, parabolic interpolation, and a 3-frame median filter over voiced frames to remove single-frame octave glitches.
- **Amplitude envelope (`amplitude`).** Peak-normalized RMS with soft gating below `gateThreshold`.
- **Spectral centroid (`centroidHz`, `centroidNorm`).** Magnitude-weighted mean frequency log-mapped onto `0` to `1` between `150 Hz` and `8000 Hz`.
- **Noise ratio (`noiseRatio`).** Wiener-entropy spectral flatness normalized by `0.5615` (`exp(-gamma)`) and blended with `1 - clarity`.
- **Onset (`onset`).** Clamped positive amplitude slope used to drive percussive transients.

The pure DSP modules (`src/types.js`, `src/fft.js`, `src/analyze.js`, `src/wav.js`, `src/samples.js`) contain no browser globals and run identically in browsers, Node.js, and JavaScriptCore.

## Procedural synth patches

`renderPatch` in `src/patches.js` renders each patch offline via `OfflineAudioContext`, passes the result through a soft limiter (`DynamicsCompressorNode`), sanitizes non-finite values, and peak-normalizes the output to `0.89`.

| Key | Patch | Synthesis topology | Curve routing |
| --- | --- | --- | --- |
| `1` | **Wood** | Three modal partials (`1.0`, `2.756`, `5.404`), mallet impulse, bandpass scrape noise | `pitchHz` drives woody register, `onset` triggers mallet burst, `centroidNorm` sweeps scrape filter, `noiseRatio` mixes scrape level |
| `2` | **Metal** | Inharmonic FM pair (`1.0 : 1.414`), metallic partials (`2.76`, `3.89`), high-Q brush noise | `pitchHz` drives carrier and partials, `centroidNorm` scales FM index and brush frequency, `noiseRatio` mixes brush level |
| `3` | **Glass** | Four crystalline sine partials (`1.0`, `2.32`, `4.25`, `6.63`), highpass sparkle noise | `pitchHz` shifted up one octave, `centroidNorm` raises upper partials, `noiseRatio` drives brittle sparkle |
| `4` | **Retro Square** | Primary and sub-octave square oscillators, resonant lowpass filter, 4-bit stepped LFSR noise | `pitchHz` tracks frequency, `centroidNorm` sweeps cutoff (`400` to `9000 Hz`), `noiseRatio` crossfades crunch noise |
| `5` | **Wind** | Parallel bandpass gust and whistle filters over pink and white noise, lowpass rumble, sine howl | `centroidNorm` sweeps gust filter, `pitchHz` tracks whistle and howl, `noiseRatio` adjusts filter Q and tonal howl |

## Repository layout

- `index.html` defines the VOX-04 hardware enclosure, oscilloscope bay, rotary knobs, and transport layout.
- `styles.css` holds the chassis, mechanical keycaps, LED VU meter, and responsive layout styles.
- `src/types.js` stores `DSP_CONFIG`, `PATCH_IDS`, `DEFAULT_SYNTH_PARAMS`, and `createAudioTake`.
- `src/fft.js` implements Hann windowing and iterative radix-2 FFT.
- `src/analyze.js` implements `trimSilence`, `estimatePitchYin`, and `analyzeBuffer`.
- `src/wav.js` implements `encodeWav` and `parseWavHeader`.
- `src/samples.js` generates the four deterministic mouth-sound takes.
- `src/patches.js` defines `PATCH_REGISTRY` and `renderPatch`.
- `src/recorder.js` and `src/recorder-worklet.js` handle `AudioWorklet` capture, `ScriptProcessorNode` fallback, and file decoding.
- `src/state.js` implements the `phase` and `playback` state machine reducer.
- `src/visualizer.js` draws the five-track phosphor oscilloscope canvas.
- `src/main.js` wires the controls, rotary knobs, VU meter, playback, and WAV export.
- `tests/dsp.test.mjs` runs the pure DSP and WAV unit tests.
- `tests/browser-verify.html` runs live `OfflineAudioContext` checks in the browser.
- `docs/screenshot.png` shows the VOX-04 hardware interface and five-track oscilloscope.

## Testing

Run the pure DSP unit tests with Node.js (or JavaScriptCore on macOS):

```bash
node tests/dsp.test.mjs
```

```bash
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m tests/dsp.test.mjs
```

With the local HTTP server running, open `http://127.0.0.1:8765/tests/browser-verify.html` to run the live Web Audio rendering checks for all five patches, timing alignment, pitch shifting, WAV encoding, and pairwise waveform distinctness.

## Browser requirements

Use a modern version of Chrome, Safari, or Firefox with Web Audio API and ES module support. Microphone recording uses `AudioWorkletNode` with an automatic `ScriptProcessorNode` fallback when `AudioWorklet` is unavailable.

## License

Released under the [MIT License](LICENSE).
