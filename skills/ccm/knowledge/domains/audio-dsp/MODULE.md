# Audio DSP and real-time audio

> Load when: code generates or transforms audio samples: plugins (JUCE `AudioProcessor`, `processBlock`, VST3/AU/AAX/CLAP, `nih-plug`), filters (biquad, SVF, FIR), FFT/STFT, synths, effects, meters, LUFS/true peak, Web Audio and `AudioWorkletProcessor`, WASM DSP, `scipy.signal`, `pyloudnorm`, Faust, CoreAudio/ASIO/JACK callbacks, xruns. Skip when: speech recognition, TTS or voice agents (`../speech-voice/MODULE.md`), muxing or transcoding files (`../graphics-media/ffmpeg-recipes.md`), streaming delivery (`../video-streaming/MODULE.md`), game sound triggering (`../game-dev/MODULE.md`). Pairs with: `../performance/MODULE.md`, `../systems-programming/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Which code runs on the audio callback (`processBlock`, `process()`, CoreAudio IO proc, worklet `process`) vs UI thread vs workers; every rule below is about that boundary.
2. Where `sampleRate` and block size come from (`prepareToPlay`, `ctx.sampleRate`); constructor caching; literal `44100`, `512`, `128`.
3. Sample format and layout per hop (float/int, interleaved/planar, channels, declared bus layouts).
4. Framework and licence: JUCE version (submodule/`FetchContent`), formats built, SDK paths; `nih-plug`/`cpal`; `tone`; Python `scipy`, `soundfile`, `pyloudnorm`.
5. Every allocation, lock, log, file or network call reachable from the callback: `grep -nE "new |push_back|resize|malloc|lock|mutex|DBG|printf|cout|std::string|shared_ptr" Source/PluginProcessor.cpp`.
6. Latency sources (lookahead, oversampling, FFT frames, linear phase): reported to the host?
7. State format, version field, parameter IDs (a renamed ID breaks saved sessions).
8. Test references: impulses, sweeps, known-good renders, loudness spec.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Native plugin framework | JUCE 9.0.7 (AGPLv3 or commercial; closed source needs commercial); no native CLAP target: `clap-juce-extensions` (MIT) | Rust: `nih-plug`; bare formats: VST3 SDK 3.8.1 (MIT) or CLAP 1.2.11 (MIT) |
| Plugin formats | VST3 + AU (macOS) + CLAP; AAX only with an Avid developer agreement and signing | AUv3 for iOS; LV2 for Linux hosts |
| Internal sample type | `float` (32-bit) for signal; `double` for filter coefficients, phase accumulators and long sums | all-double processing in mastering/metering code where CPU allows |
| Internal rate | Host rate, never resample inside a plugin; standalone apps 48 kHz | 44.1 kHz for music-only pipelines that deliver CD-rate masters |
| Static EQ | RBJ cookbook biquad, Transposed Direct Form II, double coefficients | linear-phase FIR when phase must not move (mastering, crossovers) |
| Modulated filter | TPT state-variable filter (Zavalishin/Simper form) | ladder/diode models for character |
| Nonlinearities | Oversample 2x-8x (JUCE `dsp::Oversampling`), polyphase IIR for live, FIR for offline | none for gentle saturation measured to alias below -90 dB |
| FFT | JUCE `dsp::FFT`, Apple vDSP, pocketfft/KissFFT/PFFFT (permissive) | FFTW only if GPL or a paid licence is acceptable |
| Browser DSP | `AudioWorkletProcessor` (+ WASM for heavy code) | native nodes (`BiquadFilterNode`, `ConvolverNode`, `DynamicsCompressorNode`) when they fit: they run optimized C++ |
| Loudness | ITU-R BS.1770 integrated LUFS with gating, true peak via oversampling (`pyloudnorm`, libebur128, ffmpeg `ebur128=peak=true`) | sample peak only for internal headroom checks |
| Targets | Streaming music -14 LUFS / below -1 dBTP (Spotify; -2 dBTP if master louder than -14); broadcast EBU R128 -23 LUFS | the delivery platform's own spec wins |
| RT safety check | Clang 20+ RealtimeSanitizer `-fsanitize=realtime` + `[[clang::nonblocking]]` on the callback | none available (MSVC): code review + pluginval |

## Rules
1. Treat the audio callback as hard real-time: no heap allocation or free, no locks or `wait`, no syscalls, file, network or console I/O, no logging, no exceptions, no unbounded loops; a single miss is an audible click.
2. Allocate everything in `prepareToPlay`/constructor for the maximum block size and channel count the host announced; resize only there.
3. Process exactly `buffer.getNumSamples()` (or the worklet's actual array length): blocks vary, can be 1 sample or 0, and are not the announced maximum. In Web Audio the render quantum is 128 by default but `renderSizeHint` can change it: read `outputs[0][0].length`.
4. Re-derive every rate-dependent coefficient in `prepareToPlay` and on sample-rate change; never compute from a literal 44100.
5. Cross the thread boundary with lock-free structures only: `std::atomic<float>` (assert `is_always_lock_free`) for scalar params, single-producer single-consumer FIFOs for events and meters, double-buffered or RCU swaps for tables and IRs, with the old object freed off the audio thread.
6. Smooth every user-facing parameter over 10-50 ms (one-pole or linear ramp per sample); jumping gains click, jumping cutoffs crackle; recompute filter coefficients per sample or per small sub-block while smoothing.
7. Enable flush-to-zero/denormals-are-zero for the callback (`juce::ScopedNoDenormals`, MXCSR FTZ/DAZ on x86, FPCR FZ on ARM); decaying IIR and reverb tails otherwise spike CPU.
8. Band-limit anything that creates harmonics: oversample waveshapers, use polyBLEP or mip-mapped wavetables for oscillators; naive saw/square alias audibly above ~1 kHz at 48 kHz.
9. Report all added latency to the host (`setLatencySamples`, CLAP `latency`), and update it only from the main thread with a restart request; unreported latency misaligns tracks.
10. Version plugin state; keep parameter IDs stable forever; restore defaults for missing fields; never block the audio thread while state loads.
11. Measure loudness with a BS.1770 meter (K-weighting, 400 ms blocks, -70 LUFS absolute and -10 LU relative gate) and peaks as true peak (4x oversampled); RMS or sample peak is not LUFS.
12. Keep DSP pure and host-independent (a class that takes `float**`, channel count, sample count) so it runs in unit tests and offline renders without a host.
13. Licences are part of the design: JUCE AGPLv3 vs commercial, FFTW GPL, ASIO SDK GPLv3 or proprietary, AAX signing, VST3 now MIT; record them before shipping.

Expert moves:
- Budget the worst block, not the average: 64 samples at 48 kHz is 1.33 ms; keep peak callback time under ~50-70% of it to survive OS jitter.
- Biquads with low cutoffs at 96-192 kHz lose precision in float: double coefficients and state, or a TPT SVF.
- Parameters arrive from automation, MIDI and UI at once: one smoothed target per parameter, read once per block.
- Linear-phase or lookahead features get a "latency" note in the UI and a host report, or users hear flams.
- Feed silence after an impulse in tests: denormal and tail bugs only show then.
- For spectral work, choose window + hop for constant overlap-add (Hann at 50% or 75% overlap) before anything else; zero-padding interpolates bins, it does not add resolution (that is `fs / N`).
- Free large objects (IRs, sample buffers) on a background thread after a pointer swap; a destructor on the audio thread is a free.

## Patterns
**JUCE processor skeleton (C++).**
```cpp
void Proc::prepareToPlay (double sr, int maxBlock) {
    spec = { sr, (juce::uint32) maxBlock, (juce::uint32) getTotalNumOutputChannels() };
    filter.prepare (spec);  gain.reset (sr, 0.02);           // 20 ms ramp
    scratch.setSize (spec.numChannels, maxBlock, false, true, true);
    setLatencySamples (oversampler.getLatencyInSamples());   // report, do not hide
}
void Proc::processBlock (juce::AudioBuffer<float>& buf, juce::MidiBuffer&) {
    juce::ScopedNoDenormals noDenormals;
    const int n = buf.getNumSamples();                        // not getBlockSize()
    gain.setTargetValue (juce::Decibels::decibelsToGain (gainDb->load()));
    for (int ch = 0; ch < buf.getNumChannels(); ++ch) {
        auto* x = buf.getWritePointer (ch);
        for (int i = 0; i < n; ++i) x[i] = filter.processSample (ch, x[i]);
    }
    gain.applyGain (buf, n);
}
```
`gainDb` is the `std::atomic<float>*` from `apvts.getRawParameterValue("gain")`, fetched once in the constructor.

**Web Audio worklet without allocation (JS).**
```js
class Drive extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'drive', defaultValue: 1, minValue: 1, maxValue: 20, automationRate: 'k-rate' }]; }
  process(inputs, outputs, p) {
    const inp = inputs[0], out = outputs[0], k = p.drive[0];
    for (let c = 0; c < out.length; c++) {
      const x = inp[c] ?? inp[0], y = out[c];
      if (!x) { y.fill(0); continue; }                // no input connected
      for (let i = 0; i < y.length; i++) y[i] = Math.tanh(k * x[i]) / Math.tanh(k);
    }
    return true;                                      // keep alive while connected
  }
}
registerProcessor('drive', Drive);
```
Main thread: `setTargetAtTime`/`linearRampToValueAtTime`, not `param.value =` in input handlers.

**Streaming filter in Python (state across chunks).**
```python
sos = scipy.signal.butter(8, 120, btype="highpass", fs=48000, output="sos")
zi = scipy.signal.sosfilt_zi(sos) * 0.0          # zero state; shape (n_sections, 2)
def on_chunk(x):                                   # called per block
    global zi
    y, zi = scipy.signal.sosfilt(sos, x, zi=zi)
    return y
