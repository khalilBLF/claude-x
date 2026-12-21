# Quantum computing (Qiskit, Cirq, PennyLane)

> Load when: quantum circuits and programs: `qiskit`, `qiskit-ibm-runtime`, `qiskit-aer`, `cirq`, `qsim`, `stim`, `pennylane`, `catalyst`, OpenQASM (`*.qasm`), QPY files; transpilation, ISA circuits, Sampler/Estimator primitives, Executor, sessions/batches, noise models, error mitigation (TREX, ZNE, PEC, twirling, dynamical decoupling), VQE, QAOA, Grover, QFT/phase estimation, Shor, variational/quantum ML, resource estimation; "can quantum speed up X?". Skip when: post-quantum cryptography migration in apps (`../cryptography-engineering/MODULE.md`); classical optimisation, linear algebra or GPU numerics (`../numerical-gpu/MODULE.md`, `../algorithms-data-structures/MODULE.md`). Pairs with: `../numerical-gpu/MODULE.md`, `../testing/MODULE.md`, `../cryptography-engineering/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Versions: `pip show qiskit qiskit-ibm-runtime qiskit-aer cirq-core pennylane`. Current (Dec 2026): qiskit 2.6.3, qiskit-ibm-runtime 0.53.0 (Python >= 3.11), cirq 1.8.0 (Python >= 3.12, NumPy >= 2.3), pennylane 0.45.1 (NumPy >= 2). 0.x/1.x code (`execute`, `BasicAer`, `IBMQ`, `c_if`) does not import on 2.x.
2. Target: exact sim, noisy sim, fake backend, or real QPU (Heron or Nighthawk; plan: Open, Pay-As-You-Go, Flex, Premium). The plan decides sessions, dry runs and budget.
3. Size after transpilation: `isa.num_qubits`, `isa.depth()`, 2-qubit gate count. Logical counts lie.
4. What is measured: bitstrings (Sampler) or expectation values (Estimator); shots/precision; post-processing; bit order at every boundary.
5. Classical baseline: exact diagonalisation, tensor networks, heuristics, LP/MIP solvers on the same instance.
6. Credentials: `~/.qiskit/qiskit-ibm.json` or env vars; `grep -rn "channel=\|token=" .` for legacy `ibm_quantum` channels and pasted keys.

## Defaults
| Choice | Default (Dec 2026) | When to deviate |
|---|---|---|
| SDK | Qiskit 2.6 | Cirq 1.8 for Google-style devices/qsim/Stim; PennyLane 0.45.1 for differentiable/variational work (docs now `import pennylane as qp`; `qml` still works) |
| Local exact sim | `StatevectorSampler`/`StatevectorEstimator` up to ~25-30 qubits | Clifford: stabilizer (thousands of qubits); low entanglement: Aer `method="matrix_product_state"` |
| Noisy sim | Aer + noise from a `qiskit_ibm_runtime.fake_provider` V2 snapshot (FakeBoston, FakePhoenix...) | Real QPU once the circuit survives noisy sim |
| Transpile | `generate_preset_pass_manager(optimization_level=2-3, backend=backend, seed_transpiler=s).run(circuit)` once; bind parameters per run | `transpile(circuit, target)` (Target positional since 2.6) |
| IBM primitives | runtime 0.53: top-level `Sampler`/`Estimator` are the client-side Executor-based ones; server-side in `qiskit_ibm_runtime.server_side` | Pin older only with a dated migration plan |
| Execution mode | Job for one-offs; `Batch` for many independent jobs; `Session` for tight iterative loops | Open Plan cannot submit session jobs: use batch |
| Mitigation (Estimator) | `resilience_level=1` (default): measurement twirling + TREX | Level 2 adds gate twirling + ZNE gate folding, factors (1, 3, 5): ~3x+ cost; PEC/PEA need a NoiseLearnerV3 job first |
| Serialization | QPY (`qiskit.qpy`, v18 default in 2.6; IBM rejects < 13) or OpenQASM 3 | Never pickle circuits across versions |

## Rules
1. Prove the circuit on an exact simulator with asserted expectations, then on a noisy simulator, then on hardware; each step answers a different question.
2. Transpile to the backend's ISA before running on IBM primitives; for Estimator map the observable (`obs.apply_layout(isa.layout)`): hardware runs native gates on physical qubits.
3. Budget fidelity first: success ~ product of (1 - error) over gates; at 0.2-0.3% per 2-qubit gate, 500 2-qubit gates leave ~0.2-0.4 and 2,000 leave noise. Shrink depth or stop.
4. Shots set precision: SE of a probability is sqrt(p(1-p)/N), of a Pauli expectation <= 1/sqrt(N); ±0.01 needs ~10^4 shots per commuting group. The client-side Estimator's `default_precision` is 1/64 (~4,096 shots). Always report error bars.
5. Bit order: Qiskit bitstrings are little-endian (qubit 0 rightmost); Cirq and PennyLane put the first qubit/wire first (most significant). Convert explicitly at boundaries and test on a non-symmetric state.
6. Transpile parameterized circuits once and bind per iteration; re-transpiling inside an optimizer loop costs more than the quantum run and, without `seed_transpiler`, can change the layout between iterations.
7. Report a strong classical baseline on the same instance next to every quantum result; "advantage" claims without one are not acceptable output.
8. Seed simulators, `seed_transpiler` and optimizers; hardware is not reproducible, so record backend, calibration time, job ids and mitigation options.
9. Tokens live in env vars or `save_account` (run once locally; 0.53 creates the file user-only on POSIX, `chmod 600` older ones), never in source, notebooks or logs.
10. Treat removed APIs as removed: `execute`, `BasicAer`, `IBMQ`, `c_if`, `qiskit.pulse`, BackendV1 and its fakes, V1 primitives, `backend.run` on IBM Runtime, channel `ibm_quantum`; port instead of pinning.
11. Statevector memory is 16 bytes x 2^n: 30 qubits = 16 GiB, 33 = 128 GiB, 34 = 256 GiB. Check n before choosing a simulator method.
12. Say plainly what quantum does not do in 2026: no demonstrated practical speedup for business optimization, ML or databases; Grover is quadratic at best; RSA-2048 needs < 1 million noisy qubits at 0.1% error for < 1 week (Gidney 2025).

**Expert moves.**
- Optimise transpiled 2-qubit depth, not the textbook circuit: best-calibrated qubits, native 2-qubit gate, `optimization_level=3` over several `seed_transpiler` values, keep the shallowest.
- Group commuting Pauli terms so one circuit measures many observables: often 3-10x fewer shots for chemistry Hamiltonians.
- Symmetry checks and post-selection (particle number, parity) are cheap mitigation; try them before ZNE.
- Variational: problem-inspired shallow ansatz, local costs, good initialization; random deep ansatzes have vanishing gradients.
- Parameter shift costs 2 evaluations per parameter per step: on hardware prefer SPSA-style optimizers.
- Prototype utility-scale pipelines with Clifford stand-ins on stabilizer simulators before paying for QPU time.
- Before spending: `Estimator(...).prepare(pubs)` (0.53) shows the generated program and options; `dry_run=True` validates and estimates usage (Flex, Premium, On-Prem plans only).
- Open Plan budget: 10 minutes per 28-day rolling window (1 RU = 1 QPU minute since Nov 2026): one ZNE experiment can eat it.

## Patterns
**Qiskit 2.x local, exact.**
```python
from qiskit import QuantumCircuit
from qiskit.primitives import StatevectorSampler
qc = QuantumCircuit(2); qc.h(0); qc.cx(0, 1); qc.measure_all()
counts = StatevectorSampler(seed=7).run([qc], shots=4000).result()[0].data.meas.get_counts()
assert abs(counts.get("00", 0) / 4000 - 0.5) < 0.05 and set(counts) <= {"00", "11"}
```

**IBM hardware: ISA, layout-mapped observable, client-side Estimator.**
```python
from qiskit.circuit.library import efficient_su2
from qiskit.quantum_info import SparsePauliOp
from qiskit.transpiler import generate_preset_pass_manager
from qiskit_ibm_runtime import QiskitRuntimeService, Estimator   # client-side since 0.52

