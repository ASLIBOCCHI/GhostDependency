import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { at, readJson } from '../../src/files.mjs';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../../src/evaluation/labels.mjs';
import { contract, materialize, palette } from '../fixtures/materialize.mjs';
import expectations from './expectations.mjs';

const blockingReasons = new Set([
  'disabled', 'guard', 'suppressed', 'different-input', 'alternate-operation', 'version-without-marker',
]);

export async function oracle(spec) {
  const base = await materialize(spec);
  const lock = await readJson(join(base, 'package-lock.json'));
  const require = createRequire(join(base, 'app.cjs'));
  const app = require(join(base, 'package.json'));
  const positiveControls = [];
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (pkg.name !== palette) continue;
    const dependency = require(join(base, path, 'index.cjs'));
    const marked = pkg.version.startsWith('1.');
    assert.deepEqual(dependency.preview('blue'), marked
      ? { status: 'marked', observed: true }
      : { status: 'version-without-marker', observed: false }, `${spec.id}: package control ${path}`);
    assert.equal(dependency.preview('red').observed, false, `${spec.id}: package negative control ${path}`);
    positiveControls.push({ path, version: pkg.version, observed: marked });
  }
  assert.ok(positiveControls.length);
  const configs = spec.completions ?? [spec.config];
  const expected = spec.completions ? expectations[spec.id] : [expectations[spec.id]];
  assert.equal(configs.length, expected.length, `${spec.id}: completion count`);
  const trials = [];
  for (const [index, config] of configs.entries()) {
    const location = spec.completions ? await materialize(spec, config) : base;
    const { handle } = require(join(location, 'app.cjs'));
    const outcomes = contract.inputs.map((input, inputIndex) => {
      const status = expected[index][inputIndex];
      assert.ok(status === 'marked' || blockingReasons.has(status), `${spec.id}: affirmative oracle expectation`);
      const outcome = handle(input);
      assert.deepEqual(outcome, { status, observed: status === 'marked' }, `${spec.id}: input ${input}, completion ${index}`);
      return { input, ...outcome };
    });
    trials.push({ config, outcomes, observed: outcomes.some((outcome) => outcome.observed) });
  }
  if (spec.completions) assert.deepEqual(new Set(trials.map(({ observed }) => observed)), new Set([true, false]), spec.id);
  return {
    caseId: spec.id, application: app.name, applicationVersion: app.version, family: spec.family, split: spec.split,
    installation: lock.packages, configuration: spec.config, expected, trials, positiveControls,
    label: spec.completions ? UNRESOLVED : trials[0].observed ? TRIGGERABLE : BLOCKED,
    provenance: { specification: 'benchmark/ground-truth/expectations.mjs', execution: 'benchmark/ground-truth/oracle.mjs' },
    limitations: spec.limitations,
  };
}
