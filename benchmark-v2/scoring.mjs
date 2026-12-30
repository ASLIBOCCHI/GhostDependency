import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateAnswer } from './assessment.mjs';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../src/evaluation/labels.mjs';

const conditions = ['B0', 'B1', 'B2', 'B3'];
const models = ['B2', 'B3'];
const labels = ['P', 'B', 'U'];
const outcomes = [...labels, 'invalid', 'failed', 'unattempted'];
const labelCode = { [TRIGGERABLE]: 'P', [BLOCKED]: 'B', [UNRESOLVED]: 'U' };
const slotKey = ({ caseId, condition, repetition }) => JSON.stringify([caseId, condition, repetition]);
const isModel = ({ condition }) => models.includes(condition);
const known = (label) => label === 'P' || label === 'B';
const valid = ({ outcome }) => labels.includes(outcome);
const conclusive = ({ outcome }) => known(outcome);
const rate = (numerator, denominator) => ({ numerator, denominator, value: denominator ? numerator / denominator : null });
const sum = (values) => values.reduce((total, value) => total + value, 0);
const count = (rows, predicate) => rows.filter(predicate).length;
const measured = (value) => Number.isFinite(value) && value >= 0;

function indexUnique(rows, keyOf, name) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    assert(!index.has(key), `Duplicate ${name}: ${key}`);
    index.set(key, row);
  }
  return index;
}

function groupBy(rows, keyOf) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row);
  }
  return index;
}

function validatePlan(plan, cases, repetitions) {
  const planBySlot = indexUnique(plan, slotKey, 'planned slot');
  const perCase = groupBy(plan, (slot) => slot.caseId);
  assert(plan.length && perCase.size === cases.size, 'Schedule must cover exactly the supplied case population');
  for (const [caseId, slots] of perCase) {
    const meta = cases.get(caseId);
    assert(meta && typeof caseId === 'string' && caseId && typeof meta.family === 'string' && meta.family &&
      typeof meta.category === 'string' && meta.category && typeof meta.evidenceHash === 'string' && meta.evidenceHash,
    `Missing case metadata: ${caseId}`);
    for (const condition of conditions) {
      const expected = models.includes(condition) ? repetitions : 1;
      const actual = slots.filter((slot) => slot.condition === condition);
      assert.deepEqual(actual.map((s) => s.repetition).sort((a, b) => a - b),
        Array.from({ length: expected }, (_, i) => i + 1), `Incomplete schedule for ${caseId}/${condition}`);
      if (models.includes(condition)) {
        assert(actual.every((slot) => /^[a-f0-9]{64}$/.test(slot.bodySha256)), `Missing request body hash for ${caseId}/${condition}`);
      }
    }
    assert.equal(slots.length, 2 + 2 * repetitions, `Unexpected condition for ${caseId}`);
  }
  return planBySlot;
}

function readAttempts(record, evidence) {
  assert(Array.isArray(record.attempts) && record.attempts.length <= 2, 'Expected at most two saved attempts per slot');
  if (record.attempts.length === 2) {
    const first = record.attempts[0];
    assert(first.issued && !first.receiptUnknown && [429, 502, 503, 504].includes(first.status),
      'Retry requires an eligible first HTTP failure');
    assert(measured(first.retryDelayMs) && first.retryDelayMs <= 8000, 'Retry requires a recorded delay within the policy limit');
  }
  const attempts = record.attempts.map((attempt) => {
    assert(typeof attempt.issued === 'boolean', 'Attempt must state whether a request was issued');
    if (attempt.issued && attempt.status === 200) assert(typeof attempt.raw === 'string', 'Missing saved HTTP 200 response body');
    const answer = validateAnswer(evidence, attempt);
    const outcome = answer.status === 'ok' ? labelCode[answer.prediction.assessment] : answer.status;
    return { attempt, outcome };
  });
  return attempts;
}