service = QiskitRuntimeService()                      # saved account or env config
backend = service.least_busy(operational=True, simulator=False, min_num_qubits=4)
ansatz = efficient_su2(4, reps=1)
obs = SparsePauliOp.from_list([("ZZII", 1.0), ("IIXX", 0.5)])
pm = generate_preset_pass_manager(optimization_level=3, backend=backend, seed_transpiler=11)
isa = pm.run(ansatz)
est = Estimator(mode=backend)
est.options.resilience_level = 1                      # TREX; 2 = + gate twirling + ZNE
job = est.run([(isa, obs.apply_layout(isa.layout), [[0.1] * ansatz.num_parameters])])
print(job.job_id(), job.result()[0].data.evs, job.result()[0].data.stds)
```
Code importing `SamplerV2`/`EstimatorV2` still runs (aliases of the client-side classes). Full option names: `qiskit-runtime-2026.md`.

**Cirq and PennyLane minimal shapes.**
```python
import cirq
q = cirq.LineQubit.range(2)
c = cirq.Circuit(cirq.H(q[0]), cirq.CNOT(q[0], q[1]), cirq.measure(*q, key="m"))
hist = cirq.Simulator(seed=7).run(c, repetitions=1000).histogram(key="m")   # first qubit = high bit

import pennylane as qp
@qp.qnode(qp.device("default.qubit", wires=2))
def f(theta):
    qp.RY(theta, wires=0); qp.CNOT(wires=[0, 1]); return qp.expval(qp.PauliZ(1))
