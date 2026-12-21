# Qiskit 2.x and IBM Quantum runtime in 2026

> Read when: migrating Qiskit 0.x/1.x code, transpiling for IBM hardware, choosing primitives (V2 vs client-side vs Executor), sessions and batches, configuring error mitigation, picking a backend or plan, or serializing circuits (QPY, OpenQASM 3). Verified: 2026-12-21 (option names read from the qiskit-ibm-runtime 0.53.0 source).

## 1. Version map
| Version | Date | What matters |
|---|---|---|
| Qiskit 1.0 | 2024 | `execute`, `BasicAer`, `qiskit.Aer`, `qiskit.test.mock` gone; device-snapshot fakes moved to `qiskit_ibm_runtime.fake_provider`; primitives V2 |
| Qiskit 2.0 | 2025 | Removed: BackendV1 and all V1 fakes (`Fake5QV1`, `Fake27QPulseV1`...; keep `GenericBackendV2`), `qiskit.pulse`, `c_if`, V1 primitives (`Sampler`, `Estimator`, `BackendSampler`, `BackendEstimator`; `BaseSamplerV1`/`BaseEstimatorV1` stay); 64-bit only |
| Qiskit 2.4 | Apr 2026 | C API wheels, Rust QPY, `gridsynth` RZ synthesis for Clifford+T, `clifford_t_pass_manager()`, Pauli-based computation gates; Linux wheels need glibc >= 2.28 |
| Qiskit 2.6 | late 2026 | Multi-IR `LoweringPassManager`, C-defined custom ops, QPY 18 default, `transpile(circuit, target)` positional; `parallel_map` multiprocessing off by default on Linux (`QISKIT_PARALLEL=TRUE` to opt in) |
| 2.6.2 / 2.6.3 | Nov / 2026-12-03 | 2.6.2: `qpy.load` security fixes. 2.6.3: wrong global phase in `TwoQubitWeylDecomposition.circuit()` for about half of 2-qubit unitaries, wrong `Clifford.from_permutation()` composition, `PauliEvolutionGate` transpile crash, `VF2Layout` qubit choice |
| runtime 0.35 | Feb 2025 | `backend.run()` removed |
| 0.41 | 2025-07-24 | Channel `ibm_quantum` (IQP Classic) removed: use `ibm_quantum_platform` or `ibm_cloud` |
| 0.47 / 0.48 | May / Jul 2026 | `Executor` + `QuantumProgram` (samplomatic); requires Qiskit >= 2.3 |
| 0.50 | Sep 2026 | Client-side `Sampler`/`Estimator`; `SamplerV2`/`EstimatorV2` deprecated; `Executor` local mode; `dry_run` on `run()` |
| 0.51 | Oct 2026 | `NoiseLearnerV3`; mocks hidden from `backends()` unless `include_mocks` |
| 0.52 | 2026-11-09 | Top-level names point to client-side classes; server-side ones in `qiskit_ibm_runtime.server_side`; per-PUB different shots/precision removed; `usage(resource_units=...)`; experimental `Calibrator` |
| 0.53 | 2026-12-18 | Python 3.10 dropped; `prepare()` on client-side primitives and NoiseLearnerV3; `FakeChicago`/`FakePhoenix` (120-qubit Nighthawk); fakes simulate `measure_2`/`reset_2` (with plain measure/reset errors); `RuntimeJobV2.calibration_id`; new account files user-only on POSIX; strict `max_time` parsing (`"1.5h"` was read as 5 h); NaN `rzz` angles rejected |

The service was renamed "IBM Quantum Compute Service" (Jul 2026); package and class names did not change.

