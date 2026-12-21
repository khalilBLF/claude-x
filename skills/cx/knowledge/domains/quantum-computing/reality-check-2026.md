# Reality check: what quantum computing can and cannot do (December 2026)

> Read when: someone asks whether quantum can speed up their problem, wants a quantum feature in a product, cites a vendor "advantage" claim, asks when RSA breaks, or needs resource estimates to decide between quantum and classical work. Verified: 2026-12-21.

## 1. The honest summary
- Today's machines are noisy and small relative to what useful fault-tolerant algorithms need: about 100-160 physical qubits per IBM chip in production families (Nighthawk r1: 120), best two-qubit-layer error per gate around 0.2% on the best IBM device in 2026 (EPLG 0.19% on `ibm_boston`), no large-scale logical qubits.
- Error correction crossed an important line: Google's 105-qubit Willow showed surface-code logical error falling as code distance grew 3 -> 5 -> 7 (suppression factor ~2.14 per step) and a distance-7 logical qubit outliving its best physical qubit. That is a scaling proof, not a useful computer.
- Advantage claims are narrowing toward physics: Google's Quantum Echoes (Oct 2025, Nature) measured an out-of-time-order correlator (OTOC) on 105-qubit Willow, reported 13,000x faster than the best classical algorithm on a top supercomputer and called "verifiable" by Google. Its molecule (NMR) experiment on 15- and 28-atom molecules is a proof of principle that matched classical NMR, not a useful chemistry result.
- No demonstrated practical speedup in 2026 for business optimisation, machine learning, databases/search, finance, or logistics. Claims of advantage are for sampling tasks or physics observables where classical methods keep catching up.
- Roadmaps to read critically: IBM plans Kookaburra (2026, first module storing and processing encoded information), Cockatoo (2027, linked modules), Starling (2029: 200 logical qubits, 100 million operations, qLDPC codes claimed ~90% less overhead than other leading codes) and Blue Jay (2,000 logical qubits, 1 billion operations). Google's next milestone is a long-lived logical qubit. Dates are plans, not deliveries.
- Credible near-term value: research in quantum simulation of physics/chemistry, error-correction research, algorithm and compiler development, education, and preparing teams and software for fault-tolerant machines.

## 2. Problem-by-problem
| Problem | Quantum algorithm | Reality in 2026 | Recommend |
|---|---|---|---|
| Factoring RSA, discrete log (ECC) | Shor | RSA-2048 estimated at < 1 million noisy qubits running < 1 week at 0.1% gate error, 1 us cycle (Gidney 2025; 2019 estimate was ~20 million qubits, ~8 hours). Hardware is orders of magnitude away | Migrate to post-quantum crypto anyway (harvest now, decrypt later) |
| Unstructured search | Grover | Quadratic only (~(pi/4) sqrt(N) oracle calls); oracle must be a reversible circuit over all data; error-correction overhead erases the gain for any realistic N for a long time | Classical indexes, hashing, SAT/ILP solvers |
| Combinatorial optimisation | QAOA, annealing, VQE-style heuristics | No proven or demonstrated advantage over good classical solvers (Gurobi/CP-SAT/heuristics) on real instances | Classical solver; quantum only as research with a baseline |
| Machine learning | Variational classifiers, quantum kernels | Small toy datasets; trainability (barren plateaus) and data loading limit it; several proposed speedups were "dequantized" by classical algorithms | Classical ML |
| Linear systems | HHL and successors | Needs efficient state preparation and only gives sampled access to the answer; dequantization results cover many low-rank cases | Classical numerics (`../numerical-gpu/MODULE.md`) |
| Chemistry/materials | VQE (near term), phase estimation (fault tolerant) | VQE on hardware limited to small active spaces that classical methods handle; strongly correlated molecules (e.g. catalysts) are the leading long-term candidate, requiring error-corrected machines | Classical (DFT, CCSD(T), DMRG) now; quantum resource estimates for planning |
| Simulating quantum dynamics | Trotterization, variational dynamics | Most credible early-advantage area; experiments at 100+ qubits exist, classical tensor-network methods frequently reproduce them | Research with careful classical comparison |
| Random numbers | Measurement | Real but solved more cheaply by certified hardware RNGs | OS CSPRNG |

