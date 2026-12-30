# TaskHub report

This report describes TaskHub's application implementation and the collector available at that stage. The [CLI integration report](../../TASKHUB_INTEGRATION_REPORT.md) records the later static traversal, assessments and offline verification.

## Architecture

`src/app.cjs` wires JSON parsing, public health, authentication, task routes and export route. `src/services/task-store.cjs` holds isolated in-memory tasks. `src/config/index.cjs` centralizes host, port and demo token; export diagnostics is deliberately read at its call site so the collector can observe its environment dependency. Server binds `127.0.0.1`. No external service, database or frontend.

## Synthetic scenarios

All six `gd-fixture-*` packages and all entries in `advisories.json` are synthetic local fixtures. Marker operations only return strings. Metadata is shaped like the existing audit-v2 demo fixture; it does not describe real vulnerabilities. Advisory targets are direct packages because the collector inspects application files, not code in `node_modules`.

| Scenario and dependency chain | Application behavior | Intended evidence assessment |
| --- | --- | --- |
| Task route → `gd-fixture-task-processing` → `gd-fixture-parser-utility` | Valid task creation calls `emitInertMarker(true)`; utility returns an inert marker. | Potentially Triggerable, conditional on an authenticated valid create request. |
| Auth middleware → `gd-fixture-auth-helper` → `gd-fixture-token-utility` | `const ENABLE_LEGACY_AUTH_DIAGNOSTICS = false` guards `emitInertMarker(true)`. Token validation still runs. | Blocked under this constant guard. |
| Export route → `gd-fixture-export-service` → `gd-fixture-format-utility` | `emitInertMarker` receives whether `TASKHUB_EXPORT_DIAGNOSTICS` equals `enabled`. | Unresolved when effective runtime configuration is unavailable. |

These are scenario expectations, not CLI-assigned verdicts. `advisories.json` includes synthetic operation criteria, but the current collector does not ingest those extra fields. `file:` direct packages depend on sibling `file:` utility packages; npm installs copies and the lockfile records both levels.

## Verification

On Windows, Node.js 26.13.1 and npm 11.18.0: `npm ci --offline --ignore-scripts --no-audit --no-fund --logs-max=0` succeeded after approved network installation populated the cache. `npm test` passed **5/5** tests: CRUD, validation, authentication, JSON/CSV export, inert operations and guards, npm and lockfile dependency chains, and actual collector observations. Collector checks verified selected direct CommonJS calls, literal true, constant-false guard, and environment-dependent argument. They did not test CLI verdict generation or transitive source analysis. No LLM request or benchmark was run.

## Collector limitations at initial TaskHub delivery

- `collectSource` follows local application imports but excludes `node_modules`. It cannot inspect the direct fixture package's call into its transitive utility or prove the entire route-to-utility chain. `collectCandidate` does observe direct application imports and calls, verified by tests.
- Current `scan --demo` creates its own bundled project and uses its own advisories and mocked replies. Normal CLI scans do not accept a local advisory file. Public npm audit cannot cover this `file:` lockfile: audit input validation excludes local resolutions. Do not confuse the bundled demo results with TaskHub results.
- The demo-only proof recognizer is restricted to a one-file bundled fixture, `display(true)`, and exact handler shapes. Normal collection supplies no positive or blocked proof and flags missing authoritative advisory conditions. Therefore TaskHub is **not currently capable of producing the three intended CLI verdicts**; do not treat observed calls as verified assessments.
- For later review, add an explicitly selected offline synthetic advisory input and a bounded, instance-verified package-source traversal that records transitive calls. Extend the evidence schema and proof gate to use explicit synthetic criteria and guards across those calls without treating static presence as reachability. Preserve unknown configuration and retain Unresolved when paths or conditions cannot be established. This requires a separately reviewed CLI integration; no CLI changes were made here.

## Commands

From `cli/demo/taskhub-api` in PowerShell:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd test
$env:TASKHUB_DEMO_TOKEN = 'taskhub-local-demo-token'
$env:TASKHUB_PORT = '3000'
npm.cmd start
```

After installing, an ordinary CLI inventory-only scan can be run from this directory with `node ../../ghostdependency.mjs scan`. It will not use `advisories.json`; registry and model calls remain disabled by default. Example API requests are in [README.md](README.md).