function assembleRows({ plan, cases, references, records, evidenceByCase, repetitions }) {
  const byCase = indexUnique(cases, (row) => row.caseId, 'case');
  const planned = validatePlan(plan, byCase, repetitions);
  const byReference = indexUnique(references, (row) => row.caseId, 'reference');
  assert.equal(byReference.size, byCase.size, 'References must cover the scoring population exactly');
  const byRecord = indexUnique(records, slotKey, 'recorded slot');
  const verifiedEvidence = new Set();
  for (const [key, record] of byRecord) {
    assert(planned.has(key), `Unscheduled result: ${key}`);
    assert.equal(record.bodySha256, planned.get(key).bodySha256, `Request body hash does not match plan: ${key}`);
  }
  return plan.map((slot) => {
    const meta = byCase.get(slot.caseId), reference = byReference.get(slot.caseId);
    assert(reference && labels.includes(reference.r) && labels.includes(reference.e), `Missing or invalid R/E for ${slot.caseId}`);
    const row = { ...slot, family: meta.family, category: meta.category, evidenceHash: meta.evidenceHash,
      evidenceMs: meta.evidenceMs, r: reference.r, e: reference.e, outcome: 'unattempted', attempts: [], decisionMs: null };
    const record = byRecord.get(slotKey(slot));
    if (!record) return row;
    if (!isModel(slot)) {
      assert(labels.includes(labelCode[record.prediction?.assessment]), 'Baseline records require a valid assessment');
      return { ...row, outcome: labelCode[record.prediction.assessment], decisionMs: record.decisionMs ?? null };
    }
    const evidence = evidenceByCase.get(slot.caseId);
    assert(evidence && Array.isArray(evidence.nodes) && Array.isArray(evidence.edges), `Missing public evidence for ${slot.caseId}`);
    if (!verifiedEvidence.has(slot.caseId)) {
      const digest = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
      assert.equal(digest, meta.evidenceHash, `Public evidence hash does not match case: ${slot.caseId}`);
      verifiedEvidence.add(slot.caseId);
    }
    const attempts = readAttempts(record, evidence);
    const issued = attempts.filter(({ attempt }) => attempt.issued);
    const elapsed = issued.length && issued.every(({ attempt }) => !attempt.receiptUnknown && measured(attempt.durationMs))
      ? sum(issued.map(({ attempt }, index) => attempt.durationMs +
        (index < issued.length - 1 ? attempt.retryDelayMs : 0))) : null;
    return { ...row, attempts, outcome: issued.at(-1)?.outcome ?? 'unattempted',
      decisionMs: record.decisionMs ?? null, attemptAndRetryMs: elapsed };
  });
}

function quantiles(values) {
  const ordered = values.filter(measured).sort((a, b) => a - b);
  return { n: ordered.length, p50: percentile(ordered, 0.5), p95: percentile(ordered, 0.95) };
}

function percentile(sorted, fraction) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * fraction;
  const low = Math.floor(position);
  return sorted[low] + (position - low) * (sorted[Math.ceil(position)] - sorted[low]);
}

function referenceMetrics(rows, reference) {
  const resolved = rows.filter((row) => known(row[reference]));
  const called = resolved.filter(conclusive);
  const actualPositive = count(resolved, (row) => row[reference] === 'P');
  const predictedPositive = count(called, (row) => row.outcome === 'P');
  const tp = count(called, (row) => row.outcome === 'P' && row[reference] === 'P');
  const correct = count(called, (row) => row.outcome === row[reference]);
  const confusion = Object.fromEntries(labels.map((truth) => {
    const group = rows.filter((row) => row[reference] === truth);
    return [truth, { n: group.length, ...Object.fromEntries(outcomes.map((outcome) => [outcome, count(group, (row) => row.outcome === outcome)])) }];
  }));
  return { tp, fp: predictedPositive - tp, actualPositive, predictedPositive,
    precision: rate(tp, predictedPositive), recall: rate(tp, actualPositive), f1: rate(2 * tp, actualPositive + predictedPositive),
    resolvedCorrectness: rate(correct, resolved.length), coverage: rate(called.length, resolved.length),
    selectiveAccuracy: rate(correct, called.length), confusion };
}

function repeatAgreement(rows) {
  const tally = { planned: 0, attempted: [0, 0], valid: [0, 0], conclusive: [0, 0] };
  for (const group of groupBy(rows, (row) => row.caseId).values()) {
    for (const [index, left] of group.entries()) for (const right of group.slice(index + 1)) {
      tally.planned++;
      const agree = Number(left.outcome === right.outcome);
      const include = { attempted: ![left, right].some((row) => row.outcome === 'unattempted'),
        valid: valid(left) && valid(right), conclusive: conclusive(left) && conclusive(right) };
      for (const key of Object.keys(include)) if (include[key]) {
        tally[key][0] += agree;
        tally[key][1]++;
      }
    }
  }
  return { planned: tally.planned, attempted: rate(...tally.attempted), valid: rate(...tally.valid), conclusive: rate(...tally.conclusive) };
}