## 3. Resource estimation, briefly
- A useful fault-tolerant algorithm is costed in logical qubits, T (or Toffoli) gates, and code distance; physical qubits = logical qubits x (~2 d^2 for surface code) + magic-state factories.
- Error correction needs physical error below threshold (~1% for the surface code) and in practice ~0.1% to keep overheads manageable; logical error falls roughly as (p/p_th)^((d+1)/2).
- Runtime is set by cycle time (superconducting ~1 us per round) times rounds: hours to days for chemistry and factoring instances.
- Tools: PennyLane's resource estimation (and the 2.0 beta's focus on it), Qiskit's Clifford+T pipeline (`clifford_t_pass_manager()`, gridsynth RZ synthesis since 2.4) for T-counts, Azure-style estimators. Always state the assumptions (error rate, cycle time, connectivity).

## 4. Evaluating a claim or a vendor pitch
Ask, in order:
1. What exact problem and instance size? Is it a contrived benchmark (random circuit sampling) or a task someone needs?
2. What is the best classical baseline, run by experts, on the same instance, including tensor networks, heuristics and GPUs? Who ran it?
3. Is the speedup asymptotic, constant-factor, or only against a weak baseline?
4. What happens with error mitigation overheads included (shots, randomizations, post-selection rates)?
5. Does data loading (state preparation) or readout (sampling the answer) erase the advantage?
6. Is the result reproducible, with circuits, data and code published?
Red flags: "quantum-inspired" algorithms sold as quantum, speedups against brute force, ML accuracy on tiny datasets, no error bars, "logical qubits" without the code distance and logical error rates.

## 5. Post-quantum cryptography timeline (what to tell engineers)
- Standards: FIPS 203 ML-KEM (key establishment), FIPS 204 ML-DSA and FIPS 205 SLH-DSA (signatures), published August 2024; FN-DSA (Falcon) and HQC (additional KEM) in standardisation.
- NIST IR 8547, final since 2026-10-27: quantum-vulnerable public-key algorithms (RSA, ECDH, ECDSA, ...) deprecated after 2030 and disallowed after 2035 (key establishment and signatures disallowed from 2035-12-31); high-risk systems should move earlier.
- Engineering stance: inventory crypto usage, prefer hybrid key exchange (classical + ML-KEM) where libraries and protocols support it (TLS stacks increasingly do), keep crypto agility (algorithm identifiers, versioned keys). Details: `../cryptography-engineering/tls-tokens-pqc.md`.

## 6. How to answer users
- "Can quantum make my app faster?" -> No, not in 2026; here is the classical approach, and here is what would have to change (fault-tolerant machines with thousands of logical qubits) for that answer to change.
- "I want to learn/build quantum software" -> Qiskit or PennyLane on simulators, then small hardware runs; focus on transpilation, noise and measurement statistics, which transfer to the future.
- "Is my encryption at risk?" -> Not from today's machines; long-lived secrets need a PQC migration plan now.
- Never inflate: report qubit counts with error rates, results with error bars, and advantages with baselines.

## Sources
- https://arxiv.org/abs/2505.15917 (Gidney 2025 RSA-2048 estimate)
- https://research.google/blog/making-quantum-error-correction-work/ (Willow below threshold, Lambda ~2.14)
- https://www.ibm.com/quantum/blog/whats-new-q1-2026 (EPLG 0.19% on ibm_boston)
- https://quantum.cloud.ibm.com/docs/en/guides/latest-updates (Nighthawk r1 120 qubits)
- https://csrc.nist.gov/projects/post-quantum-cryptography (FIPS 203/204/205, HQC, Falcon)
- https://quantumcomputingreport.com/nist-releases-final-ir-8547-establishing-definitive-post-quantum-cryptography-transition-timeline-and-deprecation-schedules/ (final IR 8547 dates)
- https://blog.google/technology/research/quantum-echoes-willow-verifiable-quantum-advantage/ (Quantum Echoes, 13,000x)
- https://newsroom.ibm.com/2025-06-10-IBM-Sets-the-Course-to-Build-Worlds-First-Large-Scale,-Fault-Tolerant-Quantum-Computer-at-New-IBM-Quantum-Data-Center (Starling roadmap)
- https://thequantuminsider.com/2026/12/16/xanadu-releases-pennylane-2-fault-tolerant-quantum-computing/ (PennyLane 2.0 resource estimation focus)
Facts only; prose is original.
