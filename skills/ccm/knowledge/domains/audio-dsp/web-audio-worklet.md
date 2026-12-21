# Web Audio and AudioWorklet in production

> Read when: building audio processing, synths, effects, visualizers or recorders in the browser: AudioContext lifecycle, AudioWorklet, parameters and automation, SharedArrayBuffer ring buffers, WASM DSP (Rust, C++/Emscripten, Faust), latency, mobile Safari, offline rendering tests. Mic-to-STT capture for speech lives in `../speech-voice/audio-pipeline.md`.

## Graph rules
- One `AudioContext` per page; create or `resume()` it in a user gesture handler; check `ctx.state` (`suspended`, `running`, `closed`) and `ctx.onstatechange`.
- Prefer native nodes when they fit: `GainNode`, `BiquadFilterNode`, `ConvolverNode`, `DynamicsCompressorNode`, `DelayNode`, `StereoPannerNode`, `AnalyserNode`, `OscillatorNode`, `AudioBufferSourceNode`. They run in the browser's optimized audio thread with no JS.
- `AudioBufferSourceNode` is one-shot: create a new one per playback (cheap); keep the decoded `AudioBuffer` cached.
- Disconnect and drop references to finished nodes; long sessions that keep connecting nodes leak.
- `decodeAudioData` resamples to the context rate; decode once at load.

## Parameter changes without clicks
- `param.value = x` is an immediate jump. From UI events use `param.setTargetAtTime(x, ctx.currentTime, 0.01)` (time constant ~10 ms) or `linearRampToValueAtTime`; cancel pending automation first with `cancelScheduledValues(t)` (or `cancelAndHoldAtTime` where supported) when the user drags continuously.
- `exponentialRampToValueAtTime` cannot reach 0: ramp to a small value (1e-4) then set 0.
- Schedule musical events ahead with a look-ahead scheduler (timer every ~25 ms schedules events in the next ~100 ms using `ctx.currentTime`), never with `setTimeout` at the event time.

## AudioWorklet essentials
- Load: `await ctx.audioWorklet.addModule(url)` (module URL, same-origin or CORS); then `new AudioWorkletNode(ctx, 'name', { numberOfInputs, numberOfOutputs, outputChannelCount: [2], processorOptions })`.
- `process(inputs, outputs, parameters)` runs on the audio rendering thread once per render quantum. Default quantum is 128 frames; `renderSizeHint` (`'default'`, `'hardware'`, or a number) lets the page request another size, and `ctx.renderQuantumSize` reports it (`0` for `'hardware'` until running; marked experimental on MDN, 2026-12). Always size loops from the arrays you get.
- Return value: `true` keeps the processor alive; returning `false` lets it be collected when no inputs are connected. A generator (no inputs) must return `true` while it should run.
- `inputs[n]` can be an empty array when nothing is connected; channel counts can change between calls with `channelCountMode: 'max'`.
- `parameters.x` has length 1 when the value is constant for the block, or quantum length when automated (a-rate): index with `p.length > 1 ? p[i] : p[0]`.
- No allocation inside `process`: preallocate `Float32Array`s in the constructor; no `map`, `slice`, spread, closures or string building per call. GC pauses on the audio thread are glitches.
- `port.postMessage` from `process` allocates (structured clone); use it sparingly (meters at 30 Hz, not per quantum) or move data through a `SharedArrayBuffer`.

## SharedArrayBuffer ring buffer
- Requires cross-origin isolation: serve the page with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`); check `self.crossOriginIsolated`.
- Layout: `Int32Array` header (read index, write index) with `Atomics.load/store`, `Float32Array` data; single producer, single consumer; capacity a power of two; never block the audio thread (no `Atomics.wait` or spin loops in `process`): on underrun output silence and count it.
- Use it for: streaming decoded audio from a worker, sending captured audio to a worker (encoders, analyzers), long parameter tables.
- Without cross-origin isolation, fall back to `postMessage` with transferable `ArrayBuffer`s in batches.

## WASM DSP
- Compile the DSP core (C++ via Emscripten, Rust via `wasm-bindgen`/`wasm-pack`, Faust to WASM) and instantiate it inside the worklet scope: pass the compiled `WebAssembly.Module` through `processorOptions` or `port` and instantiate synchronously in the processor, or fetch in the main thread and transfer bytes.
- Keep audio buffers inside WASM memory: preallocate input/output regions once, copy the 128-frame arrays in and out per call (cheap), never allocate per call on the WASM heap.
- Avoid Emscripten features that need the main thread (pthreads proxying, file system) inside the worklet.
- SIMD (`-msimd128`) is widely supported in current browsers; benchmark both builds.

## Latency and devices
- `new AudioContext({ latencyHint: 'interactive' | 'balanced' | 'playback' | seconds })`: interactive for instruments, playback for music players on mobile (saves battery and glitches less).
- Report `ctx.baseLatency` + `ctx.outputLatency` to sync visuals; schedule visuals against `ctx.getOutputTimestamp()`.
- Output device selection: `ctx.setSinkId(deviceId)` where supported (feature-detect).
- Input for music (not speech): request `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`; the defaults are tuned for calls and destroy instruments.

## Mobile Safari and iOS
- Audio unlocks only in a user gesture; the hardware mute switch silences Web Audio unless the page plays as media (behaviour varies by iOS version: test on a device).
- Calls and other apps suspend or interrupt the context: listen to `statechange` and resume on the next gesture.
- Sample rate may be 44.1 or 48 kHz depending on route (Bluetooth vs speaker); never hardcode.
- Background tabs throttle timers; the audio thread keeps running, but your look-ahead scheduler on `setTimeout` does not: schedule further ahead or move scheduling into the worklet.

## Testing
- `OfflineAudioContext(channels, length, sampleRate)` renders a graph faster than real time and deterministically: unit-test filters and worklets by rendering impulses/sines and comparing to references.
- Headless Chromium runs Web Audio and AudioWorklet; use `--autoplay-policy=no-user-gesture-required` in tests only.
- For visual meters, test the math on recorded buffers, not by screenshots.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Silence on first click (mobile) | context created outside gesture; `resume()` not awaited; iOS mute switch |
| Crackles under UI load | allocations or `postMessage` per quantum in `process`; too-low `latencyHint`; main-thread work feeding a ring buffer that underruns |
| Worklet "not defined" / addModule fails | module URL wrong or blocked by CSP (`worker-src`/`script-src`), MIME type not JS, bundler did not emit the file |
| Clicks when moving sliders | `param.value =` from input events; no `cancelScheduledValues` before ramps |
| `SharedArrayBuffer is not defined` | page not cross-origin isolated (COOP/COEP headers missing on the document) |
| Pitch wrong on some devices | code assumes 44.1 or 48 kHz; read `ctx.sampleRate` |

## Sources
- https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/renderQuantumSize
- Web Audio API specification (W3C): https://www.w3.org/TR/webaudio/ (facts)