function issuedMetrics(rows) {
  const issued = rows.flatMap((row) => row.attempts).filter(({ attempt }) => attempt.issued);
  const total = (values) => ({ total: values.length ? sum(values) : null, coverage: rate(values.length, issued.length) });
  const usage = Object.fromEntries(['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens'].map((key) => [key,
    total(issued.map(({ attempt }) => attempt.usage?.[key]).filter((value) => Number.isSafeInteger(value) && value >= 0))]));
  const cost = issued.map(({ attempt }) => attempt.costRupiah).filter((value) =>
    typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))).map(Number).filter(measured);
  return { issued: issued.length, retries: count(rows, (row) => count(row.attempts, ({ attempt }) => attempt.issued) > 1),
    unknownReceipts: count(issued, ({ attempt }) => attempt.receiptUnknown === true), usage, costRupiah: total(cost),
    attemptLatencyMs: quantiles(issued.map(({ attempt }) => attempt.durationMs)),
    attemptAndRetryMs: quantiles(rows.map((row) => row.attemptAndRetryMs)) };
}

function conditionMetrics(rows) {
  const unknown = rows.filter((row) => row.e === 'U');
  const evidenceResolved = rows.filter((row) => known(row.e));
  const unresolvedRuntime = unknown.filter((row) => row.r === 'U');
  const maskedResolved = unknown.filter((row) => known(row.r));
  const invalid = count(rows, (row) => row.outcome === 'invalid');
  const called = count(rows, conclusive);
  const validRows = rows.filter(valid);
  const responseValid = validRows.length;
  const wrongDefinitive = count(evidenceResolved, (row) => conclusive(row) && row.e !== row.outcome);
  const overclaim = count(unknown, conclusive);
  const abstention = (group) => rate(count(group, (row) => row.outcome === 'U'), group.length);
  return { planned: rows.length, R: referenceMetrics(rows, 'r'), E: referenceMetrics(rows, 'e'),
    evidenceCorrectness: rate(count(rows, (row) => row.e === row.outcome), rows.length),
    validOnly: { R: referenceMetrics(validRows, 'r'), E: referenceMetrics(validRows, 'e'),
      evidenceCorrectness: rate(count(validRows, (row) => row.e === row.outcome), validRows.length) },
    coverage: rate(called, rows.length), responseValidity: rate(responseValid, rows.length),
    receivedCompletions: responseValid + invalid, invalid: rate(invalid, rows.length), invalidGivenReceived: rate(invalid, responseValid + invalid),
    failed: rate(count(rows, (row) => row.outcome === 'failed'), rows.length),
    unattempted: rate(count(rows, (row) => row.outcome === 'unattempted'), rows.length),
    correctAbstention: abstention(unknown), abstentionRuntimeUncertain: abstention(unresolvedRuntime),
    abstentionMaskedResolved: abstention(maskedResolved), unwarrantedAbstention: abstention(evidenceResolved),
    overclaim: rate(overclaim, unknown.length), oppositeDefinitive: rate(wrongDefinitive, evidenceResolved.length),
    unsupportedOfConclusive: rate(overclaim + wrongDefinitive, called),
    decisionLatencyMs: quantiles(rows.filter((row) => row.outcome !== 'unattempted').map((row) => row.decisionMs)),
    ...(isModel(rows[0]) ? { repeatAgreement: repeatAgreement(rows), provider: issuedMetrics(rows) } : {}) };
}

const effects = {
  runtimeCorrectness: { include: (row) => known(row.r), score: (row) => row.r === row.outcome },
  evidenceCorrectness: { include: () => true, score: (row) => row.e === row.outcome },
  correctAbstention: { include: (row) => row.e === 'U', score: (row) => row.outcome === 'U' },
  overclaim: { include: (row) => row.e === 'U', score: conclusive },
  coverage: { include: () => true, score: conclusive },
};

function interval(clusters, { seed, draws }) {
  let state = seed >>> 0;
  const samples = [];
  for (let draw = 0; draw < draws; draw++) {
    let numerator = 0, denominator = 0;
    for (let i = 0; i < clusters.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const group = clusters[Math.floor(state / 2 ** 32 * clusters.length)];
      numerator += group.numerator;
      denominator += group.denominator;
    }
    if (denominator) samples.push(numerator / denominator);
  }
  samples.sort((a, b) => a - b);
  return { draws, undefinedDraws: draws - samples.length, lower95: percentile(samples, 0.025), upper95: percentile(samples, 0.975) };
}

