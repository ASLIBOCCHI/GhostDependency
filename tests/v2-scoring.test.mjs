import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scoreV2 } from '../benchmark-v2/scoring.mjs';
import { readScoringRecords, recordingSlotId } from '../benchmark-v2/scoring-records.mjs';
import { stableHash } from '../benchmark-v2/plan.mjs';
import { useManifest, withRunLock } from '../src/evaluation/checkpoint.mjs';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../src/evaluation/labels.mjs';
import { writeJson } from '../src/files.mjs';

const label = { P: TRIGGERABLE, B: BLOCKED, U: UNRESOLVED };
const evidence = { nodes: [{ id: 'N1' }], edges: [] };
const bodySha256 = 'a'.repeat(64);
const ratio = (numerator, denominator) => ({ numerator, denominator, value: denominator ? numerator / denominator : null });

function completion(code, { cite = 'N1', finish = 'stop', ...fields } = {}) {
  return { issued: true, status: 200, raw: JSON.stringify({ choices: [{ finish_reason: finish,
    message: { content: JSON.stringify({ assessment: label[code], rationale: 'Synthetic reason',
      uncertainty: 'Synthetic uncertainty', evidence_ids: [cite] }) } }] }), ...fields };
}

function setup(cases, references) {
  const evidenceByCase = new Map(cases.map(({ caseId, evidenceHash }) => [caseId, { ...evidence, syntheticKey: evidenceHash }]));
  cases = cases.map((row) => ({ ...row,
    evidenceHash: createHash('sha256').update(JSON.stringify(evidenceByCase.get(row.caseId))).digest('hex') }));
  const plan = cases.flatMap(({ caseId }) => ['B0', 'B1', 'B2', 'B3'].flatMap((condition) =>
    ['B0', 'B1'].includes(condition) ? [{ caseId, condition, repetition: 1 }] :
      [1, 2, 3].map((repetition) => ({ caseId, condition, repetition, bodySha256 }))));
  return { plan, cases, references, evidenceByCase, records: [] };
}

function saved(input, caseId, condition, repetition, data) {
  const slot = input.plan.find((row) => row.caseId === caseId && row.condition === condition && row.repetition === repetition);
  assert(slot);
  input.records.push({ ...slot, ...data });
}

function handFixture() {
  const input = setup([
    { caseId: 'a', family: 'shared', category: 'alpha', evidenceHash: 'a', evidenceMs: 3 },
    { caseId: 'b', family: 'shared', category: 'alpha', evidenceHash: 'b', evidenceMs: 5 },
    { caseId: 'c', family: 'unresolved', category: 'beta', evidenceHash: 'c' },
  ], [{ caseId: 'a', r: 'P', e: 'U' }, { caseId: 'b', r: 'B', e: 'B' }, { caseId: 'c', r: 'U', e: 'U' }]);
  const model = (caseId, condition, repetition, ...attempts) => saved(input, caseId, condition, repetition, { attempts });
  const timeout = { issued: true, status: null, receiptUnknown: true };
  const first = { issued: true, status: 503, durationMs: 7, retryDelayMs: 500 };
  saved(input, 'a', 'B2', 1, { attempts: [first, completion('P', { durationMs: 5, costRupiah: '0',
    usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14, reasoningTokens: 2 } })], decisionMs: 512 });
  model('a', 'B2', 2, completion('U', { durationMs: 8, costRupiah: '2', usage: { inputTokens: 5, outputTokens: 7, totalTokens: 12 } }));
  model('a', 'B2', 3, timeout);
  model('b', 'B2', 1, completion('P'));
  model('b', 'B2', 2, completion('B'));
  model('b', 'B2', 3, { issued: true, status: 200, raw: '{' });
  model('c', 'B2', 1, completion('U', { finish: 'length' }));
  model('c', 'B2', 3, completion('U'));
  model('a', 'B3', 1, completion('U'));
  model('a', 'B3', 2, completion('P'));
  model('a', 'B3', 3, { issued: false, status: null, durationMs: 1 });
  model('b', 'B3', 1, completion('B'));
  model('b', 'B3', 2, completion('B'));
  model('b', 'B3', 3, completion('U'));
  model('c', 'B3', 1, completion('U'));
  model('c', 'B3', 2, timeout);
  model('c', 'B3', 3, completion('U', { cite: 'unknown' }));
  for (const [caseId, assessment] of [['a', TRIGGERABLE], ['b', BLOCKED], ['c', TRIGGERABLE]]) {
    saved(input, caseId, 'B0', 1, { prediction: { assessment }, decisionMs: 2 });
  }
  return input;
}

