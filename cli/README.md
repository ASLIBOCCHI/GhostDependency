# GhostDependency CLI

GhostDependency scans one existing npm project for known advisory candidates, collects bounded static evidence and reports what can be concluded from that evidence. This post-experiment prototype is separate from the research benchmark.

## Install and run

Use Node.js 22.8 or later with npm. Run the following from the GhostDependency repository root in Windows PowerShell. The CLI has two small vendored dependencies, Acorn 8.14.0 (MIT) and npm's semver 7.8.5 (ISC). Their archives include the licenses and the CLI lockfile pins their integrity. They are installed offline.

```powershell
npm.cmd --prefix cli ci --offline --ignore-scripts --no-audit --no-fund
node cli/ghostdependency.mjs scan --demo
```

To install the `ghostdependency` command for this checkout, link the local directory, keeping the repository available so the CLI can reuse the shared assessment modules.

```powershell
npm.cmd install --global --offline --ignore-scripts --no-audit --no-fund (Resolve-Path .\cli).Path
ghostdependency.cmd scan --demo
```

In other shells, use `npm` and `ghostdependency`. You can also run `node /path/to/GhostDependency/cli/ghostdependency.mjs scan` from any supported npm project root. TaskHub is an optional demonstration project.

## Scan a project

Run from the root of the project to scan. A plain scan reads `package.json`, a version 2 or 3 `package-lock.json` and the installed dependency tree. Registry and model-provider calls are disabled by default.

```powershell
ghostdependency.cmd scan
ghostdependency.cmd scan --allow-registry
ghostdependency.cmd scan --allow-registry --allow-model --max-assessments 5
```

| Option or environment variable | Purpose |
| --- | --- |
| `--allow-registry` | Consent to send npm package names, versions and dependency relations from a temporary, sanitized lockfile mirror to the public npm registry. The CLI uses read-only `npm audit --json`. |
| `--allow-model` | Separate consent to send minimized evidence from eligible candidates to the configured chat-completions endpoint. This can incur provider charges. |
| `GHOSTDEPENDENCY_ENDPOINT`, `GHOSTDEPENDENCY_MODEL`, `ZEPHROUTER_API_KEY` | HTTPS chat-completions endpoint, one model ID and the existing provider credential. Supply the key through the environment or an approved secret manager. |
| `--max-assessments N` | Maximum model requests per scan, from 1 to 25. Defaults to 10. Each eligible candidate receives at most one request, with an 800-token output cap and a 25-second timeout. |
| `--report PATH` | Write JSON to a new file outside the scanned project. The parent directory must exist. With no path, the CLI prints the location of the report in a private temporary directory. |
| `--demo` | Use the bundled inert fixture, synthetic advisories and mocked replies. This mode runs offline and rejects both network flags. |
| `--synthetic-advisories FILE` | Read a project-relative JSON file explicitly labeled synthetic. Uses static evidence rules by default and disables public npm audit. |
| `--mock-model` | With local synthetic advisories, exercise the response validation pipeline with offline mocked replies. Use `--allow-model` instead to opt in to ZephRouter, capped at three requests for local synthetic scans. |

The normal exit status is 0 when a report is written, including when findings or unavailable coverage appear in that report. Usage, invalid project inputs and report write errors exit with status 1. `GHOSTDEPENDENCY_NPM_CLI` can point to an absolute trusted `npm-cli.js` path outside the scanned project if npm is installed in a nonstandard location.

## Read the output

- **Potentially Triggerable** requires a supported path to the affected operation under stated conditions. **Blocked** requires affirmative evidence that a stated condition prevents it. **Unresolved** records missing evidence, ambiguity, or a separate execution problem.
- The JSON keeps advisory coverage, installed and locked versions, dependency paths, evidence IDs, source line numbers, assessment label and execution status distinct. Empty successful coverage means npm returned no candidates for its covered inventory.
- The source collector parses JavaScript without running it. It records supported static imports, simple binding calls, local file and line references, literal guards and the presence of environment-dependent conditions. It sends structured facts and source line numbers to the model. It omits raw source, arbitrary string literals, environment values, file paths and package scripts from that payload.
- The CLI verifies selected instances for supported CommonJS bindings. ESM binding sightings, dynamic loads, aliases, uncertain installations, generated code and runtime configuration can leave the result Unresolved. Public npm audit uses the normal candidate pipeline. It retains Unresolved when the advisory lacks a verified affected operation and decisive application conditions.

## Scan with local synthetic advisories

Run from any compatible project root. The synthetic [input format](TASKHUB_INTEGRATION_REPORT.md#synthetic-advisory-format) names a package, version range, operation and boolean argument criterion, with an optional forwarding target. The scanner can trace supported CommonJS wrapper calls into installed dependencies and record which copies were selected. Coverage is labeled synthetic and the registry stays disabled. Static rules, mock responses and consented provider responses are labeled separately in the report.

```powershell
ghostdependency.cmd scan --synthetic-advisories advisories.json
ghostdependency.cmd scan --synthetic-advisories advisories.json --mock-model
ghostdependency.cmd scan --synthetic-advisories advisories.json --allow-model --max-assessments 3
```

Run `npm.cmd --prefix cli test` from the repository root for focused offline tests. See the [demo guide](DEMO_GUIDE.md) for recording and the [implementation report](IMPLEMENTATION_REPORT.md) for scope and verification.
