import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { oracle } from '../benchmark/ground-truth/oracle.mjs';
import { cases } from '../benchmark/fixtures/materialize.mjs';
import { optionalJson } from '../src/evaluation/checkpoint.mjs';
import { checkFreeze, digest, oracleSnapshot } from '../src/evaluation/freeze.mjs';
import { chart, csv, markdownTable, output } from '../src/evaluation/export.mjs';
import { conditionNames, confusion, consistency, discrepancies, metricRows, paired, perCase, tokenUsage } from '../src/evaluation/metrics.mjs';
import { at, readJson } from '../src/files.mjs';

const id = process.argv[2] ?? '';
assert.match(id, /^[a-z\d][a-z\d-]{1,63}$/);
const run = at('experiments/runs', id);
const completion = await readJson(join(run, 'completion.json'));
const { design, runtime, startedAt } = await readJson(join(run, 'manifest.json'));
const evaluation = design.config.split === 'evaluation';
const specs = new Map(cases(design.config.split).map((spec) => [spec.id, spec]));
for (const [name, hash] of Object.entries(design.files)) {
  if (name.startsWith('benchmark/')) assert.equal(digest(await readFile(at(name))), hash, `Benchmark file changed: ${name}`);
}
const truth = new Map();
let frozen;
if (evaluation) {
  frozen = await checkFreeze(id, design.plan.filter(({ condition }) => ['B2', 'B3'].includes(condition)).length, design.config.maxAttempts);
  assert.equal(frozen.hash, design.freeze);
  const records = await readJson(at(oracleSnapshot));
  for (const { caseId, label, status } of records) {
    assert.equal(status, 'passed');
    truth.set(caseId, label);
  }
} else {
  for (const caseId of new Set(design.plan.map(({ caseId }) => caseId))) truth.set(caseId, (await oracle(specs.get(caseId))).label);
}
const results = [];
const prompt = (await readFile(at('prompts/assessment.txt'), 'utf8')).trim();
for (const slot of design.plan) {
  const slotId = `${slot.caseId}-${slot.condition}-r${slot.repetition}`;
  const checkpoint = await optionalJson(join(run, 'slots', `${slotId}.json`));
  assert.ok(checkpoint, 'A completed run must account for every planned slot');
  for (const [key, value] of Object.entries(slot)) assert.equal(checkpoint[key], value);
  assert.ok(truth.has(slot.caseId));
  if (evaluation) {
    const expected = frozen.record.caseEvidence[slot.caseId];
    assert.equal(checkpoint.evidenceDigest, expected.canonical);
    if (checkpoint.attempts) {
      const { messages, requestDigest } = await readJson(join(run, 'requests', `${slotId}.json`));
      assert.equal(requestDigest, checkpoint.requestDigest);
      assert.deepEqual(messages.map(({ role }) => role), ['system', 'user']);
      assert.equal(messages[0].content, prompt);
      assert.equal(digest(messages[1].content), expected[slot.condition === 'B2' ? 'text' : 'graph']);
      for (const [index, attempt] of checkpoint.attempts.entries()) {
        const raw = await readJson(join(run, 'raw', `${slotId}-a${index + 1}.json`));
        for (const field of ['issued', 'status', 'startedAt', 'durationMs', 'finishedAt', 'requestId', 'usage']) {
          assert.deepEqual(raw[field], attempt[field], `Mismatched raw attempt field: ${field}`);
        }
      }
    }
  }
  results.push({ ...checkpoint, truth: truth.get(slot.caseId) });
}
const summary = metricRows(results);
const tokens = tokenUsage(results);
const casesCsv = perCase(results);
const models = results.some(({ condition }) => condition === 'B2');
const contrasts = [paired(results, ['B0', 'B1']), ...(models ? [
  paired(results, ['B1', 'B2']), paired(results, ['B1', 'B3']),
  paired(results, ['B2', 'B3'], { bootstrap: evaluation }),
  paired(results, ['B2', 'B3'], { validOnly: true }),
] : [])];
const differences = models ? discrepancies(results) : [];
const base = evaluation ? at('results') : at('results/development', id);
const metricPath = (name) => join(base, 'metrics', name);
const mode = evaluation ? 'Held-out synthetic evaluation' : 'Synthetic development run';
const subtitle = `${mode} · ${truth.size} cases · ${new Set(design.plan.map(({ family }) => family)).size} families`;
await Promise.all([
  csv(metricPath('summary.csv'), summary),
  csv(metricPath('per-case-results.csv'), casesCsv),
  csv(metricPath('token-usage.csv'), tokens, tokens.length ? undefined : ['caseId', 'family', 'condition', 'repetition', 'attempt',
    'issued', 'receiptUnknown', 'httpStatus', 'reportedModel', 'finishReason', 'inputTokens',
    'outputTokens', 'totalTokens', 'reasoningTokens', 'costRupiah', 'durationMs', 'retryDelayMs']),
  csv(metricPath('confusion-matrix.csv'), confusion(results)),
  csv(metricPath('paired-comparisons.csv'), contrasts),
  ...(models ? [
    csv(metricPath('consistency-by-case.csv'), consistency(results)),
    csv(metricPath('representation-discrepancies.csv'), differences, ['caseId', 'family', 'repetition', 'groundTruth',
      'text', 'graph', 'textCorrect', 'graphCorrect', 'sameEvidence', 'textError', 'graphError']),
  ] : []),
  output(join(base, 'figures', 'accuracy-and-coverage.svg'), chart(summary, {
    title: 'Assessment accuracy and coverage', subtitle,
    keys: [['end_to_end_correct', 'Correct assessments'], ['resolved_truth_coverage', 'Conclusive assessments']],
    caption: 'Denominator: all slots with independently resolved ground truth. Labels show exact counts.',
  })),
  ...(models ? [output(join(base, 'figures', 'token-consumption.svg'), chart(summary, {
    title: 'Provider-reported token consumption', subtitle,
    keys: [['observed_inputTokens', 'Input tokens'], ['observed_outputTokens', 'Output tokens']],
    caption: 'Totals include all issued attempts reporting the relevant usage field. See token-usage.csv for counts.',
    tokenScale: true,
  }))] : []),
  ...(models ? [output(join(base, 'figures', 'response-validity-and-consistency.svg'), chart(
    summary.filter(({ condition }) => condition === 'B2' || condition === 'B3'), {
      title: 'Model response validity and consistency', subtitle,
      keys: [['response_validity', 'Valid responses'], ['repeat_agreement', 'Agreement across repetitions']],
      caption: 'Validity uses all slots. Agreement uses pairs of attempted outcomes within the same case.',
    }))] : []),
]);