test('V2 counts planned outcomes, uncertainty strata and retries against independent hand totals', () => {
  const result = scoreV2(handFixture());
  const text = result.conditionMetrics.B2;
  assert.equal(result.planned, 24);
  assert.deepEqual(text.R.precision, ratio(1, 2));
  assert.deepEqual(text.R.recall, ratio(1, 3));
  assert.deepEqual(text.R.f1, ratio(2, 5));
  assert.deepEqual(text.R.resolvedCorrectness, ratio(2, 6));
  assert.deepEqual(text.R.selectiveAccuracy, ratio(2, 3));
  assert.deepEqual(text.R.coverage, ratio(3, 6));
  assert.deepEqual(text.E.precision, ratio(0, 1));
  assert.deepEqual(text.E.recall, ratio(0, 0));
  assert.deepEqual(text.E.f1, ratio(0, 1));
  assert.deepEqual(text.E.resolvedCorrectness, ratio(1, 3));
  assert.deepEqual(text.E.selectiveAccuracy, ratio(1, 2));
  assert.deepEqual(text.E.coverage, ratio(2, 3));
  assert.deepEqual(text.evidenceCorrectness, ratio(3, 9));
  assert.deepEqual(text.validOnly.evidenceCorrectness, ratio(3, 5));
  assert.deepEqual(text.validOnly.R.resolvedCorrectness, ratio(2, 4));
  assert.deepEqual(text.validOnly.E.resolvedCorrectness, ratio(1, 2));
  assert.deepEqual(text.coverage, ratio(3, 9));
  assert.deepEqual(text.responseValidity, ratio(5, 9));
  assert.equal(text.receivedCompletions, 7);
  assert.deepEqual(text.invalid, ratio(2, 9));
  assert.deepEqual(text.invalidGivenReceived, ratio(2, 7));
  assert.deepEqual(text.failed, ratio(1, 9));
  assert.deepEqual(text.unattempted, ratio(1, 9));
  assert.deepEqual(text.correctAbstention, ratio(2, 6));
  assert.deepEqual(text.abstentionRuntimeUncertain, ratio(1, 3));
  assert.deepEqual(text.abstentionMaskedResolved, ratio(1, 3));
  assert.deepEqual(text.unwarrantedAbstention, ratio(0, 3));
  assert.deepEqual(text.overclaim, ratio(1, 6));
  assert.deepEqual(text.oppositeDefinitive, ratio(1, 3));
  assert.deepEqual(text.unsupportedOfConclusive, ratio(2, 3));
  assert.deepEqual(text.R.confusion.P, { n: 3, P: 1, B: 0, U: 1, invalid: 0, failed: 1, unattempted: 0 });
  assert.deepEqual(text.E.confusion.U, { n: 6, P: 1, B: 0, U: 2, invalid: 1, failed: 1, unattempted: 1 });
  assert.deepEqual(text.repeatAgreement, { planned: 9, attempted: ratio(0, 7), valid: ratio(0, 2), conclusive: ratio(0, 1) });
  assert.equal(text.provider.issued, 9);
  assert.equal(text.provider.retries, 1);
  assert.equal(text.provider.unknownReceipts, 1);
  assert.deepEqual(text.provider.usage, {
    inputTokens: { total: 15, coverage: ratio(2, 9) }, outputTokens: { total: 11, coverage: ratio(2, 9) },
    totalTokens: { total: 26, coverage: ratio(2, 9) }, reasoningTokens: { total: 2, coverage: ratio(1, 9) },
  });
  assert.deepEqual(text.provider.costRupiah, { total: 2, coverage: ratio(2, 9) });
  assert.deepEqual(result.conditionMetrics.B3.provider.costRupiah, { total: null, coverage: ratio(0, 8) });
  assert.deepEqual(text.provider.attemptLatencyMs, { n: 3, p50: 7, p95: 7.9 });
  assert.equal(text.provider.attemptAndRetryMs.n, 2);
  assert.equal(text.provider.attemptAndRetryMs.p50, 260);
  assert(Math.abs(text.provider.attemptAndRetryMs.p95 - 486.8) < 1e-12);
  assert.deepEqual(text.decisionLatencyMs, { n: 1, p50: 512, p95: 512 });
  assert.deepEqual(result.sharedEvidenceLatencyMs, { n: 2, p50: 4, p95: 4.9 });
  assert.deepEqual(result.conditionMetrics.B0.decisionLatencyMs, { n: 3, p50: 2, p95: 2 });
});

