# TaskHub API

Local-only Express task API for GhostDependency. All `gd-fixture-*` packages and advisories are **synthetic and inert**; they are not real vulnerabilities. Data is in memory and disappears when the process stops. This is not production authentication or a production service.

## Install and run

From this directory, with Node.js 22.8+ and npm:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd test
$env:TASKHUB_DEMO_TOKEN = 'taskhub-local-demo-token'
npm.cmd start
```

The lockfile pins Express and local package relationships. Installation needs npm registry access unless its cache is populated. `.npmrc` sets `install-links=true`, so local packages are installed as copies rather than links. Use `npm` instead of `npm.cmd` on other platforms.

Server binds only to `127.0.0.1`; default port is `3000`. Set `TASKHUB_PORT` and `TASKHUB_DEMO_TOKEN` as environment variables before startup. The token defaults to `taskhub-local-demo-token` and is **demo-only**, not a secret suitable for deployment. `.env.example` documents variables; the app does not automatically load `.env` files. `TASKHUB_EXPORT_DIAGNOSTICS=enabled` enables an inert export marker; any other or missing value disables it. The collector does not read its effective runtime value.

## Requests

All `/api/tasks` routes require `Authorization: Bearer <demo token>`; `/health` is public. PowerShell example, in a second terminal:

```powershell
$base = 'http://127.0.0.1:3000'
$headers = @{ Authorization = 'Bearer taskhub-local-demo-token' }
Invoke-RestMethod "$base/health"
$task = (Invoke-RestMethod "$base/api/tasks" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"title":"Plan release","description":"Review tasks"}').task
Invoke-RestMethod "$base/api/tasks" -Headers $headers
Invoke-RestMethod "$base/api/tasks/$($task.id)" -Method Patch -Headers $headers -ContentType 'application/json' -Body '{"status":"done"}'
Invoke-RestMethod "$base/api/tasks/export?format=json" -Headers $headers
Invoke-RestMethod "$base/api/tasks/export?format=csv" -Headers $headers
Invoke-WebRequest "$base/api/tasks/$($task.id)" -Method Delete -Headers $headers
```

`GET /api/tasks/:id` retrieves one task. Create accepts `title` (required, max 120 characters), `description` (optional, max 1000), and `status` (`todo`, `in_progress`, `done`); PATCH accepts any nonempty subset. Unknown fields are rejected. Exports contain task IDs, titles, descriptions in JSON, or IDs, titles and statuses in CSV.

See [TASKHUB_REPORT.md](TASKHUB_REPORT.md) for the application tests and [the integration guide](../../DEMO_GUIDE.md#taskhub-recording) for CLI commands. From this directory, run `node ../../ghostdependency.mjs scan --synthetic-advisories advisories.json` to use the fixture advisories with static assessment. Add `--mock-model` for the offline model demonstration.
