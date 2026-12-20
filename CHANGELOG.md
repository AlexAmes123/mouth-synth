# Changelog

All notable changes to this project are documented in this file.

The format follows Keep a Changelog, and the project uses Semantic Versioning.

## [0.1.0] - 2026-12-20

### Added

- Local four-curve DSP analyzer (`src/analyze.js`, `src/fft.js`) extracting YIN pitch contour, gated RMS amplitude envelope, spectral centroid, Wiener-entropy noise ratio, and onset slope.
- Five procedural Web Audio synth patches (`src/patches.js`) for Wood, Metal, Glass, Retro Square, and Wind rendered offline via `OfflineAudioContext`.
- 16-bit signed little-endian RIFF/WAVE PCM encoder and header parser (`src/wav.js`).
- Four deterministic built-in mouth-sound sample takes (`src/samples.js`): `puh-tok`, `wooo-eeep`, `shhh-khh`, and `bzzz-pew`.
- Microphone capture via `AudioWorklet` with `ScriptProcessorNode` fallback and local audio file decoding (`src/recorder.js`, `src/recorder-worklet.js`).
- VOX-04 desktop hardware synthesizer UI with draggable SVG rotary knobs, backlit mechanical material keycaps, 16-segment LED VU meter, and five-track phosphor oscilloscope (`index.html`, `styles.css`, `src/visualizer.js`, `src/main.js`).
- Pure DSP unit test suite (`tests/dsp.test.mjs`) and browser `OfflineAudioContext` verification page (`tests/browser-verify.html`).
- GitHub Actions CI workflow, MIT license, contributing guide, security policy, and issue and pull request templates.
