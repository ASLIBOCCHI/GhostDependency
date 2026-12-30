import assert from 'node:assert/strict';
import { BLOCKED, LABELS, TRIGGERABLE, UNRESOLVED } from './labels.mjs';

export const conditionNames = { B0: 'Advisory matching', B1: 'Static evidence', B2: 'Text LLM', B3: 'Graph LLM' };
export const outputCategories = [...LABELS, 'invalid', 'failed', 'unattempted'];
const outcome = (row) => row.status === 'ok' ? row.prediction.assessment : row.status;
const conclusive = (row) => [TRIGGERABLE, BLOCKED].includes(outcome(row));
const resolved = (row) => row.truth !== UNRESOLVED;
const correct = (row) => resolved(row) && outcome(row) === row.truth;
const valid = (row) => row.status === 'ok';
const sum = (values) => values.reduce((total, value) => total + value, 0);
const quantile = (values, q) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = q * (sorted.length - 1);
  const below = Math.floor(index);
  return sorted[below] + (sorted[Math.ceil(index)] - sorted[below]) * (index - below);
};

export function metricRows(rows) {
  const result = [];
  for (const condition of Object.keys(conditionNames)) {
    const all = rows.filter((row) => row.condition === condition);
    if (!all.length) continue;
    const known = all.filter(resolved);
    const called = all.filter(conclusive);
    const knownCalled = known.filter(conclusive);
    const attempts = tokenUsage(all).filter(({ issued }) => issued);
    const measured = all.filter((row) => Number.isFinite(row.decisionMs) && row.status !== 'unattempted').map(({ decisionMs }) => decisionMs);
    const metric = (name, numerator, denominator, population, unit = 'fraction') => {
      result.push({ condition, metric: name, value: denominator ? numerator / denominator : null, numerator, denominator, population, unit });
    };
    const total = (name, value, denominator, population, unit) => {
      result.push({ condition, metric: name, value, numerator: null, denominator, population, unit });
    };
    const accuracy = (population, prefix, description) => {
      const positives = population.filter((row) => row.truth === TRIGGERABLE);
      const tp = positives.filter(correct).length;
      const fp = population.filter((row) => row.truth === BLOCKED && outcome(row) === TRIGGERABLE).length;
      metric(`${prefix}precision`, tp, tp + fp, `positive predictions on ${description}`);
      metric(`${prefix}recall`, tp, positives.length, `truth positives among ${description}`);
      metric(`${prefix}f1`, 2 * tp, tp + fp + positives.length, `positive predictions plus truth positives among ${description}`);
      metric(`${prefix}end_to_end_correct`, population.filter(correct).length, population.length, description);
    };
    accuracy(known, '', 'all resolved-truth slots, including abstentions and incomplete predictions');
    const validKnown = known.filter(valid);
    accuracy(validKnown, 'valid_', 'resolved-truth slots with a valid response, including valid abstentions');
    metric('valid_resolved_truth_coverage', validKnown.filter(conclusive).length, validKnown.length, 'resolved-truth slots with a valid response');
    metric('response_validity', all.filter(valid).length, all.length, 'all planned slots');
    metric('assessment_coverage', called.length, all.length, 'all planned slots');
    metric('resolved_truth_coverage', knownCalled.length, known.length, 'resolved-truth slots');
    metric('selective_accuracy', knownCalled.filter(correct).length, knownCalled.length, 'resolved-truth slots with a conclusive prediction');
    for (const status of [UNRESOLVED, 'invalid', 'failed', 'unattempted']) {
      metric(`${status}_rate`, all.filter((row) => outcome(row) === status).length, all.length, 'all planned slots');
    }
    total('analysis_time_p50', quantile(measured, 0.5), measured.length, 'slots with a measured decision time; LLM includes request and scheduled retry time', 'ms');
    total('analysis_time_p95', quantile(measured, 0.95), measured.length, 'slots with a measured decision time; LLM includes request and scheduled retry time', 'ms');
    if (condition === 'B2' || condition === 'B3') {
      for (const field of ['inputTokens', 'outputTokens', 'totalTokens']) {
        const counts = attempts.map((attempt) => attempt[field]).filter(Number.isSafeInteger);
        total(`observed_${field}`, counts.length ? sum(counts) : null, counts.length, 'issued attempts with a usage value for this field', 'tokens');
        metric(`observed_${field}_coverage`, counts.length, attempts.length, 'issued attempts including attempts with unknown receipts');
      }
      const perCase = consistency(all);
      metric('repeat_agreement', sum(perCase.map((row) => row.agree)), sum(perCase.map((row) => row.pairs)), 'within-case unordered repetition pairs with two attempted outcomes');
      metric('conclusive_repeat_agreement', sum(perCase.map((row) => row.conclusiveAgree)), sum(perCase.map((row) => row.conclusivePairs)), 'within-case unordered repetition pairs with two conclusive predictions');
      metric('valid_attempt_rate', attempts.filter(({ attemptOutcome }) => attemptOutcome === 'ok').length, attempts.length, 'all issued provider attempts');
      metric('first_attempt_validity', attempts.filter(({ attempt, attemptOutcome }) => attempt === 1 && attemptOutcome === 'ok').length, all.length, 'all planned slots');
      metric('valid_after_retry', attempts.filter(({ attempt, attemptOutcome }) => attempt > 1 && attemptOutcome === 'ok').length, attempts.filter(({ attempt }) => attempt > 1).length, 'issued retries');
      metric('transport_failure_attempt_rate', attempts.filter((row) => row.attemptOutcome === 'failed').length, attempts.length, 'all issued provider attempts');
      metric('truncation_attempt_rate', attempts.filter(({ finishReason }) => finishReason === 'length').length, attempts.length, 'all issued provider attempts');
    }
  }
  return result;
}

