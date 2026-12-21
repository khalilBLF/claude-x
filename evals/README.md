# Plugin evals for Claude Code Max

Sixteen cases for `claude plugin eval`. Twelve must fire the skill and are graded on the outcome (Arabic build plan with an
executable contract, feature in an existing repo, stubborn bug fixed at the root, read-only audit, honest verdict with no
tests, resuming from HANDOFF.md, fixing an Arabic RTL layout, ESP32 firmware fixed non-blocking and wrap-safe with an honest
hardware verdict, a bug fix proven red before and green after, a payment webhook made idempotent with proof, weak tests strengthened
until the mutants on the changed lines die, a pre-launch audit that the domain probes point at two money bugs). Three near-misses must not fire it (concept question, CSS tweak, one-liner). One measures
the secret guard. Each case runs with and without the plugin, so Δ is what ULTRON adds.

Run from the plugin root (the build output of scripts/build-plugin.mjs), with your normal Claude Code login:

    claude plugin eval . --scaffold --trust-plugin --allow-tools Bash Write Edit --runs 3 -j 2

`--scaffold` runs the cases' fixture scripts (they only write small files and a git repo in the temporary workspace).
Cost: about cases × runs × 2 agent runs plus judge calls; use `--case 'concept-*'` or `--tag trigger` to run a subset,
and `--max-cost-usd` to cap spending. Results land in evals/results/<time>/report.html (git-ignore it).

Granting Bash requires Claude Code's sandbox on the machine (macOS Seatbelt, or bubblewrap on Linux); without it the runner refuses Bash cases instead of running them unconfined. On such a machine, drop `Bash` from `--allow-tools`: trigger and near-miss cases still run, outcome cases that need the gate are then refused.