## 2. Migration cheatsheet
| Old | Now |
|---|---|
| `execute(qc, backend, shots=n)` | `StatevectorSampler().run([qc], shots=n)` locally; `Sampler(mode=backend)` on hardware |
| `Aer.get_backend('qasm_simulator')` / `BasicAer` | `from qiskit_aer import AerSimulator`, or `StatevectorSampler` |
| `from qiskit.primitives import Sampler, Estimator` | `StatevectorSampler`, `StatevectorEstimator`, `BackendSamplerV2`, `BackendEstimatorV2` |
| `qc.x(0).c_if(cr, 1)` | `with qc.if_test((cr, 1)): qc.x(0)` |
| `qiskit.pulse` | Gone; fractional gates and specially calibrated instructions |
| `IBMQ.load_account()`, `channel="ibm_quantum"` | `QiskitRuntimeService(channel="ibm_quantum_platform")` with an API key and instance CRN |
| `backend.run(circuits)` on IBM | `Sampler(mode=backend).run([isa])` (fake backends keep `run()`) |
| `SamplerV2`/`EstimatorV2` | `from qiskit_ibm_runtime import Sampler, Estimator` (same call shape) |
| `FakeManila()` from `qiskit.providers.fake_provider` / `qiskit.test.mock` | `qiskit_ibm_runtime.fake_provider.FakeManilaV2` or `GenericBackendV2` |
| `transpile(qc, backend)` in a loop | One pass manager outside the loop, parameters bound per run |
| `EfficientSU2(...)` class | `efficient_su2(...)` function forms |
Run your own tests with `-W error::DeprecationWarning` so removals do not surprise you at the next minor release.

## 3. Transpiler practice
- Stages: init, layout, routing, translation, optimization, scheduling; `optimization_level` 0-3 picks passes per stage.
- Build once per backend: `pm = generate_preset_pass_manager(optimization_level=3, backend=backend, seed_transpiler=s)`; `pm.run([...])` takes a list.
- Layout matters most: try several seeds and keep the fewest 2-qubit gates or the lowest estimated error (product of (1 - error) from `backend.target`); set `initial_layout` from calibration for small circuits.
- Parameterized circuits: transpile with `Parameter`s unbound, pass values in the PUB.
- Dynamic circuits (mid-circuit measurement, `if_test`, `Store`) need backend support: `ibm_phoenix` (Nighthawk r2) supports them; Nighthawk r1 launched without. Dynamical decoupling is refused on circuits with control flow in the client-side primitives.
- Fractional gates (arbitrary-angle RZZ, angle in [0, pi/2]) cut depth for variational circuits: `use_fractional_gates=True` when getting the backend; out-of-range or NaN angles raise `IBMInputValueError`.

## 4. Primitives and execution
- Sampler PUB `(circuit, parameter_values?, shots?)` -> `result[i].data.<creg>.get_counts()` / `.get_bitstrings()`. Client-side: `default_shots=4096`; every PUB in a job must have the same shots.
- Estimator PUB `(circuit, observables, parameter_values?, precision?)`, broadcast -> `.data.evs`, `.data.stds`; `default_precision=0.015625` (1/64); one precision per job; ZNE adds `.data.evs_noise_factors`.
- `prepare(pubs)` (0.53) returns the `QuantumProgram` and `ExecutorOptions` that `run` would send: inspect before paying. `run(..., dry_run=True)` validates without the QPU (Flex, Premium, On-Prem plans).
- `Executor` runs samplomatic `QuantumProgram`s directly when you need control over randomization and post-processing.

| Mode | Use | Plan limits |
|---|---|---|
| Job (primitive with a backend) | One-offs | All plans |
| `Batch(backend=backend)` | Many independent jobs, best throughput | All plans |
| `Session(backend=backend, max_time=...)` | Tight iterative loops (VQE) | Not on Open Plan |
Outside a `Session`/`Batch` context primitives run in job mode. `max_time` is int seconds or `"2h 30m 40s"` tokens, below the system maximum; reaching it ends the workload and queued jobs fail.

