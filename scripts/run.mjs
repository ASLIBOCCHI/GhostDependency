import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { cases, materialize } from '../benchmark/fixtures/materialize.mjs';
import { advisoryMatching, staticAssessment } from '../src/baselines/rules.mjs';
import { collect } from '../src/evidence/collect.mjs';
import { optionalJson, useManifest, withRunLock } from '../src/evaluation/checkpoint.mjs';
import { checkFreeze, digest, evidenceFingerprints, fingerprints } from '../src/evaluation/freeze.mjs';
import { at, readJson, writeJson } from '../src/files.mjs';
import { provider, validateConfig } from '../src/llm/provider.mjs';
import { classifyResponse } from '../src/llm/response.mjs';
import { equivalentRepresentations } from '../src/representations/render.mjs';

const { values: args } = parseArgs({ options: {
  config: { type: 'string', default: 'experiments/configs/development.json' },
  id: { type: 'string' },
  'local-only': { type: 'boolean' },
  cases: { type: 'string' },
} });
assert.match(args.id ?? '', /^[a-z\d][a-z\d-]{1,63}$/);
const config = validateConfig(await readJson(at(args.config)));
if (config.split === 'development' && process.env.GHOSTDEPENDENCY_ENDPOINT) {
  config.endpoint = process.env.GHOSTDEPENDENCY_ENDPOINT;
  validateConfig(config);
}
let freeze = null;
if (config.split === 'evaluation') {
  assert.deepEqual(config, await readJson(at('experiments/configs/evaluation.json')), 'Only the frozen evaluation config is accepted');
  assert.ok(!args.cases && !args['local-only'], 'The frozen evaluation run requires all cases and conditions');
  freeze = await checkFreeze(args.id, cases('evaluation').length * 2 * config.repetitions, config.maxAttempts);
}
const allCases = cases(config.split);
const selected = args.cases ? args.cases.split(',') : allCases.map(({ id }) => id);
assert.equal(new Set(selected).size, selected.length);
const specs = selected.map((id) => {
  const spec = allCases.find((item) => item.id === id);
  assert.ok(spec, `Case ${id} is not found in ${config.split}`);
  return spec;
});
const localOnly = Boolean(args['local-only']);
const prompt = (await readFile(at('prompts/assessment.txt'), 'utf8')).trim();
const directory = at('experiments/runs', args.id);