grad = qp.grad(f, argnums=0)(qp.numpy.array(0.3, requires_grad=True))
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `ImportError`: `execute`, `BasicAer`, `Aer` from `qiskit`, `IBMQ` | Removed in Qiskit 1.0 | Primitives or `qiskit_aer.AerSimulator`; `QiskitRuntimeService` |
| `ImportError`: `Sampler`/`Estimator` from `qiskit.primitives` | V1 primitives removed in 2.0 | `StatevectorSampler`/`StatevectorEstimator`, `BackendSamplerV2` |
| `ImportError`: `FakeManila` from `qiskit.providers.fake_provider` / `qiskit.test.mock` | Snapshots moved in 1.0; V1 fakes gone in 2.0 | `qiskit_ibm_runtime.fake_provider` or `GenericBackendV2` |
| `AttributeError: ... c_if` | Removed in 2.0 | `with qc.if_test((clbit, 1)):` |
| Account cannot authenticate | Channel `ibm_quantum` removed (runtime 0.41, Jul 2025) | `channel="ibm_quantum_platform"`, new key, instance CRN |
| Job rejected: not ISA / unsupported instruction | Logical circuit sent | Transpile with the backend's pass manager |
| Estimator qubit mismatch or wrong values | Observable not layout-mapped | `obs.apply_layout(isa.layout)` |
| Counts look reversed | Little-endian bitstrings | Reverse or index from the right |
| Near-uniform noise on hardware | Too many 2-qubit gates for the error rates | Shrink, better layout, mitigation, or stay on sim |
| `MemoryError` in simulation | 2^n amplitudes | MPS/stabilizer, fewer qubits, cutting |
| Gradients ~0 | Barren plateau or shot noise | Shallow problem-specific ansatz, more shots, SPSA |
| `backend.run` fails on IBM Runtime | Removed in runtime 0.35 | Sampler/Estimator |
| `IBMInputValueError: All pubs must have the same number of shots` | Client-side primitives (0.52+) | One job per shots/precision value |
| `... requires a noise model` / DD error on dynamic circuits | PEC/PEA need `layer_noise_model`; DD is refused with control flow | Run NoiseLearnerV3 first; disable DD for dynamic circuits |
| Session ended hours early or late | `max_time="1.5h"` read as 5 h before 0.53 | Int seconds or whole tokens (`"1h 30m"`); upgrade |
| PennyLane `TypeError ... argnum` / unknown device `default.qubit.torch` | Removed in 0.45 / 0.39 | `argnums=`; `default.qubit` |

