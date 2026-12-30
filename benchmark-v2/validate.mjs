import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../src/evaluation/labels.mjs';
import { B0, B1 } from './baselines.mjs';
import { assessmentPlan, payloadPair, validateAnswer } from './assessment.mjs';
import { collect } from './evidence.mjs';
import { authoringSeed, categories, domain, families, splits } from './families.mjs';
import { marker, materialize } from './materialize.mjs';
import { cases, contract, hash, stableHash } from './plan.mjs';
import { authoredTrial } from './reference.mjs';

const args = parseArgs({ options: { check: { type: 'boolean' } } }).values;
const root = fileURLToPath(new URL('../', import.meta.url));
const release = new URL('./manifests/', import.meta.url);
const instructions = (await readFile(new URL('./assessment.txt', import.meta.url), 'utf8')).trim();
const settings = JSON.parse(await readFile(new URL('./proposed-settings.json', import.meta.url), 'utf8'));
const truthLabels = [TRIGGERABLE, BLOCKED, UNRESOLVED];

function distribution(rows, key) {
  const counts = {};
  for (const row of rows) {
    const category = typeof key === 'function' ? key(row) : row[key];
    counts[category] = (counts[category] ?? 0) + 1;
  }
  return counts;
}

function checkDuplicate(map, signature, target, metadata) {
  const previous = map.get(signature);
  assert.ok(!previous || previous === target, `${metadata}: ${previous} and ${target}`);
  map.set(signature, target);
}

async function checkV1() {
  const checked = {};
  for (const file of ['experiments/configs/frozen-sha256.txt', 'experiments/logs/evaluation-01-run-sha256.txt']) {
    const lines = (await readFile(join(root, file), 'utf8')).trim().split(/\r?\n/);
    for (const line of lines) {
      const [expected, path] = line.split('  ');
      assert.equal(hash(await readFile(join(root, path))), expected, path);
    }
    checked[file] = lines.length;
  }
  return checked;
}

async function buildCase(spec) {
  const deployments = contract(spec);
  const trials = [];
  let visible;
  for (const settings of deployments.completions) {
    const materialized = await materialize(spec, settings);
    assert.equal(materialized.traces[spec.primary].depth, spec.depth);
    assert.equal(materialized.traces.left.path !== materialized.traces.right.path, spec.duplicate);
    const canonical = collect(spec, materialized);
    if (visible) assert.deepEqual(canonical, visible, `${spec.id} exposes a private completion`);
    visible = canonical;
    const observations = domain.map((request, index) => {
      const expectedReason = authoredTrial(spec, settings, index);
      const expected = { reason: expectedReason, marker: expectedReason === 'marker' ? marker : null,
        appearance: settings.accent ?? 'plain' };
      const actual = materialized.handle(Object.freeze([...request]));
      assert.deepEqual(actual, expected, `${spec.id}, request ${request.join('/')}, settings ${JSON.stringify(settings)}`);
      return { request, ...actual };
    });
    trials.push({ settings, fixtureHash: materialized.sha256, resolved: materialized.traces, observations });
  }
  const observations = trials.map((trial) => trial.observations.some(({ marker: value }) => value === marker));
  const label = observations.every(Boolean) ? TRIGGERABLE : observations.some(Boolean) ? UNRESOLVED : BLOCKED;
  const expectedLabel = { pass: TRIGGERABLE, block: BLOCKED, unknown: UNRESOLVED }[spec.scenario.event];
  assert.equal(label, expectedLabel, spec.id);
  if (label === UNRESOLVED) {
    assert.equal(deployments.uncertain, spec.scenario.control);
    assert.deepEqual(new Set(observations), new Set([true, false]));
  }
  if (label === BLOCKED) {
    const expectedCause = spec.scenario.control === 'binding' ? 'release' : spec.scenario.control;
    assert.ok(trials.some(({ observations: results }) => results.some(({ reason }) => reason === expectedCause)), spec.id);
  }
  const payloads = payloadPair(visible, instructions, settings);
  const { messages: textMessages, ...textSettings } = payloads.B2;
  const { messages: graphMessages, ...graphSettings } = payloads.B3;
  assert.deepEqual(textSettings, graphSettings);
  assert.deepEqual(Object.keys(textSettings).sort(), ['max_tokens', 'model', 'temperature']);
  assert.equal(textMessages[0].content, graphMessages[0].content);
  const evidenceBytes = {};
  const requestBytes = {};
  const requestDigests = {};
  for (const condition of ['B2', 'B3']) {
    const messages = payloads[condition].messages;
    assert.deepEqual(messages.map(({ role }) => role), ['system', 'user']);
    assert.equal(messages[0].content, instructions);
    const evidence = messages[1].content;
    assert.doesNotMatch(evidence, /oracle|ground[ -]?truth|\b(?:calibration|evaluation|development)\b|fixtureHash|observations|expectedReason|potentially triggerable|blocked under the stated conditions|candidateExploit/i);
    assert.ok(!evidence.includes(spec.id) && !evidence.includes(spec.family.key) && !evidence.includes(spec.family.name), spec.id);
    evidenceBytes[condition] = Buffer.byteLength(evidence);
    requestBytes[condition] = messages.reduce((total, { content }) => total + Buffer.byteLength(content), 0);
    requestDigests[condition] = stableHash(messages);
  }
  const example = { assessment: UNRESOLVED, evidence_ids: [visible.nodes[0].id], rationale: 'Local validator fixture.',
    uncertainty: 'Schema check only.' };
  const response = (content) => ({ issued: true, status: 200,
    raw: JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] }) });
  assert.equal(validateAnswer(visible, response(example)).status, 'ok');
  assert.equal(validateAnswer(visible, response({ ...example, evidence_ids: ['N99999'] })).status, 'invalid');
  const feature = {
    depth: spec.depth, duplicate: spec.duplicate, category: spec.family.category,
    withheld: Boolean(spec.withheld), anyUnspecified: Boolean(deployments.uncertain),
    relevantSettingUnspecified: Boolean(deployments.uncertain && deployments.uncertain !== 'accent'),
    recordedAbsentAccent: deployments.uncertain !== 'accent' && spec.absentAccent,
    evidenceSize500: Math.floor(evidenceBytes.B2 / 500) * 500,
    inventoryMatch: B0(visible).assessment === TRIGGERABLE,
  };
  const row = {
    caseId: spec.id, family: spec.family.key, partition: spec.family.partition, category: spec.family.category,
    publicContract: visible.nodes.find(({ kind }) => kind === 'deployment').value,
    layout: { mainDepth: spec.depth, multipleCopies: spec.duplicate },
    evidenceBytes, requestBytes, requestDigests, evidenceHash: stableHash(visible),
    fixtureHashes: trials.map(({ fixtureHash }) => fixtureHash),
  };
  return { row, visible, label, feature, trials, payloads };
}

