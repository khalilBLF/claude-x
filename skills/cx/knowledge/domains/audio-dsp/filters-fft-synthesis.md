# Filters, FFT, synthesis and metering: the math that bites

> Read when: designing or debugging a filter (biquad, SVF, FIR, crossover), an FFT/STFT, convolution, an oscillator or synth voice, a compressor/limiter, or a meter; or when output is noisy, aliased, unstable or off by a constant.

## Filter choice
| Need | Structure | Why |
|---|---|---|
| Static EQ bands, shelves, notches | Biquad from the RBJ Audio EQ Cookbook, Transposed Direct Form II | cheap, well known; TDF2 has good float behaviour |
| Fast modulation (envelopes, LFO on cutoff) | TPT state-variable filter (trapezoidal integration, Zavalishin; Simper's SVF form) | stays stable and artefact-free under per-sample coefficient changes; gives LP/BP/HP at once |
| Steep high/low-pass (8th order) | cascade of biquads (second-order sections) | high-order direct form is numerically unstable |
| Linear phase | FIR (windowed-sinc or Parks-McClellan), FFT convolution when long | latency = (N-1)/2 samples for symmetric FIR |
| DC blocker | one-pole high-pass `y = x - x1 + R*y1`, R ≈ 0.995 at 48 kHz | remove offsets before nonlinear stages |
| Crossovers | Linkwitz-Riley (two cascaded Butterworth) | bands sum flat in magnitude |

Cookbook details that matter:
- Compute `w0 = 2*pi*f0/fs` with `fs` from the host; clamp `f0` below ~0.49 fs and Q above a small positive value; at extreme settings coefficients blow up.
- Normalize by `a0` once; store `b0..b2, a1, a2` in double.
- Bilinear transform warps frequency near Nyquist: high shelves and peaks above ~fs/4 look squeezed; use oversampling or matched designs if the top octave matters.
- Changing biquad coefficients abruptly while running can click or briefly misbehave; smooth parameters and update every few samples, or use the SVF for modulation.
- Python design: `scipy.signal.butter(..., output="sos")`, `iirfilter`, `firwin`, `remez`; check with `sosfreqz` and look at the plot before shipping numbers.

## FFT and STFT
- Bin spacing = `fs / N`; time resolution = hop size; you trade one for the other. 2048 at 48 kHz = 23.4 Hz bins, 42.7 ms frames.
- Window every frame (Hann is the default). For analysis-resynthesis pick window + hop that satisfy constant overlap-add: Hann at 50% (hop N/2) or 75% (hop N/4, also when windowing twice, analysis and synthesis, with square-root Hann or scaling).
- Amplitude scaling: divide by the window sum (`sum(w)`) for sinusoid amplitude; multiply by 2 for one-sided spectra except DC and Nyquist.
- Zero-padding interpolates the spectrum; it does not separate two close tones. Only a longer window does.
- Real FFTs (`rfft`) halve the work for real signals; plan/allocate FFT objects in prepare.
- Spectral processing latency is at least one frame; report it.
- Phase vocoder pitch/time stretch: preserve phase coherence across bins (phase locking) or you get "phasiness".

## Convolution
- Direct FIR: fine up to roughly a few hundred taps per channel at 48 kHz on desktop; beyond that use FFT convolution.
- Partitioned convolution: uniform partitions (block size = host block) for low latency; non-uniform (small head partitions, large tail partitions) for long reverbs at low CPU.
- Swap IRs with a short crossfade and build the new partitions on a worker.
- Normalize IR energy on load or users get a volume jump per IR.

## Oscillators and synthesis
- Naive saw/square/pulse alias hard; use polyBLEP (correct discontinuities with a 2-sample residual), BLEP tables, or band-limited wavetables with one table per octave and crossfading.
- Phase accumulators in double, wrapped with subtraction, not `fmod` per sample; frequency changes applied per sample (smoothed) for glide.
- Sine LFOs/oscillators: lookup table with linear interpolation, or recursive (quadrature) oscillator with periodic renormalization; `std::sin` per sample is fine on desktop for a few voices, too costly for hundreds.
- Voice management: preallocate the voice pool; voice stealing by oldest or quietest with a fast fade (1-5 ms) to avoid clicks; never allocate a voice on note-on.
- Sample playback: interpolate fractional positions (cubic Hermite or windowed sinc for quality); resample to the host rate on load (off the audio thread), not on every playback.
- Envelopes: exponential segments computed as one-pole targets; do not reset to zero on retrigger (click), start from the current level.

## Nonlinear processing
- Saturation, clipping and compression create harmonics above Nyquist that fold back. Oversample 2x-8x around the nonlinearity (upsample, process, low-pass, downsample).
- Hard clip has infinite bandwidth: prefer smooth curves (`tanh`, polynomial soft clip) or antiderivative anti-aliasing (ADAA) for static nonlinearities.
- Measure aliasing: drive a high sine (e.g. 5-10 kHz) and look for non-harmonic components in the spectrum.

## Dynamics
- Detector in dB domain, attack/release as one-pole coefficients `a = exp(-1 / (t * fs))`, gain computer with soft knee, then gain smoothing.
- Lookahead limiter: delay the signal by the lookahead, compute gain from the future peak; report the lookahead as latency.
- True-peak limiting needs oversampled peak detection; a sample-peak limiter at -1 dBFS can still produce inter-sample peaks above 0 dBTP after lossy encoding.
- Stereo linking: drive both channels from the max (or sum) detector so the image does not wander.

## Metering and loudness
| Measure | Definition |
|---|---|
| Sample peak | max abs sample |
| True peak | max of 4x (or more) oversampled signal, in dBTP |
| RMS | sqrt(mean(x^2)) over a window (VU-like ballistics need their own integration) |
| Momentary loudness | K-weighted, 400 ms window |
| Short-term loudness | K-weighted, 3 s window |
| Integrated loudness | K-weighted 400 ms blocks with 75% overlap, absolute gate -70 LUFS, relative gate -10 LU below the ungated mean |
| Loudness range (LRA) | distribution of short-term values (10th to 95th percentile after gating) |
- K-weighting = high-shelf pre-filter + high-pass RLB filter; coefficients are specified for 48 kHz and must be recalculated for other rates (libraries do this; hand-rolled meters often do not).
- Mono vs stereo: channel weights are 1.0 for L/R/C, ~1.41 for surround channels; LFE excluded.
- Normalization for delivery: measure integrated loudness, apply gain, then true-peak limit, then measure again; repeat if the limiter moved loudness.

## Numbers worth remembering
- Callback period: 32 samples @48 kHz = 0.67 ms, 64 = 1.33 ms, 128 = 2.67 ms, 256 = 5.33 ms, 512 = 10.7 ms.
- dB: amplitude `20*log10(a)`, power `10*log10(p)`; -6.02 dB = half amplitude; 24-bit dynamic range ~144 dB, float32 effectively much larger with 24-bit mantissa precision.
- Smallest normal float ≈ 1.18e-38: values below are denormals, which FTZ/DAZ flush.
- Equal-power pan/crossfade: `cos/sin` of `pi/2 * x`; linear crossfade of uncorrelated signals dips ~3 dB in the middle.

## Sources
- RBJ Audio EQ Cookbook (W3C-hosted note): https://www.w3.org/TR/audio-eq-cookbook/ (formulas as facts)
- Web Audio render quantum: https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/renderQuantumSize
- Spotify loudness notes on true peak: https://support.spotify.com/us/artists/article/loudness-normalization/
