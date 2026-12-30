import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { cases, materialize } from '../benchmark/fixtures/materialize.mjs';
import { oracle } from '../benchmark/ground-truth/oracle.mjs';
import { at, readJson } from '../src/files.mjs';
import { digest, evidenceFingerprints, fingerprints, hashListing, oracleSnapshot } from '../src/evaluation/freeze.mjs';
import { collect } from '../src/evidence/collect.mjs';
import { validateConfig } from '../src/llm/provider.mjs';
import { equivalentRepresentations } from '../src/representations/render.mjs';

const [approvedBy, freeze, batch] = process.argv.slice(2);
assert.ok(approvedBy?.trim() && freeze === '--freeze-approved' && batch === '--batch-approved',
  'Record prior researcher approval for both freeze and the model batch');
const config = validateConfig(await readJson(at('experiments/configs/evaluation.json')));
const evaluation = cases('evaluation');
const development = cases('development');
assert.equal(new Set([...development, ...evaluation].map(({ id }) => id)).size, development.length + evaluation.length);
const developmentFamilies = new Set(development.map(({ family }) => family));
assert.ok(evaluation.every(({ family }) => !developmentFamilies.has(family)));
const snapshot = await readJson(at(oracleSnapshot));
assert.deepEqual(snapshot.map(({ caseId }) => caseId), evaluation.map(({ id }) => id));
const caseEvidence = {};
for (const [index, spec] of evaluation.entries()) {
  const independentlyVerified = await oracle(spec);
  const { status, independentlyEnumeratedResolutionPaths, availableEvidence, ...expected } = snapshot[index];
  assert.equal(status, 'passed');
  assert.deepEqual(independentlyVerified, expected, `Ground truth changed for ${spec.id}`);
  const record = await collect(await materialize(spec), spec.hidden);
  assert.deepEqual(record, availableEvidence);
  const representations = equivalentRepresentations(record);
  for (const message of Object.values(representations)) {
    assert.ok(!message.includes(spec.id) && !message.includes(spec.family) && !message.includes(spec.application));
    assert.doesNotMatch(message, /ground.truth|oracle|expectations\.mjs|potentially triggerable|blocked under the stated conditions|unresolved/i);
  }
  caseEvidence[spec.id] = evidenceFingerprints(record, representations);
}
const record = {
  approvedBy, freezeApproved: true, batchApproved: true, createdAt: new Date().toISOString(),
  experimentId: 'evaluation-01',
  maxModelSlots: evaluation.length * 2 * config.repetitions, maxAttempts: config.maxAttempts,
  modelSettings: config,
  preflight: { oracleCasesVerified: evaluation.length, evidencePairsRoundTripped: evaluation.length, separateFamilySplits: true,
    modelEvidenceContainsCaseOrFamilyIds: false, modelEvidenceContainsTruthOrOracleOutcomes: false },
  caseEvidence,
  files: await fingerprints(),
};
const raw = `${JSON.stringify(record, null, 2)}\n`;
const hash = digest(raw);
await writeFile(at('experiments/configs/freeze.json'), raw, { flag: 'wx' });
await writeFile(at('experiments/configs/frozen-sha256.txt'), hashListing(record.files, hash), { flag: 'wx' });
console.log(`Frozen ${evaluation.length} oracle-verified cases and evidence pairs for ${record.maxModelSlots} model slots.`);
console.log(`Freeze SHA-256 ${hash}`);