## Security
General app security: `../security/MODULE.md`.
- IBM API keys spend paid QPU time and read jobs: env/saved account only; revoke if committed; strip notebook outputs.
- `qpy.load` on untrusted files: upgrade to Qiskit >= 2.6.2 (unbounded recursion DoS GHSA-9g9r-qpqr-c8fr; unsafe sympy-encoded expressions in QPY < 10, possibly 10-12); load only files you produced.
- Never unpickle circuits/results from untrusted sources (code execution).
- Crypto: no quantum computer breaks RSA/ECC today, but harvest-now-decrypt-later makes migration urgent: FIPS 203/204/205; final NIST IR 8547 (Oct 2026): quantum-vulnerable public-key algorithms deprecated after 2030, disallowed after 2035. Migration: `../cryptography-engineering/tls-tokens-pqc.md`.

## Performance
- Transpilation is the CPU hotspot: run once, cache ISA circuits (QPY), batch circuit lists (`parallel_map` multiprocessing is off by default on Linux since 2.6; opt in with `QISKIT_PARALLEL=TRUE`).
- One `run([...])` with many PUBs and broadcast parameter arrays beats many small jobs.
- Aer GPU statevector (CUDA builds) for ~25-32 qubits (32 = 64 GiB at double, half with `precision="single"`); MPS for shallow 1D-like circuits; stabilizer for Clifford; Stim for QEC sampling.
- PennyLane: `lightning.qubit`/`lightning.gpu` with adjoint gradients; Catalyst `qp.qjit` for compiled hybrid loops.
- QPU time is the scarce resource: simulate, `prepare`/dry-run, then send the smallest experiment that answers the question.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Exact behaviour | pytest with `Statevector.from_instruction(qc)` / `StatevectorSampler`, tolerance 3 x sqrt(p(1-p)/N) | PASS/FAIL |
| ISA and cost | `isa.count_ops()`, `isa.depth(lambda i: i.operation.num_qubits == 2)` vs a stated budget | within budget |
| Noisy prediction | Aer + fake backend noise model vs ideal | error stated |
| Baseline | Classical solver/exact diagonalisation, same instance | side by side |
| Reproducibility | Fixed seeds; rerun gives identical sim results | PASS/FAIL |
| Hardware | Job ids, backend, date, shots, mitigation options recorded | recorded |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain quantum-computing` | no findings |
Real QPU runs need the user's account and quota: `NOT_RUN(unavailable)` unless they provide access; never spend their QPU minutes without asking.

## Review checklist
- [ ] Current APIs: no removed imports, fakes, channels or PennyLane kwargs.
- [ ] Circuits transpiled to ISA; observables layout-mapped.
- [ ] 2-qubit depth and fidelity estimate stated; shots justified by target precision.
- [ ] Bit order handled at every boundary.
- [ ] Exact-sim tests with statistical tolerances; seeds fixed.
- [ ] Classical baseline reported; claims honest about 2026 hardware.
- [ ] Tokens out of code and notebooks.
- [ ] Mitigation choices, overheads and raw vs mitigated values documented.

## Go deeper
- `qiskit-runtime-2026.md`: open for Qiskit 1.x -> 2.x migration, transpiler details, primitives history (V1 -> V2 -> client-side/Executor), exact mitigation option names and defaults, sessions/batches/plans, IBM backends in 2026, QPY and OpenQASM 3.
- `cirq-and-pennylane.md`: open for Cirq 1.8 (moments, noise, qsim, Stim, bit order, 1.8 breaks) and PennyLane 0.45 (QNodes, devices, gradients, shots, Catalyst, removals, 2.0 beta).
- `reality-check-2026.md`: open for what quantum can and cannot do in 2026, advantage claims (Willow, Quantum Echoes), roadmaps, resource estimates, vendor-claim checklist and PQC timelines.

## Sources
- https://quantum.cloud.ibm.com/docs/en/api/qiskit/release-notes/2.6.md and /2.0
- https://pypi.org/project/qiskit-ibm-runtime/ (0.53.0 sdist: release notes and options models)
- https://quantum.cloud.ibm.com/docs/guides/plans-overview
- https://quantum.cloud.ibm.com/docs/en/guides/execution-modes.md
- https://quantum.cloud.ibm.com/docs/en/guides/latest-updates
- https://www.github.com/quantumlib/Cirq/releases/tag/v1.8.0
- https://docs.pennylane.ai/en/stable/development/deprecations.html
- https://arxiv.org/abs/2505.15917