test('V2 scores reloaded raw receipts and checkpoints reproducibly with an interrupted attempt', async (t) => {
  const input = handFixture();
  const kept = process.env.GD_V2_REHEARSAL_DIR;
  const directory = await mkdtemp(kept ? join(kept, 'recorder-') : join(tmpdir(), 'gd-v2-recorder-'));
  if (!kept) t.after(() => rm(directory, { recursive: true, force: true }));
  const expected = scoreV2(input);
  await withRunLock(directory, async () => {
    await useManifest(directory, { design: { mode: 'synthetic-offline', plan: input.plan } });
    await assert.rejects(readScoringRecords(directory, input.plan), /Stop recording/);
    for (const { attempts, ...checkpoint } of input.records) {
      const slot = input.plan.find((item) => recordingSlotId(item) === recordingSlotId(checkpoint));
      const name = recordingSlotId(slot);
      if (!attempts) {
        await writeJson(join(directory, 'slots', `${name}.json`), checkpoint);
        continue;
      }
      const attemptHashes = [];
      for (const [i, attempt] of attempts.entries()) {
        const number = i + 1;
        const prefix = join(directory, 'raw', `${name}-a${number}`);
        if (attempt.issued) {
          await writeJson(`${prefix}-started.json`, { ...slot, number, startedAt: '2026-01-01T00:00:00.000Z' });
        }
        if (!attempt.receiptUnknown) {
          const raw = { ...slot, number, attempt };
          await writeJson(`${prefix}.json`, raw);
          attemptHashes.push(stableHash(raw));
        }
      }
      if (!attempts.some(({ receiptUnknown }) => receiptUnknown)) {
        await writeJson(join(directory, 'slots', `${name}.json`), { ...checkpoint, attemptHashes });
      }
    }
  });
  const reload = () => readScoringRecords(directory, input.plan);
  const records = await reload();
  const result = scoreV2({ ...input, records });
  assert.deepEqual(result, expected);
  assert.deepEqual(scoreV2({ ...input, records: await reload() }), result);
  assert.equal(records.find((row) => recordingSlotId(row) === 'a-B2-r3').attempts[0].receiptUnknown, true);
  assert.equal(records.some((row) => recordingSlotId(row) === 'c-B2-r2'), false);
  assert.deepEqual(result.conditionMetrics.B2.invalid, ratio(2, 9));
  assert.deepEqual(result.conditionMetrics.B2.R.resolvedCorrectness, ratio(2, 6));
  assert.deepEqual(result.conditionMetrics.B2.evidenceCorrectness, ratio(3, 9));
  assert.equal(result.conditionMetrics.B2.provider.issued, 9);
  assert.equal(result.conditionMetrics.B2.provider.retries, 1);
  assert.equal(result.paired.all.runtimeCorrectness.value, 1 / 6);
  assert.equal(result.paired.all.evidenceCorrectness.value, 1 / 9);
  assert(result.paired.all.runtimeCorrectness.bootstrap.undefinedDraws > 0);
  await assert.rejects(readScoringRecords(directory, [...input.plan].reverse()), /manifest does not match/);
  const outputPath = join(directory, 'rehearsal-metrics.json');
  await writeJson(outputPath, result);
  const expectedBytes = `${JSON.stringify(expected, null, 2)}\n`;
  assert.equal(await readFile(outputPath, 'utf8'), expectedBytes);
  t.diagnostic(`Synthetic metrics SHA-256 ${createHash('sha256').update(expectedBytes).digest('hex')}`);
  if (kept) t.diagnostic(`Preserved synthetic recording at ${directory}`);
});

test('V2 pairs by repetition and resamples all families including zero-denominator families', () => {
  const input = handFixture(), result = scoreV2(input);
  const paired = result.paired;
  const effect = paired.all.runtimeCorrectness;
  assert.deepEqual([effect.value, effect.graphHigher, effect.textHigher, effect.ties], [1 / 6, 2, 1, 3]);
  assert.deepEqual([effect.families, effect.eligibleFamilies, effect.cases], [2, 1, 2]);
  assert.equal(effect.bootstrap.lower95, 1 / 6);
  assert.equal(effect.bootstrap.upper95, 1 / 6);
  assert(effect.bootstrap.undefinedDraws > 2000 && effect.bootstrap.undefinedDraws < 3000);
  assert.equal(paired.all.evidenceCorrectness.value, 1 / 9);
  assert.equal(paired.all.correctAbstention.value, 0);
  assert.equal(paired.all.overclaim.value, 0);
  assert.equal(paired.matchedValid.runtimeCorrectness.denominator, 4);
  assert.equal(paired.evidenceResolved.evidenceCorrectness.denominator, 3);
  assert.equal(paired.byCategory.beta.runtimeCorrectness.bootstrap.undefinedDraws, 10000);
  assert.equal(paired.byCategory.beta.runtimeCorrectness.value, null);
  const baseline = result.baselineComparisons.find(({ baseline, treatment }) => baseline === 'B0' && treatment === 'B2');
  assert.equal(baseline.metrics.runtimeCorrectness.denominator, 2);
  assert(Math.abs(baseline.metrics.runtimeCorrectness.value + 2 / 3) < 1e-12);
  assert.deepEqual(scoreV2({ ...input, plan: [...input.plan].reverse(), records: [...input.records].reverse() }).paired.all, paired.all);
});

