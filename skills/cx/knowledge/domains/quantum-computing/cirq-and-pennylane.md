# Cirq and PennyLane: idioms and traps

> Read when: the code uses Cirq (`cirq`, `cirq-google`, `qsimcirq`, `stim`) or PennyLane (`pennylane`, `catalyst`, lightning devices, plugins), or you are porting circuits between them and Qiskit. Verified: 2026-12-21.

## 1. Cirq (1.8.0, Dec 2026)
Versions: 1.7.0 (2026-06-29: Python 3.14 support, NumPy >= 2.1, `CY`/`CCY` gates, `LATEST` insertion strategy, light-cone filter transformer, `cirq.symbol`); 1.8.0 (2026-12-15 on PyPI: Python >= 3.12, NumPy ~= 2.3).

1.8 changes that break or surprise:
| Change | Do |
|---|---|
| `ParamResolver` no longer parses string keys/values as SymPy expressions; strings are symbol names | Pass `sympy` expressions (`sympy.Symbol("a") * 2`), not `"2*a"` strings |
| Default JSON output is compact | Do not diff old pretty-printed fixtures byte for byte; compare loaded objects |
| `cirq.contrib` dependencies are an extra | `pip install "cirq[contrib]"` for QASM import, quantikz and friends |
| `cirq-web` deprecated (1.8.0 is its last release); `cirq.contrib.qcircuit` -> `quantikz`; `CircuitDag`/`Unique` -> `circuitdag` submodule | Move off before the next minor |
| `cirq-google` `Engine.run`/`EngineProcessor.run` deprecated; `Willow105` device added | Follow the deprecation messages in the Google Engine API |
| Hardening against malicious JSON, protobuf and diagram labels | Still load `cirq.read_json` only from trusted sources |
New: `PauliRotationGate`, mixture form of `PhaseDampingChannel`, experimental Cirq 2.0 groundwork (FTQC, dynamic-circuit expressions): do not build on experimental APIs.

Model:
- Qubits: `cirq.LineQubit.range(n)` for abstract work, `cirq.GridQubit(r, c)` for grid hardware. A `Circuit` is a list of `Moment`s (operations on disjoint qubits at the same time).
- `circuit.append(op)` uses `EARLIEST`; when timing/scheduling matters, build `Moment`s explicitly or use `LATEST` (1.7+).
- Measurement keys must be unique per measurement group: `cirq.measure(*qs, key="m")`.

Simulation:
| Need | Tool |
|---|---|
| Bitstrings | `cirq.Simulator(seed=...).run(circuit, repetitions=N)` -> `result.histogram(key="m")` or `result.measurements["m"]` (N x qubits) |
| State vector | `cirq.Simulator().simulate(circuit).final_state_vector` (no measurements) |
| Noise | `circuit.with_noise(cirq.depolarize(p))`; `cirq.DensityMatrixSimulator` (memory 4^n) |
| 25-35 qubits fast | `qsimcirq.QSimSimulator` (C++/GPU; qsimcirq 0.22) |
| QEC and Clifford at scale | Stim 1.16 (May 2026): detector sampling at millions of shots, decode with PyMatching or similar |

Sweeps: gates take `sympy.Symbol("theta")`; `simulator.run_sweep(circuit, params=cirq.Linspace("theta", 0, 3.14, 20), repetitions=N)`; never rebuild the circuit per value.

Bit order: in `histogram` integers and state vectors the first qubit is the most significant bit (big-endian). Qiskit is the opposite. Convert with an explicit function and test on a non-symmetric state (X on qubit 0 only).

Compiling: `cirq.optimize_for_target_gateset(circuit, gateset=cirq.CZTargetGateset())` (or the sqrt-iSWAP gate set for Google devices), then count 2-qubit operations. Google hardware is restricted to approved users: plan for simulation.

Interchange: `circuit.to_qasm()` (OpenQASM 2) and `cirq.contrib.qasm_import.circuit_from_qasm`; test round trips, decompositions can change global phase.

## 2. PennyLane (0.45.1; 2.0 open beta Dec 2026)
Current docs and demos write `import pennylane as qp` (`qml` still works; probes accept both).
- A device plus a quantum function under `@qp.qnode(dev)` returning `qp.expval`, `qp.var`, `qp.probs`, `qp.sample`, `qp.counts` or `qp.state()`.
- QNodes are differentiable in autograd (`pennylane.numpy`), JAX or PyTorch; the interface is inferred from inputs. TensorFlow support is deprecated (since 0.43).