const caseRecords = [];
const evidence = {};
const reference = {};
const diagnostics = [];
const fixtureSignatures = new Map();
const familySplits = new Map();
const familyProfiles = new Map();
const visibleGroups = new Map();
const nonHeldOutPredictions = [];
const modelPayloads = new Map();
const validationFailures = [];
for (const spec of cases) {
  try {
    checkDuplicate(familySplits, spec.family.key, spec.family.partition, 'Family crosses partitions');
    const data = await buildCase(spec);
    const { row, visible, label, feature, trials } = data;
    const signature = stableHash([...row.fixtureHashes].sort());
    checkDuplicate(fixtureSignatures, signature, spec.id, 'Duplicate ground-truth fixture');
    const previous = visibleGroups.get(row.evidenceHash) ?? [];
    assert.ok(previous.every(({ family }) => family === row.family), `Same evidence used across families: ${spec.id}`);
    visibleGroups.set(row.evidenceHash, [...previous, { family: row.family, id: spec.id, label }]);
    if (spec.id.endsWith('-1')) {
      const outcomes = trials[0].observations.map(({ marker: value }) => value ? '1' : '0').join('');
      const opposite = outcomes.replace(/[01]/g, (digit) => digit === '0' ? '1' : '0');
      const normalized = [outcomes, opposite].sort()[0];
      checkDuplicate(familyProfiles, `${spec.family.category}/${normalized}`, spec.family.key, 'Same-category duplicate/complement profile');
    }
    caseRecords.push(row);
    evidence[spec.id] = visible;
    modelPayloads.set(spec.id, data.payloads);
    reference[spec.id] = { family: row.family, label, trials };
    diagnostics.push({ id: spec.id, split: row.partition, label, ...feature });
    if (spec.family.partition !== 'evaluation') {
      nonHeldOutPredictions.push({ id: spec.id, partition: row.partition, truth: label, B0: B0(visible).assessment, B1: B1(visible).assessment });
    }
  } catch (error) {
    validationFailures.push({ id: spec.id, error: error.message });
  }
}
if (validationFailures.length) {
  console.error(JSON.stringify(validationFailures, null, 2));
  throw new Error(`${validationFailures.length} case(s) failed the local validation checks`);
}