```
High orders in `ba` form go unstable from coefficient rounding; `sos` does not.

**Loudness check (CLI).** `ffmpeg -nostats -i mix.wav -af ebur128=peak=true -f null -` prints integrated LUFS (I), range (LRA) and true peak in the Summary; `pyloudnorm.Meter(rate).integrated_loudness(x)` in Python.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Random clicks under load, worse with small buffers | Allocation, lock or log in the callback; priority inversion | Preallocate; atomics/FIFOs; RTSan run; remove `DBG` |
| CPU jumps to 100% seconds after audio stops | Denormals in IIR/reverb tails | `ScopedNoDenormals`/FTZ-DAZ; tiny DC offset only as last resort |
| Zipper noise when moving a knob | Parameter applied unsmoothed, or coefficients updated per block | Per-sample smoothing 10-50 ms; sub-block coefficient updates |
| Crash or garbage in some hosts only | Assumed block size equals max, or fixed 512/128 loops | Loop to actual `numSamples`/array length; test 1, 17, odd sizes |
| Wrong pitch/cutoff at 96 kHz | Coefficients from a literal 44100 or cached before `prepareToPlay` | Recompute from the host rate on every prepare |
| Harsh, metallic distortion or oscillators | Aliasing from nonlinearity or naive waveforms | Oversample; polyBLEP/wavetables; measure spectrum |
| Low-shelf hum or drift at high rates | Float biquad precision at low fc/fs | Double coefficients and state; SVF |
| Tracks flam against each other | Plugin latency not reported | `setLatencySamples`; update with host restart request |
| Sessions reopen with defaults | Parameter ID renamed or state not versioned | Stable IDs; version field; migration |
| Spectrum smeared or amplitude off | No window, bad scaling, non-COLA overlap | Hann + 50/75% overlap; scale by window sum |
| Streamed filter clicks at chunk edges | `lfilter` without carried `zi` | Carry state (`zi`) between chunks |
| Web Audio glitches on mobile | Heavy JS in `process()`, GC from allocations | Preallocate, WASM, native nodes, larger `latencyHint` |
| Master rejected or turned down a lot | Mastered to sample peak/RMS, not LUFS + true peak | BS.1770 meter, true-peak limiter at -1 dBTP |

## Security
General: `../security/MODULE.md`.
- Decoders and file loaders (WAV, FLAC, MP3, Ogg, SVG presets) parse untrusted bytes: keep JUCE and codec libraries current (JUCE 9.0.7 added hardening for malformed FLAC/MP3/Vorbis/Opus/CAF and host input), fuzz your own preset parsers.
- Preset/state blobs are input: validate sizes and ranges; never deserialize objects that run code.
- Plugins run inside the host process: a crash kills the session; no network on the audio thread; disclose network use.
- Web: `SharedArrayBuffer` ring buffers need cross-origin isolation (COOP/COEP); audit third-party scripts on such pages.
- Signing keys (notarization, AAX PACE) stay out of repo and CI logs.

## Performance
Measure: per-callback time histograms (max and p99.9, not mean), xrun counters, host CPU meters, Chrome `chrome://tracing` audio categories, Instruments Time Profiler.
- Vectorize inner loops (`FloatVectorOperations`, `xsimd`, `-O3`); no per-sample virtual calls or parameter branches.
- Update coefficients per 16-32-sample sub-block, not per-sample trig.
- Partitioned convolution for long IRs; direct FIR only for short kernels.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Plugin host compatibility | `pluginval --strictness-level 5 --validate <plugin>` (1.0.4; levels 1-10, 5 is the usual floor; `--sample-rates`, `--block-sizes`) | PASS/FAIL; no binary = NOT_RUN(unavailable) |
| CLAP conformance | `clap-validator validate <plugin.clap> --only-failed` | PASS/FAIL or NOT_RUN(unavailable) |
| RT safety | build tests with `-fsanitize=realtime`, mark the process function `[[clang::nonblocking]]`, run the render test | no reports = PASS |
| DSP correctness | offline render of impulse/sweep vs reference; `scipy.signal.sosfreqz`/`freqz` magnitude within tolerance | PASS/FAIL |
| Block-size robustness | render with block sizes 1, 17, 64, 512, 4096: outputs identical to a reference within 1e-6 | PASS/FAIL |
| Denormals | impulse then 10 s silence: callback time stays flat | PASS/FAIL |
| Loudness | `ffmpeg -i out.wav -af ebur128=peak=true -f null -` | within 0.5 LU of target, TP under limit |
| Web | `OfflineAudioContext` render in a headless test, compare buffers | PASS/FAIL or NOT_RUN(unavailable) |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"`; bug fixes via `kit/redgreen.mjs` | PASS/FAIL |
Real hosts and listening tests are NOT_RUN(unavailable) here: give the user host, buffer size and signal to try.