## 5. Error mitigation (client-side Estimator options, runtime 0.53)
| Level | Defaults it sets | Cost |
|---|---|---|
| `resilience_level=0` | Nothing | 1x |
| `1` (default) | `twirling.enable_measure=True`, `resilience.measure_mitigation=True` (TREX) | Small |
| `2` | Level 1 + `twirling.enable_gates=True` + `resilience.zne_mitigation=True` | ~3x+ shots, higher variance |
Explicit fields override the level. Names:
- ZNE: `resilience.zne.amplifier` = `"gate_folding"` (default), `"gate_folding_front"`, `"gate_folding_back"`, `"pea"`; `noise_factors` default (1, 3, 5), each >= 1, more points than the extrapolator's degrees of freedom; `extrapolator` default `("exponential", "linear")`.
- PEC: `resilience.pec_mitigation=True`; PEC and PEA need `resilience.layer_noise_model`: `layers = est.find_unique_layers(pubs)`, learn them with `NoiseLearnerV3(mode=backend).run(layers)`, assign `zip(layers, result.to_pauli_lindblad_maps())`. PEC and ZNE cannot be combined; PEC overhead grows exponentially with circuit size.
- Twirling: `enable_gates`, `enable_measure`, `group` (`"pauli"` default, `"balanced_pauli"`, `"local_c1"`, `"local_pauli"`), `num_randomizations` and `shots_per_randomization` (`"auto"`), `strategy` (`"active-accum"` default).
- Dynamical decoupling: `dynamical_decoupling.enable=True`, `sequence_type` `"XX"` (default), `"XpXm"`, `"XY4"`, `scheduling_method` `"alap"`; needs a backend, not with dynamic circuits.
- Measurement mitigation is refused for projector observables: decompose into Paulis.
- Sampler has twirling and DD options but no resilience options.
Unlike the old server-side Estimator, nothing learns noise for you: plan the NoiseLearnerV3 job and its QPU time. Report raw and mitigated values with standard errors.

## 6. IBM backends and plans (Dec 2026)
- Heron (r2, r3; `ibm_boston` Heron r3 best EPLG 0.19% in Q1 2026) and Nighthawk (120-qubit square lattice; r1 `ibm_miami`, `ibm_berlin` in the EU; r2 `ibm_phoenix` Sep 2026, `ibm_chicago` Nov 2026, both Premium/Flex/Pay-As-You-Go only).
- Retired: `ibm_torino`, `ibm_brussels`, `ibm_strasbourg` (Apr 2026), `ibm_marrakesh` (Dec 2026). Never hardcode names in libraries: `service.least_busy(...)` or config.
- Default repetition delay dropped to 1 us (Sep 2026). Specially calibrated instructions (`measure_2`, `reset_2`, `measure_reset`, `measure_reset_2`, `xslow`; calibrations `slow_gates*`, `qec_experimental`) since Nov 2026, not on every QPU.
- Billing in resource units since Nov 2026: 1 RU = 1 QPU minute for standard workloads (Premium: 1 RU = 1 Value Unit). Open Plan: up to 10 minutes per 28-day rolling window, opt-in extra 180 minutes over 12 months for active users (Mar 2026); `ibm_kingston` opened to Open Plan in Apr 2026. Flex: 400+ minutes prepaid for a year.
- Record backend, job id, `calibration_id`, date, shots and options for every hardware result.

## 7. Serialization and interchange
- QPY: exact circuits; newer Qiskit reads older files, not the reverse; IBM rejects QPY < 13 (Qiskit 1.3) since Nov 2026 (error 1502); 2.6 writes 18 (`version=` for older). Load only trusted files and stay on >= 2.6.2.
- OpenQASM 3: `qiskit.qasm3.dumps(qc)`; loading needs `qiskit-qasm3-import`; OpenQASM 2 via `qiskit.qasm2.loads`. QASM between SDKs, QPY within Qiskit.
- Results: NumPy arrays/JSON plus metadata; never pickle across versions.

## Sources
- https://quantum.cloud.ibm.com/docs/en/api/qiskit/release-notes/1.0, /2.0, /2.4.md, /2.6.md
- https://pypi.org/project/qiskit-ibm-runtime/ (0.53.0 sdist: release-notes/, options_models/, executor_estimator/)
- https://quantum.cloud.ibm.com/docs/en/api/qiskit-ibm-runtime/release-notes.md
- https://quantum.cloud.ibm.com/docs/en/guides/latest-updates
- https://quantum.cloud.ibm.com/docs/guides/plans-overview
- https://quantum.cloud.ibm.com/docs/en/guides/execution-modes.md
- https://www.ibm.com/quantum/blog/whats-new-q1-2026
Facts only; prose and code are original.