export function consistency(rows) {
  const groups = new Map();
  for (const row of rows.filter(({ condition }) => ['B2', 'B3'].includes(condition))) {
    const key = `${row.caseId}:${row.condition}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map((group) => {
    const { caseId, family, condition, truth } = group[0];
    const attempted = group.filter((row) => outcome(row) !== 'unattempted');
    const pairs = attempted.flatMap((one, index) => attempted.slice(index + 1).map((two) => [one, two]));
    const good = pairs.filter((pair) => pair.every(conclusive));
    const countAgree = (population) => population.filter(([one, two]) => outcome(one) === outcome(two)).length;
    return { caseId, family, condition, truth, planned: group.length, attempted: attempted.length,
      outcomes: group.map(outcome).join(' | '), pairs: pairs.length, agree: countAgree(pairs),
      conclusivePairs: good.length, conclusiveAgree: countAgree(good) };
  });
}

export function confusion(rows) {
  return Object.keys(conditionNames).flatMap((condition) => {
    const all = rows.filter((row) => row.condition === condition);
    if (!all.length) return [];
    return LABELS.flatMap((truth) => outputCategories.map((prediction) => ({
      condition, truth, prediction, count: all.filter((row) => row.truth === truth && outcome(row) === prediction).length,
      rowDenominator: all.filter((row) => row.truth === truth).length, conditionDenominator: all.length,
    })));
  });
}

function matchedPairs(rows, comparison) {
  const [reference, treatment] = comparison;
  const references = rows.filter(({ condition }) => condition === reference);
  const indexed = new Map(references.map((row) => [`${row.caseId}:${row.repetition}`, row]));
  return rows.filter(({ condition }) => condition === treatment).map((row) => {
    const repetition = ['B0', 'B1'].includes(reference) ? 1 : row.repetition;
    const match = indexed.get(`${row.caseId}:${repetition}`);
    assert.ok(match && match.truth === row.truth && match.family === row.family, 'Pair must share case, family and truth');
    return [match, row];
  });
}

export function paired(rows, comparison, { bootstrap = false, validOnly = false } = {}) {
  const [reference, treatment] = comparison;
  const matched = matchedPairs(rows, comparison);
  const pairs = validOnly ? matched.filter((pair) => pair.every(valid)) : matched;
  const known = pairs.filter(([one]) => resolved(one));
  const correctDifference = ([one, two]) => Number(correct(two)) - Number(correct(one));
  const coverageDifference = ([one, two]) => Number(conclusive(two)) - Number(conclusive(one));
  const values = known.map(correctDifference);
  const families = [...new Set(known.map(([one]) => one.family))];
  let interval = [null, null];
  if (bootstrap && families.length > 1) {
    const byFamily = families.map((family) => known.filter(([one]) => one.family === family).map(correctDifference));
    const groups = byFamily.map((group) => ({ sum: sum(group), count: group.length }));
    let state = 68749;
    const samples = Array.from({ length: 10000 }, () => {
      let numerator = 0;
      let denominator = 0;
      for (let index = 0; index < groups.length; index++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        const group = groups[Math.floor(state / 2 ** 32 * groups.length)];
        numerator += group.sum;
        denominator += group.count;
      }
      return numerator / denominator;
    });
    interval = [quantile(samples, 0.025), quantile(samples, 0.975)];
  }
  return {
    reference, treatment, population: validOnly ? 'two valid responses' : 'all matched slots',
    pairs: pairs.length, resolvedPairs: known.length, resolvedFamilies: families.length,
    treatmentOnlyCorrect: values.filter((value) => value === 1).length,
    referenceOnlyCorrect: values.filter((value) => value === -1).length,
    correctRateDifference: known.length ? sum(values) / known.length : null,
    coverageDifference: pairs.length ? sum(pairs.map(coverageDifference)) / pairs.length : null,
    lower95: interval[0], upper95: interval[1],
  };
}

export function discrepancies(rows) {
  return matchedPairs(rows, ['B2', 'B3']).filter(([one, two]) => outcome(one) !== outcome(two)).map(([one, two]) => ({
    caseId: one.caseId, family: one.family, repetition: one.repetition, groundTruth: one.truth, text: outcome(one),
    graph: outcome(two), textCorrect: resolved(one) ? correct(one) : null, graphCorrect: resolved(two) ? correct(two) : null,
    sameEvidence: one.evidenceDigest === two.evidenceDigest, textError: one.error, graphError: two.error,
  }));
}

export function perCase(rows) {
  return rows.map((row) => ({
    caseId: row.caseId, family: row.family, condition: row.condition, repetition: row.repetition,
    groundTruth: row.truth, prediction: row.prediction?.assessment ?? null, status: row.status,
    evidenceIds: row.prediction?.evidence_ids.join(' ') ?? null,
    endToEndCorrect: resolved(row) ? correct(row) : null, conclusive: conclusive(row),
    decisionMs: row.decisionMs, evidenceMs: row.evidenceMs, representationMs: row.representationMs,
    requestBytes: row.requestBytes, error: row.error,
  }));
}

export function tokenUsage(rows) {
  return rows.flatMap((row) => (row.attempts ?? []).map((attempt, index) => ({
    caseId: row.caseId, family: row.family, condition: row.condition, repetition: row.repetition, attempt: index + 1,
    issued: attempt.issued, receiptUnknown: attempt.receiptUnknown ?? false, httpStatus: attempt.status,
    attemptOutcome: attempt.outcome ?? (index === row.attempts.length - 1 ? row.status : 'failed'),
    usageReported: [attempt.usage?.inputTokens, attempt.usage?.outputTokens, attempt.usage?.totalTokens].every(Number.isSafeInteger),
    startedAt: attempt.startedAt, finishedAt: attempt.finishedAt, requestId: attempt.requestId, error: attempt.error,
    reportedModel: attempt.reportedModel, finishReason: attempt.finishReason, inputTokens: attempt.usage?.inputTokens,
    outputTokens: attempt.usage?.outputTokens, totalTokens: attempt.usage?.totalTokens, reasoningTokens: attempt.usage?.reasoningTokens,
    costRupiah: attempt.costRupiah, durationMs: attempt.durationMs, retryDelayMs: attempt.retryDelayMs,
  })));
}