## Review checklist
- [ ] Callback free of allocation, locks, I/O, logging, exceptions (RTSan or reviewed line by line).
- [ ] Buffers sized in prepare; loops use the actual sample count.
- [ ] Coefficients from the host rate; recomputed on change.
- [ ] Parameters atomic and smoothed; no zipper.
- [ ] FTZ/DAZ set; silence-after-impulse test passes.
- [ ] Nonlinear stages oversampled or proven alias-free.
- [ ] Latency reported; state versioned with stable IDs.
- [ ] Loudness measured in LUFS + true peak against the platform target.
- [ ] Licences recorded (JUCE, FFT library, SDKs).

## Go deeper
- `realtime-plugins.md`: open for plugin architecture: JUCE/CLAP/VST3/AU/AAX lifecycle, threading and lock-free patterns, parameters and state, latency and tails, bypass, validation and shipping.
- `filters-fft-synthesis.md`: open for the math: biquads and SVFs, FIR design, oversampling, FFT/STFT and convolution, oscillators, dynamics and metering formulas.
- `web-audio-worklet.md`: open for browser audio: AudioWorklet lifecycle, render quantum, `SharedArrayBuffer` ring buffers, WASM DSP, latency hints, iOS/Safari quirks, offline rendering tests.

## Sources
- JUCE change list and licence: https://raw.githubusercontent.com/juce-framework/JUCE/master/CHANGE_LIST.md , https://raw.githubusercontent.com/juce-framework/JUCE/master/README.md
- VST 3.8 MIT licence, ASIO GPLv3: https://www.soundonsound.com/news/steinberg-adopt-mit-license-vst3
- CLAP changelog: https://raw.githubusercontent.com/free-audio/clap/main/ChangeLog.md
- Web Audio render quantum: https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/renderQuantumSize
- Clang RealtimeSanitizer: https://clang.llvm.org/docs/RealtimeSanitizer.html ; introduced in Clang 20: https://releases.llvm.org/20.1.0/tools/clang/docs/ReleaseNotes.html
- pluginval: https://raw.githubusercontent.com/Tracktion/pluginval/develop/README.md
- Spotify loudness: https://support.spotify.com/us/artists/article/loudness-normalization/