Devices:
| Device | Use |
|---|---|
| `default.qubit` | Reference simulator, backprop; the old `default.qubit.autograd/torch/tf/jax` were removed in 0.39 |
| `lightning.qubit` / `lightning.gpu` / `lightning.kokkos` | C++/GPU simulators, adjoint gradients (Lightning 0.45) |
| `default.mixed` | Density matrices, noise channels |
| Plugins (`pennylane-qiskit`, `pennylane-cirq`, vendors) | Other simulators and hardware |

Gradients (`diff_method`):
| Method | When | Cost |
|---|---|---|
| `backprop` | Simulators, small/medium circuits | One forward + backward, memory heavy |
| `adjoint` | Lightning, many parameters | ~1 extra simulation, low memory |
| `parameter-shift` | Hardware or finite shots | 2 evaluations per parameter (more for some gates) |
| `finite-diff` | Last resort | Noisy, step-size sensitive |
With finite shots gradients are noisy: enough shots or stochastic optimizers.

Shots (0.43+): `qp.device(..., shots=N)` is deprecated, and passing `shots=` when calling a QNode is deprecated; set shots on the QNode (`@qp.qnode(dev, shots=1000)`) or with the `qp.set_shots` transform. Set shots explicitly for anything compared with hardware.

Removals that break older code:
| Removed in | What | Now |
|---|---|---|
| 0.45 | `argnum=` in `grad`/`jacobian`/`jvp`/`vjp` | `argnums=` |
| 0.45 | `custom_decomps=` on `qp.device`; functions in `decompose(gate_set=...)` | Registered decomposition rules (`pennylane.decomposition`); functions go to `stopping_condition` |
| 0.45 | NumPy 1.x | NumPy >= 2.0 |
| 0.44 | `qml.qnn.cost.SquaredErrorLoss`, QNode `add_transform`, `level=None`, `QuantumScript.to_openqasm` | Current transforms API |
| 0.42 | `qnn.KerasLayer` | Torch or JAX models |
| 0.39 | `default.qubit.autograd/torch/tf/jax/legacy` | `default.qubit` |
Due in 0.46: `QNode.transform_program` -> `compile_pipeline`, `get_transform_program()` -> `get_compile_pipeline()`, `transforms.create_expand_fn` -> `transforms.decompose`, `id=` keyword arguments, `hadamard_grad` without `aux_wire`.

Catalyst (`qp.qjit`, Catalyst 0.15 with 0.45): compiles hybrid loops; control flow inside `qjit` uses `qp.for_loop`, `qp.while_loop`, `qp.cond` or must be traceable; `specs(level=...)` shows pass-by-pass resources.

PennyLane 2.0 (open beta, 2026-12-16; docs v2.0.0b1): a separate opt-in package for designing, estimating and compiling fault-tolerant programs, with Backline integration for real-time decoders on GPUs/FPGAs. 0.45.1 stays supported through the beta; migration plans are still to come. Keep coursework and production on 0.45.1, pinned.

Traps:
- Trainable parameters must be `pennylane.numpy` arrays with `requires_grad=True` under autograd; plain NumPy arrays are constants.
- `qp.probs` orders outcomes by device wire order (first wire most significant).
- Template weight shapes: `qp.StronglyEntanglingLayers.shape(n_layers, n_wires)`; mismatches can broadcast silently.
- A variational classifier that matches logistic regression on a toy dataset is not evidence of advantage.

## 3. Porting between SDKs
| Concept | Qiskit | Cirq | PennyLane |
|---|---|---|---|
| Bit order | qubit 0 rightmost | first qubit leftmost | first wire leftmost |
| Parameter | `Parameter("t")` | `sympy.Symbol("t")` | Python float/array argument |
| Expectation | Estimator PUB with `SparsePauliOp` | `cirq.PauliSum` + simulator | `qp.expval(qp.PauliZ(0) @ qp.PauliZ(1))` |
| Controlled ops | `.control()`, `if_test` | `.controlled()`, `ClassicallyControlledOperation` | `qp.ctrl`, `qp.cond` |
| Interchange | QPY, OpenQASM 2/3 | OpenQASM 2 | `qp.from_qiskit` via the plugin |
Port with a test: same circuit and parameters, compare exact states or probabilities after fixing bit order and global phase.

## Sources
- https://www.github.com/quantumlib/Cirq/releases/tag/v1.8.0
- https://newreleases.io/project/github/quantumlib/Cirq/release/v1.7.0
- https://pypi.org/project/cirq-core/ (1.7.0 and 1.8.0 metadata)
- https://docs.pennylane.ai/en/stable/development/deprecations.html
- https://www.pennylane.ai/blog/2026/05/pennylane-release-0.45
- https://thequantuminsider.com/2026/12/16/xanadu-releases-pennylane-2-fault-tolerant-quantum-computing/
Facts only; prose and code are original.