assert.equal(caseRecords.length, 240);
assert.equal(familySplits.size, 60);
assert.equal(familyProfiles.size, 60);
assert.deepEqual(distribution(caseRecords, 'family'), Object.fromEntries(families.map(({ key }) => [key, 4])));
for (const family of families) assert.equal(reference[`${family.key}-1`].label, TRIGGERABLE, 'Missing positive family control');
const distributions = {};
for (const [index, split] of splits.entries()) {
  const rows = caseRecords.filter(({ partition }) => partition === split);
  const results = diagnostics.filter((item) => item.split === split);
  const labels = distribution(results, 'label');
  const heldOut = split === 'evaluation';
  assert.deepEqual(truthLabels.map((item) => labels[item]), heldOut ? [64, 64, 16] : [22, 22, 4]);
  const category = distribution(rows, 'category');
  assert.deepEqual(category, Object.fromEntries(categories.map(({ id, split: planned }) => [id, planned[index] * 4])));
  const masked = distribution(results.filter(({ withheld }) => withheld), 'label');
  assert.deepEqual(masked, { [TRIGGERABLE]: heldOut ? 14 : 5, [BLOCKED]: heldOut ? 14 : 5 });
  distributions[split] = { cases: rows.length, families: new Set(rows.map(({ family }) => family)).size, labels, category, withheld: masked };
}
assert.deepEqual(distribution(diagnostics.filter(({ split, label }) => split === 'evaluation' && label === UNRESOLVED), 'category'),
  { resource: 4, preference: 4, action: 3, render: 2, budget: 3 });
assert.deepEqual(distribution(caseRecords.filter(({ caseId }) => caseId.endsWith('-1')), ({ layout }) => layout.mainDepth), { 1: 20, 2: 20, 3: 20 });
assert.equal(caseRecords.filter(({ caseId, layout }) => caseId.endsWith('-1') && layout.multipleCopies).length, 24);
const plan = assessmentPlan(caseRecords, settings, modelPayloads);
assert.deepEqual(distribution(plan, 'condition'), { B0: 144, B1: 144, B2: 432, B3: 432 });
assert.equal(new Set(plan.map(({ caseId, condition, repetition }) => `${caseId}/${condition}/${repetition}`)).size, plan.length);

const auditCategories = {};
for (const field of ['category', 'depth', 'duplicate', 'withheld', 'anyUnspecified', 'relevantSettingUnspecified',
  'recordedAbsentAccent', 'inventoryMatch', 'evidenceSize500']) {
  const groups = Object.groupBy(diagnostics, (row) => row[field]);
  auditCategories[field] = Object.fromEntries(Object.entries(groups).map(([value, rows]) => [value, distribution(rows, 'label')]));
}
const summary = {
  schema: 'ghostdependency-v2-candidate/1', authoringSeed, runtime: process.version,
  counts: distributions, duplicateFixtureCount: caseRecords.length - fixtureSignatures.size,
  nearDuplicateProfiles: families.length - familyProfiles.size,
  withinFamilyEvidenceCollisions: [...visibleGroups.values()].filter((group) => group.length > 1),
  validation: { cases: caseRecords.length, deploymentCompletions: Object.values(reference).reduce((n, { trials }) => n + trials.length, 0),
    entryPointAssertions: Object.values(reference).reduce((n, { trials }) => n + trials.length * domain.length, 0),
    roundTrips: caseRecords.length * 2, responseSchemaChecks: caseRecords.length * 2,
    approach: 'Authored public-input expectations cross-checked against materialized Node handlers. Independent human review pending.',
  },
  shortcuts: auditCategories,
  earlyBaselineResults: nonHeldOutPredictions,
  preservedV1: await checkV1(),
};

const files = new Map(Object.entries({
  'dataset.json': { schema: summary.schema, authoringSeed, families: families.map(({ policy, ...family }) => family), cases: caseRecords },
  'evidence.json': evidence,
  'reference-private.json': reference,
  'validation.json': summary,
  'assessment-plan.json': { settings, slots: plan },
}).map(([name, data]) => [name, `${JSON.stringify(data, null, 2)}\n`]));
const sourcePaths = [
  'assessment.mjs', 'assessment.txt', 'baselines.mjs', 'evidence.mjs', 'families.mjs', 'fixture/handler.cjs', 'materialize.mjs',
  'plan.mjs', 'proposed-settings.json', 'reference.mjs', 'validate.mjs',
];
const sourceHashes = await Promise.all(sourcePaths.map(async (name) =>
  `${hash(await readFile(new URL(name, import.meta.url)))}  benchmark-v2/${name}`));
const datasetHashes = [...files].map(([name, value]) => `${hash(value)}  benchmark-v2/manifests/${name}`);
const shared = ['src/baselines/rules.mjs', 'src/evaluation/labels.mjs', 'src/llm/response.mjs', 'src/representations/render.mjs'];
const sharedHashes = await Promise.all(shared.map(async (name) => `${hash(await readFile(join(root, name)))}  ${name}`));
files.set('SHA256SUMS', `${[...sourceHashes, ...datasetHashes, ...sharedHashes].join('\n')}\n`);
await mkdir(release, { recursive: true });
for (const [name, value] of files) {
  const target = new URL(name, release);
  if (args.check) assert.equal(hash(await readFile(target)), hash(value), `Candidate artifact differs: ${name}`);
  else await writeFile(target, value);
}
console.log(JSON.stringify({ ...summary.validation, splits: distributions, preservedV1: summary.preservedV1,
  replay: args.check ? 'identical manifest bytes' : 'candidate manifests written' }, null, 2));
