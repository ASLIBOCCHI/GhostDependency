# GhostDependency

GhostDependency studies whether evidence about npm package resolution and application behavior changes dependency-advisory assessments. The project uses synthetic, inert, local JavaScript packages. It does not claim real-world vulnerability detection accuracy.

Node.js 22.8 or newer is required. The pilot uses built-in Node.js modules and needs no external npm packages for the core experiments. The CLI uses two vendored packages (acorn, semver) under `cli/vendor`.

## Research objectives

Measure how different evidence representations (text vs graph) and baselines (advisory matching, static rules) affect LLM assessments of dependency advisory applicability on a frozen synthetic benchmark.

## How GhostDependency works

The benchmark builds synthetic applications with known dependency advisory conditions. Oracles verify expected behavior. Evidence is collected from fixture source and configuration, rendered as text or graph, and assessed by a model or static rules. Results are scored against the frozen oracle labels.

## Dataset and experimental methodology

- Synthetic benchmark with 24 held-out cases in 12 family clusters.
- Four conditions: B0 (advisory match), B1 (static rules), B2 (text evidence), B3 (graph evidence).
- Offline synthetic packages, harmless public return marker.
- Frozen protocol and input manifest (SHA-256 `a84ec9f14b70399dcda59c704a61f59a3dbf63622f70acfd4702bcfd4b23bfe5`).
- Evaluation uses `zr/deepseek-v4.1-flash`, temperature 0, 2800 maximum output tokens, concurrency 2.

## Verified research findings

Evaluation-01 (synthetic, 24 cases, 192 slots):
- B0: 54.5% end-to-end correct (12/22 resolved)
- B1: 68.2% (15/22)
- B2: 84.8% (56/66)
- B3: 83.3% (55/66)
- Graph minus text: -1.5 pp, 95% bootstrap interval [-4.8, 0.0] pp
- No measured accuracy advantage for graph representation

## Installation and CLI usage

```text
npm test
node scripts/oracle.mjs development
node scripts/oracle.mjs evaluation
node scripts/run.mjs --id dev-local-01 --local-only
node scripts/analyze.mjs dev-local-01
```

CLI (offline demo):
```text
cd cli
npm install --offline --ignore-scripts --no-audit --no-fund
node ghostdependency.mjs scan --demo
```

## Offline demonstration commands

Run `node cli/ghostdependency.mjs scan --demo` from the repository root.

## Experiment reproduction instructions

Official results, datasets, scoring scripts, and essential configurations remain in the repository. Raw experimental artifacts (requests, responses, slots, and execution logs) are archived in `ghostdependency-experiment-artifacts.zip` for GitHub Releases.

To reproduce with archived artifacts:
1. Download `ghostdependency-experiment-artifacts.zip` from the GitHub Release.
2. Extract it into `experiments/` so that `experiments/runs/`, `experiments/raw-responses/`, and `experiments/logs/` are restored.
3. Run `node scripts/analyze.mjs <run-id>` for any run ID (e.g., `evaluation-01`).

Core offline commands (no archive needed):
```text
npm test
node scripts/oracle.mjs development
node scripts/oracle.mjs evaluation
node scripts/run.mjs --id dev-local-01 --local-only
node scripts/analyze.mjs dev-local-01
```

## Repository structure

- `src/`: core evaluation, evidence, LLM, representation code.
- `scripts/`: oracle, run, analyze, freeze, smoke.
- `benchmark/`, `benchmark-v2/`: synthetic datasets.
- `experiments/`: configs, logs, runs.
- `results/`: official metrics and figures.
- `cli/`: GhostDependency CLI prototype.
- `tests/`: offline tests.

## Limitations

Results are synthetic-benchmark measurements only. They establish no real-world vulnerability or exploitation capability. Fixture and oracle specifications were authored during the same project. Reviewed applications are narrow CommonJS fixtures.

## Data availability

Synthetic benchmark and results are included in `benchmark/`, `benchmark-v2/`, `experiments/`, and `results/`.

## Authors and citation

GhostDependency research project. Citation information pending publication.
