import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { at, readJson } from '../src/files.mjs';
import { optionalJson } from '../src/evaluation/checkpoint.mjs';
import { loadCatalog } from '../review-dashboard/catalog.mjs';
import { approvedCandidate, candidatePath, checksumList, freezePath, prepareRequests, releasePath, verifyFiles } from './frozen.mjs';
import { hash } from './plan.mjs';

const review = '.work/human-review';
const receiptPath = `${review}/v2-researcher-study-lead-authorization.json`;
const proposedEvidence = '.work/v2-final-preflight/evidence-target-proposed-20261224.json';
const lockedBackup = `${review}/review-state.backup-cohort-locked-20261224-122135-136Z.json`;
const supplementary = `${review}/supplementary-justifications.jsonl`;
const runtimeLedger = 'benchmark-v2/manifests/reference-private.json';
const copyReceipt = `${releasePath}/researcher-authorization.json`;
const copyEvidence = `${releasePath}/approved-evidence-target.json`;
const copyRuntime = `${releasePath}/runtime-reference.json`;
const candidate = await readFile(at(candidatePath));
assert.equal(hash(candidate), approvedCandidate);
const files = checksumList(candidate);
await verifyFiles(files);
const v1 = ['experiments/configs/frozen-sha256.txt', 'experiments/logs/evaluation-01-run-sha256.txt'];
for (const [index, path] of v1.entries()) {
  const contents = await readFile(at(path), 'utf8');
  const entries = checksumList(contents.split(/\r?\n/).filter(line => /^[a-f\d]{64}  /.test(line)).join('\n'));
  assert.equal(Object.keys(entries).length, [32, 626][index]);
  await verifyFiles(entries);
}

const receiptBytes = await readFile(at(receiptPath));
const receipt = JSON.parse(receiptBytes);
assert.equal(receipt.role, 'researcher-and-study-lead');
assert.equal(receipt.approvals.freeze, true);
assert.equal(receipt.approvals.providerBatch, false);
for (const name of ['supplementaryRecords', 'legacyExceptions', 'calculatorLimitation', 'evidenceLedger', 'scoringPackage', 'runtimeEvidence']) {
  assert.equal(receipt.approvals[name], true, `Missing explicit approval: ${name}`);
}
assert.deepEqual(receipt.legacyConfirmationExceptions, ['H001', 'H002']);
assert.equal(receipt.calculatorCaseCoverage, 'unknown');
assert.equal(await optionalJson(at(review, 'owner.lock')), null, 'Stop the review dashboard before snapshot verification');
const live = await readFile(at(review, 'review-state.json'));
const backup = await readFile(at(lockedBackup));
assert(live.equals(backup), 'Live blind review state differs from the approved locked snapshot');
assert.equal(hash(backup), receipt.approvedInputs.lockedReviewSha256);
const state = JSON.parse(backup);
const catalog = loadCatalog();
assert.equal(state.snapshot, catalog.snapshot);
const reviewed = new Map();
for (const actor of Object.values(state.actors).filter(a => a.role === 'reviewer')) {
  assert.equal(actor.assigned.length, 85);
  const decisions = actor.assigned.map(id => [id, actor.drafts[id]]);
  assert.equal(actor.lock.digest, hash(JSON.stringify({ snapshot: catalog.snapshot, reviewer: actor.id, decisions })));
  assert.equal(actor.lock.digest, receipt.approvedInputs.submissionSha256[actor.id]);
  assert.deepEqual(state.events.filter(e => e.kind === 'blind_locked' && e.actor === actor.id),
    [{ kind: 'blind_locked', actor: actor.id, ...actor.lock }]);
  for (const [id, draft] of decisions) {
    assert(!reviewed.has(id));
    reviewed.set(id, { reviewer: actor.id, draft, lockedAt: actor.lock.at });
  }
}
assert.deepEqual([...reviewed.keys()].sort(), [...catalog.ids].sort());
assert.deepEqual([...reviewed].filter(([, { draft }]) => draft.justificationConfirmed !== true).map(([id]) => id),
  receipt.legacyConfirmationExceptions);
