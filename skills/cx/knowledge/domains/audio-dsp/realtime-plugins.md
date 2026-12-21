# Real-time plugins: JUCE, CLAP, VST3, AU, AAX

> Read when: building or fixing an audio plugin or a native real-time audio app: lifecycle and threads, parameters and automation, state save/restore, latency and tails, bypass, lock-free communication with the UI, format choice and licences, validation in CI.

## Threads you must name
| Thread | Runs | May |
|---|---|---|
| Audio (host callback) | `processBlock`, CLAP `process`, VST3 `process`, AU render | read atomics, pop/push SPSC FIFOs, touch preallocated memory |
| Main / message | constructor, `prepareToPlay` (usually), editor, state save/restore, `setLatencySamples` | allocate, lock, log, load files |
| Background workers | IR/sample loading, analysis, network (licence checks) | anything, then hand results over lock-free |
Hosts may call `processBlock` from different threads over time and may call `prepareToPlay` repeatedly (sample-rate or buffer change, offline bounce). Do not assume one audio thread id, and do not assume `prepareToPlay` runs once.

## Lifecycle traps
- Offline bounce/render: hosts may run faster than real time, with different block sizes and `isNonRealtime() == true`. Higher-quality modes (more oversampling) are fine there, but output must stay consistent with the real-time path unless the user chose otherwise.
- Block sizes: 0-sample calls happen (parameter flush); sizes that are not a power of two and change call to call happen (FL Studio is a well-known case; hosts also split blocks at automation points). Sub-block your processing internally to a fixed max if an algorithm needs it.
- Channel layouts: implement `isBusesLayoutSupported` honestly; mono-in/stereo-out and sidechain buses are where hosts crash plugins that assume symmetry.
- `releaseResources` may never be called before destruction; destructors must cope.
- Editor open/close is frequent; the editor must not own DSP state. The processor outlives every editor.

## Parameters
- JUCE: `AudioProcessorValueTreeState` (APVTS) with `ParameterID { "cutoff", 1 }` (the version hint matters for AU/VST3 ordering); fetch `getRawParameterValue` pointers once, read `load()` once per block.
- Normalized vs plain: hosts automate 0..1; map with a `NormalisableRange` with skew for frequency (log-like) and dB parameters. Wrong skew = unusable automation.
- Smoothing: `juce::SmoothedValue<float, ValueSmoothingTypes::Multiplicative>` for frequencies and gains in linear domain, `Linear` for mix amounts; reset to current value in `prepareToPlay` to avoid a ramp from zero on load.
- Never call `setValueNotifyingHost` from the audio thread except for genuine output parameters, and never in a tight loop.
- CLAP: parameters change through input events in `process` (sample-accurate); apply them at their sample offsets instead of once per block when modulation matters. CLAP also defines per-voice modulation: honour it only if you declare the extension.
- Parameter count and IDs are part of your public API: adding is fine, removing or renaming breaks sessions and host automation lanes.

## Lock-free communication
| Need | Structure | Notes |
|---|---|---|
| Scalar parameter | `std::atomic<float>` | `static_assert(std::atomic<float>::is_always_lock_free)` |
| UI → audio events (note, reset) | SPSC FIFO (`juce::AbstractFifo` + array, or a fixed ring) | bounded; drop or coalesce on overflow, never block |
| Audio → UI meters/scopes | SPSC FIFO or atomic peak with `max` exchange; UI reads at 30-60 Hz | never `repaint()` from audio |
| Swap large data (IR, wavetable, sample) | build on a worker, publish pointer with `atomic` exchange; old pointer queued back to a worker for deletion | the audio thread must never run a destructor of large data |
| Shared ownership | avoid `std::shared_ptr` copies on the audio thread (atomic refcount + possible free) | if unavoidable, keep a second owner alive elsewhere |
`try_lock` is not real-time safe either on all platforms when contended; prefer designs with no lock at all.

## Latency, tails, bypass
- Latency = lookahead + oversampling filter delay + block-based FFT delay (`N - hop` or `N` depending on design). Report in samples; recompute when oversampling factor or sample rate changes, then request a host restart (JUCE `setLatencySamples` from the main thread; hosts apply it on the next prepare/restart).
- Tail: `getTailLengthSeconds` for reverbs/delays so hosts keep calling you after input stops (and so offline bounces are not cut).
- Bypass: expose a host bypass parameter (`getBypassParameter`); while bypassed, still delay the dry signal by the reported latency so toggling does not shift time; crossfade 5-20 ms on toggle to avoid clicks.
- Dry/wet with latency: delay the dry path by the wet path's latency or you get comb filtering.

## State
- Save: parameters + non-parameter state (selected IR file path, UI size) with a `version` attribute; XML or binary via `copyXmlToBinary`. Restore: parse on the main thread, validate, apply through parameters; missing keys get defaults.
- Store file references relative to a known folder and keep a fallback; sessions move between machines.
- Test: save, reload in a fresh instance, compare every parameter and a rendered buffer.