function contrasts(pairs, families, options) {
  return Object.fromEntries(Object.entries(effects).map(([name, { include, score }]) => {
    const eligible = pairs.filter((pair) => include(pair.text));
    const values = eligible.map(({ text, graph }) => Number(score(graph)) - Number(score(text)));
    const perFamily = new Map(families.map((family) => [family, { numerator: 0, denominator: 0 }]));
    for (const [index, { text }] of eligible.entries()) {
      const cluster = perFamily.get(text.family);
      cluster.numerator += values[index];
      cluster.denominator++;
    }
    const clusters = [...perFamily.values()];
    const withEligible = clusters.filter(({ denominator }) => denominator);
    return [name, { ...rate(sum(values), values.length), cases: new Set(eligible.map(({ text }) => text.caseId)).size,
      families: clusters.length, eligibleFamilies: withEligible.length,
      graphHigher: count(values, (value) => value > 0), textHigher: count(values, (value) => value < 0),
      ties: count(values, (value) => value === 0),
      equalFamilyMean: rate(sum(withEligible.map(({ numerator, denominator }) => numerator / denominator)), withEligible.length).value,
      bootstrap: interval(clusters, options) }];
  }));
}

function baselineContrasts(byCase) {
  return [['B0', 'B1'], ['B0', 'B2'], ['B0', 'B3'], ['B1', 'B2'], ['B1', 'B3']].map(([baseline, treatment]) => {
    const metrics = Object.fromEntries(Object.entries(effects).map(([name, { include, score }]) => {
      const differences = [];
      for (const group of byCase.values()) {
        const [reference] = group.filter((row) => row.condition === baseline);
        if (!include(reference)) continue;
        const target = group.filter((row) => row.condition === treatment);
        differences.push(sum(target.map((row) => Number(score(row)))) / target.length - Number(score(reference)));
      }
      return [name, rate(sum(differences), differences.length)];
    }));
    return { baseline, treatment, metrics };
  });
}

/** Score a caller-supplied population offline. No reference, run or credential files are opened here. */
export function scoreV2({ plan, cases, references, records = [], evidenceByCase = new Map(), repetitions = 3,
  seed = 20261221, draws = 10000 }) {
  assert(Number.isInteger(repetitions) && repetitions > 0, 'Expected positive repetition count');
  assert(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff && Number.isInteger(draws) && draws > 0,
    'Invalid bootstrap settings');
  const rows = assembleRows({ plan, cases, references, records, evidenceByCase, repetitions });
  const byCase = groupBy(rows, (row) => row.caseId), byCondition = groupBy(rows, (row) => row.condition);
  const textByKey = new Map(byCondition.get('B2').map((row) => [JSON.stringify([row.caseId, row.repetition]), row]));
  const pairs = byCondition.get('B3').map((graph) => ({ graph, text: textByKey.get(JSON.stringify([graph.caseId, graph.repetition])) }));
  const families = [...new Set(cases.map(({ family }) => family))].sort();
  const identical = [...groupBy(cases, ({ evidenceHash }) => evidenceHash).values()].filter((group) => group.length > 1);
  const identicalIds = new Set(identical.flatMap((group) => group.map(({ caseId }) => caseId)));
  const options = { seed, draws };
  return { planned: rows.length, cases: byCase.size, families: families.length, bootstrapSettings: options,
    conditionMetrics: Object.fromEntries(conditions.map((condition) => [condition, conditionMetrics(byCondition.get(condition))])),
    sharedEvidenceLatencyMs: quantiles(cases.map(({ evidenceMs }) => evidenceMs)),
    paired: { all: contrasts(pairs, families, options),
      matchedValid: contrasts(pairs.filter(({ text, graph }) => valid(text) && valid(graph)), families, options),
      evidenceResolved: contrasts(pairs.filter(({ text }) => known(text.e)), families, options),
      excludingIdenticalEvidence: contrasts(pairs.filter(({ text }) => !identicalIds.has(text.caseId)), families, options),
      identicalEvidenceOnly: contrasts(pairs.filter(({ text }) => identicalIds.has(text.caseId)), families, options),
      identicalEvidenceCases: [...identicalIds].sort().map((caseId) => ({ caseId,
        rows: byCase.get(caseId).filter(isModel).map(({ condition, repetition, outcome, r, e }) => ({ condition, repetition, outcome, r, e })) })),
      byCategory: Object.fromEntries([...groupBy(pairs, ({ text }) => text.category)].map(([category, group]) => [category,
        contrasts(group, [...new Set(group.map(({ text }) => text.family))].sort(), options)])) },
    baselineComparisons: baselineContrasts(byCase) };
}