const disputes = catalog.ids.flatMap(id => {
  const e = catalog.reconciliation(id).proposed;
  return reviewed.get(id).draft.assessment === e ? [] : [{ caseId: id, decision: 'retain-reference', e }];
});
assert.equal(disputes.length, 14);
assert.deepEqual(receipt.adjudications, disputes);
const notesBytes = await readFile(at(supplementary));
assert.equal(hash(notesBytes), receipt.approvedInputs.supplementarySha256);
const notes = notesBytes.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
assert.equal(notes.length, 69);
assert.equal(new Set(notes.map(n => n.caseId)).size, 69);
for (const note of notes) {
  const row = reviewed.get(note.caseId);
  assert(row && row.reviewer === note.reviewer && row.draft.assessment === note.lockedAssessment);
  assert(note.approved === true && note.kind === 'post-lock-supplement');
  assert(note.submittedAt >= row.lockedAt && new Date(note.submittedAt).toISOString() === note.submittedAt);
}

const prepared = await prepareRequests();
const evidenceBytes = await readFile(at(proposedEvidence));
const runtimeBytes = await readFile(at(runtimeLedger));
assert.equal(hash(evidenceBytes), receipt.approvedInputs.evidenceSha256);
assert.equal(hash(runtimeBytes), receipt.approvedInputs.runtimeSha256);
const ledger = JSON.parse(evidenceBytes);
assert.equal(ledger.worksheetSnapshot, catalog.snapshot);
assert.equal(ledger.rows.length, 240);
const rowsByCase = new Map(ledger.rows.map(row => [row.caseId, row]));
assert.equal(rowsByCase.size, 240);
for (const { caseId, evidenceHash } of prepared.cases) {
  const row = rowsByCase.get(caseId);
  assert(row && row.evidenceHash === evidenceHash && ['P', 'B', 'U'].includes(row.e));
}
for (const id of catalog.ids) {
  const ref = catalog.reconciliation(id), row = rowsByCase.get(ref.caseId);
  assert.equal(row.e, ref.proposed);
  assert.equal(row.worksheetId, id);
}
assert.equal(prepared.plan.length, 1152);
const modelSlots = prepared.plan.filter(s => s.bodySha256).length;
assert.equal(modelSlots, 864);
assert.equal(await optionalJson(at('experiments/runs/evaluation-02/manifest.json')), null);
for (const [path, digest] of Object.entries(receipt.approvedInputs.scoringFiles)) {
  assert.equal(hash(await readFile(at(path))), digest);
  files[path] = digest;
}
Object.assign(files, {
  [candidatePath]: hash(candidate), [lockedBackup]: hash(backup), [supplementary]: hash(notesBytes),
  [copyReceipt]: hash(receiptBytes), [copyEvidence]: hash(evidenceBytes), [copyRuntime]: hash(runtimeBytes),
});
for (const path of ['benchmark-v2/freeze.mjs', 'benchmark-v2/frozen.mjs', 'benchmark-v2/record-run.mjs', 'benchmark-v2/run.mjs',
  'src/files.mjs', 'src/evaluation/checkpoint.mjs', 'src/llm/provider.mjs', 'tests/v2-run-recording.test.mjs']) {
  files[path] = hash(await readFile(at(path)));
}
const record = {
  schema: 'ghostdependency-v2-freeze/1', experimentId: 'evaluation-02', createdAt: new Date().toISOString(),
  freezeApproved: true, batchApproved: false, approvalReceipt: copyReceipt, plannedSlots: prepared.plan.length, modelSlots,
  modelSettings: prepared.settings, evidenceReference: copyEvidence, runtimeReference: copyRuntime,
  evidenceReferenceDisposition: 'approved-as-submitted',
  analysis: { seed: 20261221, draws: 10000, unit: 'application-family' }, runtime: receipt.runtime, files,
};
const bytes = `${JSON.stringify(record, null, 2)}\n`;
const digest = hash(bytes);
await mkdir(at(releasePath), { mode: 0o700 });
for (const [path, contents] of [[copyReceipt, receiptBytes], [copyEvidence, evidenceBytes], [copyRuntime, runtimeBytes],
  [freezePath, bytes], [`${releasePath}/frozen-sha256.txt`, Object.entries({ [freezePath]: digest, ...files })
    .map(([path, digest]) => `${digest}  ${path}`).join('\n') + '\n']]) {
  await writeFile(at(path), contents, { flag: 'wx', mode: 0o600 });
}
console.log(`Frozen ${record.experimentId}: ${digest}`);
