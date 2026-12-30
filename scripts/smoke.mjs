import { mkdir, readFile, writeFile } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../experiments/configs/smoke.json', import.meta.url)));
const key = process.env.ZEPHROUTER_API_KEY;
const endpoint = new URL(process.env.GHOSTDEPENDENCY_ENDPOINT || config.endpoint);
if (!key || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
  throw new Error('A key and HTTPS endpoint without embedded credentials or query are required');
}

const messages = [{ role: 'user', content: 'This is a connectivity check on synthetic data. Reply with exactly this JSON object: {"marker":"blue"}' }];
const startedAt = new Date().toISOString();
const start = performance.now();
let record;
try {
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.timeoutMs),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: config.model, messages, max_tokens: config.max_tokens, temperature: config.temperature }),
  });
  const body = (await response.text()).replaceAll(key, '[REDACTED]');
  let usage = null;
  let structured = false;
  let reportedModel = null;
  try {
    const parsed = JSON.parse(body);
    usage = parsed.usage ?? null;
    if (typeof parsed.model === 'string') reportedModel = parsed.model;
    const marker = JSON.parse(parsed.choices[0].message.content);
    structured = marker?.marker === 'blue' && Object.keys(marker).length === 1;
  } catch {
    // The raw body records what the provider returned even when validation fails.
  }
  record = { httpStatus: response.status, connected: response.ok, structured, usage, reportedModel, body };
} catch (error) {
  record = { httpStatus: null, connected: false, structured: false, usage: null, error: error.cause?.code ?? error.name };
}

const experiment = `smoke-${startedAt.replaceAll(/[^0-9]/g, '')}`;
const logs = new URL('../experiments/logs/', import.meta.url);
const raw = new URL('../experiments/raw-responses/', import.meta.url);
await Promise.all([mkdir(logs, { recursive: true }), mkdir(raw, { recursive: true })]);
const { body, ...outcome } = record;
const result = {
  experiment, startedAt, endpoint: endpoint.href, model: config.model, max_tokens: config.max_tokens,
  temperature: config.temperature, elapsedMs: Math.round(performance.now() - start), ...outcome,
};
if (body !== undefined) {
  await writeFile(new URL(`${experiment}.txt`, raw), body, { flag: 'wx' });
  result.rawResponse = `experiments/raw-responses/${experiment}.txt`;
}
await writeFile(new URL(`${experiment}.json`, logs), `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
console.log(result);
if (!result.connected || !result.structured) process.exitCode = 1;