## Formats and licences (verify before release)
| Format / SDK | Licence or gate (checked 2026-12) | Notes |
|---|---|---|
| JUCE 9 | AGPLv3 or commercial JUCE licence | closed-source distribution needs the commercial licence |
| VST3 SDK 3.8 (3.8.1 latest tag) | MIT (announced 2025-10) | VST 3.8 adds MIT licensing and MIDI 2.0-related interfaces |
| ASIO SDK | GPLv3 or proprietary licence from Steinberg | JUCE 8.0.13 started bundling the ASIO SDK |
| CLAP | MIT, 1.2.11 current | JUCE's CHANGE_LIST through 9.0.7 lists no native CLAP target: use `clap-juce-extensions` (MIT; its README covers JUCE 6-8, so build and validate it against JUCE 9 before committing) |
| AAX | Avid developer agreement; bundled AAX SDK 2.10 in JUCE 9.0.6 | shipping builds need PACE signing |
| AU / AUv3 | Apple platforms | AUv3 required on iOS; sandboxed (no arbitrary file access) |
| Rust `nih-plug` | ISC framework, VST3/CLAP export | its VST3 bindings historically carried GPL terms: recheck now that the VST3 SDK is MIT |

## Native app audio (no host)
- Open the device at its native rate and smallest stable buffer; ask the OS for real-time priority (JUCE does this; with raw APIs use CoreAudio's IO thread, Windows MMCSS "Pro Audio", Linux `SCHED_FIFO` via rtkit/PipeWire).
- On macOS, join the device's audio workgroup for your own worker threads that feed the callback, or they get scheduled as ordinary threads.
- Linux: PipeWire is the default server on current distributions; JACK clients run through PipeWire's JACK compatibility.
- Xrun counters exist in most APIs: log them (off the audio thread) and expose them in a diagnostics panel.

## Validation and CI
- `pluginval --strictness-level 5 --validate build/MyPlug.vst3` (level 1-10; higher levels add parameter fuzzing and repeated state restoration; `--sample-rates 44100 48000 96000 --block-sizes 1 64 512 4096`). pluginval is GPLv3: run it as a tool, do not link it.
- `clap-validator validate path/to/Plug.clap --only-failed` for CLAP builds (`clap-validator list tests`; rerun one with `--in-process --include <test>`; `--trace` writes Perfetto traces); Steinberg's `validator` from the VST3 SDK for VST3; `auval -v aufx Xmpl Manu` on macOS for AU (type, subtype and manufacturer codes).
- RTSan (Clang 20+): a test target compiled with `-fsanitize=realtime`, the processor's process function marked `[[clang::nonblocking]]`, run a render; any `malloc`, `free` or mutex in that context reports with a stack. `RTSAN_OPTIONS=halt_on_error=false` collects every violation in one run (default stops at the first); `suppressions=<file>` with `function-name-matches`/`call-stack-contains` entries silences audited third-party calls; mark your own unsafe helpers `[[clang::blocking]]` so calls from the callback are reported; `__rtsan::ScopedDisabler` only for audited code. Pair it with Clang's compile-time function-effect checks of `nonblocking`/`nonallocating`, which catch paths a test render never reaches.
- pluginval: 1.0.4 is the latest stable tag (2.0 is in beta); pin the version in CI.
- Golden renders: process fixed input with fixed parameters, compare against stored output with a tolerance (1e-6 for float paths); rerun across block sizes.
- CI on macOS needs notarization only for release artifacts; keep signing identities in the CI secret store.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Crash on load in one host | buses layout support; 0-sample block; editor created before prepare |
| Automation jumps or stair-steps | smoothing reset; parameter read per sample vs per block; CLAP event offsets ignored |
| Plugin silent after sample-rate change | buffers not re-prepared; latency/oversampler not reset; NaN in filter state (reset on prepare) |
| NaN/Inf spreading through a session | unstable filter at extreme settings; division by zero in normalization; add `jassert(std::isfinite)` in debug and clamp coefficients |
| Different sound offline vs real time | quality switch on `isNonRealtime`; time-based code using wall clock instead of sample count |

## Sources
- https://raw.githubusercontent.com/juce-framework/JUCE/master/CHANGE_LIST.md
- https://forum.juce.com/t/juce-8-0-13-released/68851
- https://www.soundonsound.com/news/steinberg-adopt-mit-license-vst3
- https://raw.githubusercontent.com/free-audio/clap/main/ChangeLog.md
- https://raw.githubusercontent.com/Tracktion/pluginval/develop/README.md
- https://clang.llvm.org/docs/RealtimeSanitizer.html ; Clang 20.1.0 release notes (RTSan introduced): https://releases.llvm.org/20.1.0/tools/clang/docs/ReleaseNotes.html
- clap-validator README: https://github.com/free-audio/clap-validator ; clap-juce-extensions README (MIT): https://github.com/free-audio/clap-juce-extensions