const record = (condition, key) => summary.find((row) => row.condition === condition && row.metric === key);
const ratio = (condition, key) => {
  const row = record(condition, key);
  return row?.value === null || !row ? '—' : `${(row.value * 100).toFixed(1)}% (${row.numerator}/${row.denominator})`;
};
const observed = (condition, key) => {
  const row = record(condition, key);
  return row?.value === null || !row ? '—' : `${row.value.toLocaleString('en-US')} (${row.denominator} attempts)`;
};
const timing = (condition, key) => {
  const row = record(condition, key);
  return row?.value === null || !row ? '—' : `${row.value.toLocaleString('en-US', { maximumFractionDigits: 3 })} ms (${row.denominator} slots)`;
};
const rows = Object.keys(conditionNames).filter((condition) => results.some((row) => row.condition === condition));
const pp = (value) => value === null ? '—' : `${(value * 100).toFixed(1)} pp`;
const report = [
  `# ${mode} results`, '',
  `Experiment \`${id}\` ran from ${startedAt} to ${completion.finishedAt} with Node.js ${runtime.node} on ${runtime.platform}. The ${truth.size} authored cases contained ${results.length} planned assessment slots across ${rows.length} conditions. ${evaluation ? 'This is a preliminary controlled synthetic benchmark. Its results describe application-observable return markers under the documented local conditions.' : 'This run was used for development and prompt review.'}`, '',
  ...(evaluation ? [`Frozen SHA-256 \`${frozen.hash}\`. The analysis verified the saved evidence against its frozen hashes for every model slot. Ground truth came from the separately verified frozen oracle record.`, ''] : []),
  '## All planned assessments', '',
  markdownTable(['Condition', 'Precision', 'Recall', 'F1', 'Resolved-truth coverage', 'Selective accuracy', 'End-to-end correct'],
    rows.map((condition) => [condition, ...['precision', 'recall', 'f1', 'resolved_truth_coverage', 'selective_accuracy', 'end_to_end_correct'].map((key) => ratio(condition, key))])), '',
  'Precision, recall and F1 use resolved truth. Selective accuracy uses conclusive predictions on resolved truth. Missing or failed decisions lower end-to-end correct rates. B0 maps advisory matches to positive predictions only for this comparison.', '',
  markdownTable(['Condition', 'Valid', 'Coverage', 'Unresolved', 'Invalid', 'Failed', 'Unattempted'],
    rows.map((condition) => [condition, ...['response_validity', 'assessment_coverage', 'unresolved_rate', 'invalid_rate', 'failed_rate', 'unattempted_rate'].map((key) => ratio(condition, key))])), '',
  '## Valid-response analysis', '',
  'This subset uses resolved truth and schema-valid responses. It retains valid unresolved assessments as abstentions. Coverage uses the same subset. B0 and B1 produce structured decisions locally.', '',
  markdownTable(['Condition', 'Precision', 'Recall', 'F1', 'Coverage', 'Correct'],
    rows.map((condition) => [condition, ...['valid_precision', 'valid_recall', 'valid_f1', 'valid_resolved_truth_coverage', 'valid_end_to_end_correct'].map((key) => ratio(condition, key))])), '',
  '## Paired comparisons', '',
  markdownTable(['Reference', 'Treatment', 'Population', 'Pairs', 'Resolved pairs/families', 'Correct only, treatment/reference', 'Correct-rate difference', 'Coverage difference', 'Family-bootstrap 95% interval'],
    contrasts.map((row) => [row.reference, row.treatment, row.population, row.pairs, `${row.resolvedPairs}/${row.resolvedFamilies}`,
      `${row.treatmentOnlyCorrect}/${row.referenceOnlyCorrect}`, pp(row.correctRateDifference), pp(row.coverageDifference),
      row.lower95 === null ? '—' : `${pp(row.lower95)} to ${pp(row.upper95)}`])), '',
  ...(evaluation ? ['The primary contrast resamples complete fixture families across 10,000 seeded bootstrap samples with variants and repetitions retained inside each cluster. The interval is descriptive.', ''] : []),
  '## Runtime and token consumption', '',
  markdownTable(['Condition', 'Median decision time', '95th percentile decision time'],
    rows.map((condition) => [condition, timing(condition, 'analysis_time_p50'), timing(condition, 'analysis_time_p95')])), '',
  ...(models ? [
    `The requested model was \`${design.config.model}\`, with temperature ${design.config.temperature}, a maximum of ${design.config.maxTokens} output tokens, ${design.config.repetitions} planned repetition(s) and concurrency ${design.config.concurrency}. Provider-reported usage includes output reasoning tokens where supplied.`, '',
    markdownTable(['Condition', 'Input tokens', 'Output tokens', 'Repeat agreement', 'Agreement on conclusive pairs'],
      ['B2', 'B3'].map((condition) => [condition, observed(condition, 'observed_inputTokens'), observed(condition, 'observed_outputTokens'),
        ratio(condition, 'repeat_agreement'), ratio(condition, 'conclusive_repeat_agreement')])), '',
    markdownTable(['Condition', 'Valid first attempts', 'Valid retries', 'Attempt failures', 'Truncated attempts', 'Total-token usage available'],
      ['B2', 'B3'].map((condition) => [condition, ...['first_attempt_validity', 'valid_after_retry',
        'transport_failure_attempt_rate', 'truncation_attempt_rate', 'observed_totalTokens_coverage'].map((key) => ratio(condition, key))])), '',
    `Text and graph yielded different outcomes on ${differences.length} of ${contrasts.find(({ reference, treatment, population }) => reference === 'B2' && treatment === 'B3' && population === 'all matched slots').pairs} matched slots. See the discrepancy table for the frozen case IDs and categories.`, '',
  ] : []),
  'The result tables include complete confusion, timings, token consumption and a row for each planned assessment slot. See the reproducibility guide for how to regenerate the outputs.', '',
];
await output(evaluation ? at('reports/research-results.md') : join(base, 'research-results.md'), report.join('\n'));
console.log(`Wrote ${mode.toLowerCase()} metrics and figures for ${id}`);
