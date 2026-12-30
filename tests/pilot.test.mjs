import assert from 'node:assert/strict';
import test from 'node:test';
import { cases, materialize } from '../benchmark/fixtures/materialize.mjs';
import { oracle } from '../benchmark/ground-truth/oracle.mjs';
import { advisoryMatching, staticAssessment } from '../src/baselines/rules.mjs';
import { collect } from '../src/evidence/collect.mjs';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../src/evaluation/labels.mjs';
import { confusion, metricRows, paired } from '../src/evaluation/metrics.mjs';
import { at, readJson } from '../src/files.mjs';
import { provider } from '../src/llm/provider.mjs';
import { classifyResponse } from '../src/llm/response.mjs';
import { equivalentRepresentations } from '../src/representations/render.mjs';

test('every authored fixture passes independent checks, with disjoint families and equivalent evidence', async () => {
  const seen = new Map();
  const ids = new Set();
  for (const split of ['development', 'evaluation']) {
    for (const spec of cases(split)) {
      assert.ok(!ids.has(spec.id));
      ids.add(spec.id);
      assert.equal(seen.get(spec.family) ?? split, split);
      seen.set(spec.family, split);
      await oracle(spec);
      const record = await collect(await materialize(spec), spec.hidden);
      const pair = equivalentRepresentations(record);
      for (const representation of Object.values(pair)) {
        assert.ok(!representation.includes(spec.application));
        assert.ok(!representation.includes('ground-truth') && !representation.includes('expectations.mjs'));
      }
    }
  }
  assert.equal(ids.size, 32);
  assert.equal(seen.size, 16);
});

test('development cases exercise import resolution, a known block and withheld evidence', async () => {
  const expected = {
    d01a: [TRIGGERABLE, TRIGGERABLE], d01b: [TRIGGERABLE, BLOCKED],
    d02a: [TRIGGERABLE, TRIGGERABLE], d02b: [TRIGGERABLE, BLOCKED],
    d03b: [TRIGGERABLE, UNRESOLVED], d04a: [TRIGGERABLE, UNRESOLVED], d04b: [TRIGGERABLE, UNRESOLVED],
  };
  for (const spec of cases('development').filter(({ id }) => Object.hasOwn(expected, id))) {
    const record = await collect(await materialize(spec), spec.hidden);
    assert.deepEqual([advisoryMatching(record).assessment, staticAssessment(record).assessment], expected[spec.id], spec.id);
  }
});

test('provider records rate limit and refuses tools by construction', async () => {
  const cfg = { ...await readJson(at('experiments/configs/development.json')), endpoint: 'https://example.invalid/v1/chat/completions' };
  const ids = new Set(['N1']);
  const requests = [];
  const out = { assessment: UNRESOLVED, evidence_ids: ['N1'], rationale: 'Missing configuration', uncertainty: 'Unknown mode' };
  const fetchRequest = async (_endpoint, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) return new Response('', { status: 429, headers: { 'Retry-After': '0' } });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(out) } }],
      usage: { prompt_tokens: 4, completion_tokens: 8, total_tokens: 12 } });
  };
  const api = provider(cfg, { key: 'unit-test-key', fetchRequest });
  const messages = [{ role: 'user', content: 'Inert fixture' }];
  assert.equal((await api.request(messages, 1)).retry, true);
  const attempt = await api.request(messages, 2);
  assert.equal(attempt.usage.totalTokens, 12);
  assert.deepEqual(classifyResponse(attempt, ids), { status: 'ok', prediction: out });
  assert.equal(classifyResponse(attempt, new Set(['N99'])).status, 'invalid');
  assert.deepEqual(requests[0], requests[1]);
  assert.ok(!Object.hasOwn(requests[0], 'tools'));
});

test('analysis retains failed slots and excludes unknown truth from accuracy', () => {
  const make = (condition, caseId, truth, assessment, status = 'ok') => ({
    caseId, family: caseId, condition, repetition: 1, truth, status, prediction: { assessment },
  });
  const rows = [
    make('B2', 'a', TRIGGERABLE, UNRESOLVED), make('B2', 'b', BLOCKED, BLOCKED),
    make('B2', 'c', UNRESOLVED, TRIGGERABLE), make('B3', 'a', TRIGGERABLE, TRIGGERABLE),
    make('B3', 'b', BLOCKED, null, 'failed'), make('B3', 'c', UNRESOLVED, UNRESOLVED),
  ];
  const metrics = metricRows(rows);
  const find = (condition, metric) => metrics.find((row) => row.condition === condition && row.metric === metric);
  assert.deepEqual([find('B2', 'precision').value, find('B2', 'recall').value, find('B2', 'f1').value], [null, 0, 0]);
  assert.equal(find('B3', 'end_to_end_correct').value, 0.5);
  assert.equal(find('B3', 'failed_rate').value, 1 / 3);
  assert.equal(confusion(rows).find((row) => row.condition === 'B3' && row.truth === BLOCKED && row.prediction === 'failed').count, 1);
  const contrast = paired(rows, ['B2', 'B3'], { bootstrap: true });
  assert.deepEqual([contrast.pairs, contrast.resolvedPairs, contrast.correctRateDifference, contrast.treatmentOnlyCorrect,
    contrast.referenceOnlyCorrect, contrast.lower95, contrast.upper95], [3, 2, 0, 1, 1, -1, 1]);
});