test('V2 full-size invented schedule preserves 1,152 slots and identical-evidence sensitivity cases', () => {
  const cases = Array.from({ length: 144 }, (_, i) => ({ caseId: 'fake-' + i, family: 'family-' + Math.floor(i / 4),
    category: 'synthetic', evidenceHash: 'evidence-' + ([1, 5].includes(i) ? i - 1 : i) }));
  const references = cases.map(({ caseId }, i) => ({ caseId, r: i >= 128 ? 'U' : i % 2 ? 'B' : 'P',
    e: i < 4 || i === 5 || i >= 106 ? 'U' : i % 2 ? 'B' : 'P' }));
  const input = setup(cases, references);
  saved(input, 'fake-0', 'B2', 1, { attempts: [completion('P')] });
  saved(input, 'fake-0', 'B2', 2, { attempts: [completion('U', { finish: 'length' })] });
  saved(input, 'fake-0', 'B2', 3, { attempts: [completion('U', { cite: 'unknown' })] });
  const result = scoreV2(input);
  assert.equal(result.planned, 1152);
  assert.equal(result.families, 36);
  assert.equal(result.conditionMetrics.B2.repeatAgreement.planned, 432);
  assert.deepEqual(result.conditionMetrics.B2.repeatAgreement.attempted, ratio(1, 3));
  assert.deepEqual(result.conditionMetrics.B2.repeatAgreement.valid, ratio(0, 0));
  assert.deepEqual(result.conditionMetrics.B2.invalid, ratio(2, 432));
  assert.deepEqual(result.conditionMetrics.B2.unattempted, ratio(429, 432));
  assert.equal(result.paired.all.runtimeCorrectness.denominator, 384);
  assert.equal(result.paired.all.evidenceCorrectness.denominator, 432);
  assert.equal(result.paired.evidenceResolved.evidenceCorrectness.denominator, 303);
  assert.equal(result.paired.all.correctAbstention.denominator, 129);
  assert.equal(result.paired.excludingIdenticalEvidence.runtimeCorrectness.denominator, 372);
  assert.equal(result.paired.identicalEvidenceOnly.runtimeCorrectness.denominator, 12);
  assert.equal(result.paired.identicalEvidenceCases.length, 4);
});

test('V2 gives each planned pair equal weight and resamples entire unequal-sized families', () => {
  const cases = ['one', 'two', 'three'].map((caseId, i) => ({ caseId, family: i ? 'larger' : 'smaller',
    category: 'fixture', evidenceHash: caseId }));
  const input = setup(cases, cases.map(({ caseId }) => ({ caseId, r: 'P', e: 'P' })));
  for (const { caseId, family } of cases) for (const repetition of [1, 2, 3]) {
    saved(input, caseId, 'B2', repetition, { attempts: [completion(family === 'smaller' ? 'B' : 'P')] });
    saved(input, caseId, 'B3', repetition, { attempts: [completion(family === 'smaller' ? 'P' : 'B')] });
  }
  const { runtimeCorrectness } = scoreV2(input).paired.all;
  assert.equal(runtimeCorrectness.value, -1 / 3);
  assert.equal(runtimeCorrectness.equalFamilyMean, 0);
  assert.deepEqual(runtimeCorrectness.bootstrap, { draws: 10000, undefinedDraws: 0, lower95: -1, upper95: 1 });
});

test('V2 rejects corrupted identities, incomplete inputs and unsupported retries', () => {
  const input = handFixture(), first = input.records[0];
  assert.throws(() => scoreV2({ ...input, plan: [...input.plan, input.plan[0]] }), /Duplicate planned slot/);
  assert.throws(() => scoreV2({ ...input, plan: input.plan.slice(1) }), /Incomplete schedule/);
  assert.throws(() => scoreV2({ ...input, references: input.references.slice(1) }), /References must cover/);
  assert.throws(() => scoreV2({ ...input, records: [...input.records, first] }), /Duplicate recorded slot/);
  assert.throws(() => scoreV2({ ...input, records: [{ ...first, repetition: 4 }] }), /Unscheduled result/);
  assert.throws(() => scoreV2({ ...input, records: [{ ...first, bodySha256: 'b'.repeat(64) }] }), /does not match plan/);
  const evidenceByCase = new Map(input.evidenceByCase);
  evidenceByCase.set('a', evidenceByCase.get('b'));
  assert.throws(() => scoreV2({ ...input, evidenceByCase }), /Public evidence hash does not match/);
  assert.throws(() => scoreV2({ ...input, records: [{ ...first, attempts: [completion('P'), completion('B')] }] }), /eligible first HTTP failure/);
  assert.throws(() => scoreV2({ ...input, records: [{ ...first, attempts: [{ issued: true, status: 200 }] }] }), /Missing saved HTTP 200/);
});