await withRunLock(directory, async () => {
  const plan = [];
  for (const spec of specs) {
    const { id: caseId, family } = spec;
    plan.push({ caseId, family, condition: 'B0', repetition: 1 }, { caseId, family, condition: 'B1', repetition: 1 });
  }
  if (!localOnly) {
    for (let repetition = 1; repetition <= config.repetitions; repetition++) {
      for (const [index, { id: caseId, family }] of specs.entries()) {
        const order = (index + repetition) % 2 ? ['B2', 'B3'] : ['B3', 'B2'];
        plan.push(...order.map((condition) => ({ caseId, family, condition, repetition })));
      }
    }
  }
  const manifest = await useManifest(directory, {
    startedAt: new Date().toISOString(),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    design: { id: args.id, config, localOnly, freeze: freeze?.hash ?? null, files: await fingerprints(), plan },
  });
  const prepared = new Map();
  for (const spec of specs) {
    const base = await materialize(spec);
    const start = performance.now();
    const canonical = await collect(base, spec.hidden);
    const evidenceMs = performance.now() - start;
    const representationStart = performance.now();
    const representations = equivalentRepresentations(canonical);
    const representationMs = performance.now() - representationStart;
    if (freeze) assert.deepEqual(evidenceFingerprints(canonical, representations), freeze.record.caseEvidence[spec.id]);
    prepared.set(spec.id, { canonical, representations, evidenceMs, representationMs });
  }

  const gateway = localOnly ? null : provider(config);
  const counts = {};
  let resumed = 0;
  async function runSlot(slot) {
    const { caseId, condition, repetition } = slot;
    const name = `${caseId}-${condition}-r${repetition}`;
    const path = join(directory, 'slots', `${name}.json`);
    const result = await optionalJson(path);
    if (result) {
      resumed++;
      return result;
    }
    const { canonical, representations, evidenceMs, representationMs } = prepared.get(caseId);
    const evidenceDigest = digest(JSON.stringify(canonical));
    const start = performance.now();
    const base = { ...slot, evidenceDigest, evidenceMs, representationMs };
    let completion;
    if (condition === 'B0' || condition === 'B1') {
      const prediction = condition === 'B0' ? advisoryMatching(canonical) : staticAssessment(canonical);
      completion = { ...base, status: 'ok', prediction, decisionMs: performance.now() - start };
    } else {
      const text = representations[condition === 'B2' ? 'text' : 'graph'];
      const messages = [{ role: 'system', content: prompt }, { role: 'user', content: text }];
      const requestDigest = digest(JSON.stringify({ messages, config, caseId, condition, repetition }));
      const requestPath = join(directory, 'requests', `${name}.json`);
      const previous = await optionalJson(requestPath);
      if (previous) assert.equal(previous.requestDigest, requestDigest);
      else await writeJson(requestPath, { requestDigest, messages });
      const attempts = [];
      for (let index = 1; index <= config.maxAttempts; index++) {
        const attemptPath = join(directory, 'raw', `${name}-a${index}.json`);
        const startedPath = join(directory, 'raw', `${name}-a${index}-started.json`);
        const saved = await optionalJson(attemptPath);
        if (!saved && attempts.at(-1)?.retry) {
          const prior = attempts.at(-1);
          const remaining = prior.retryDelayMs + Date.parse(prior.finishedAt) - Date.now();
          if (remaining > 0) await sleep(remaining);
        }
        let attempt = saved;
        if (!attempt) {
          const inFlight = await optionalJson(startedPath);
          if (inFlight) {
            attempt = { issued: true, receiptUnknown: true, durationMs: null, status: null,
              error: 'Process interrupted after attempt checkpoint; provider receipt unknown',
              startedAt: inFlight.startedAt, retry: false, finishedAt: new Date().toISOString() };
          } else {
            await writeJson(startedPath, { startedAt: new Date().toISOString() });
            attempt = { ...await gateway.request(messages, index), finishedAt: new Date().toISOString() };
          }
          await writeJson(attemptPath, attempt);
        }
        attempts.push(attempt);
        if (!attempt.retry) break;
      }
      const ids = new Set([...canonical.nodes, ...canonical.edges].map(({ id }) => id));
      const lastIssued = attempts.findLast(({ issued }) => issued);
      const outcome = classifyResponse(lastIssued ?? attempts.at(-1), ids);
      completion = {
        ...base, ...outcome, requestDigest, requestBytes: Buffer.byteLength(text),
        decisionMs: attempts.some(({ receiptUnknown }) => receiptUnknown) ? null
          : attempts.reduce((sum, attempt, index) => sum + attempt.durationMs
            + (index < attempts.length - 1 ? attempt.retryDelayMs ?? 0 : 0), 0),
        attempts: attempts.map(({ raw, ...attempt }) => {
          const classification = classifyResponse({ ...attempt, raw }, ids);
          return { ...attempt, outcome: classification.status, error: classification.error ?? attempt.error };
        }),
      };
    }
    await writeJson(path, completion);
    return completion;
  }

  let next = 0;
  async function worker() {
    while (next < manifest.design.plan.length) {
      const slot = manifest.design.plan[next++];
      const result = await runSlot(slot);
      const key = `${result.condition}:${result.status}`;
      counts[key] = (counts[key] ?? 0) + 1;
      console.log(`${slot.caseId} ${slot.condition} r${slot.repetition} ${result.status}`);
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: config.concurrency }, worker));
  const failedWorkers = workers.filter(({ status }) => status === 'rejected');
  if (failedWorkers.length) throw failedWorkers[0].reason;
  await writeJson(join(directory, 'completion.json'), { finishedAt: new Date().toISOString(), counts, resumed, providerHalt: gateway?.halt ?? null });
});
