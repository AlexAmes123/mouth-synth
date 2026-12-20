# Contributing

Contributions that keep Mouth Synth local, zero-dependency, and free of machine learning models are welcome.

## Local setup

1. Fork and clone the repository.
2. Serve the root directory over HTTP:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

3. Open `http://127.0.0.1:8765/index.html`.

## Verification before opening a pull request

Run the checks below and confirm each passes:

1. Run the DSP and WAV test suite:

```bash
node tests/dsp.test.mjs
```

2. Open `http://127.0.0.1:8765/tests/browser-verify.html` in a browser and confirm all `OfflineAudioContext` checks report `PASS` with zero console errors.
3. Verify that pure DSP modules (`src/types.js`, `src/fft.js`, `src/analyze.js`, `src/wav.js`, `src/samples.js`) contain no browser globals.
4. Keep every `getElementById` reference in `src/main.js` matched to an element ID in `index.html`.

## Constraints

- Keep runtime dependencies at zero.
- Use pure ES modules with no build step.
- Do not add external fonts, CDN scripts, or network requests.
- Keep commit messages in `type(scope): subject` format.
