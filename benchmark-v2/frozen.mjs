import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { at, readJson } from '../src/files.mjs';
import { assessmentPlan, payloadPair } from './assessment.mjs';
import { hash, stableHash } from './plan.mjs';

export const releasePath = 'experiments/configs/evaluation-02-freeze';
export const freezePath = `${releasePath}/freeze.json`;
export const candidatePath = 'benchmark-v2/manifests/SHA256SUMS';
export const approvedCandidate = '0c8a44c990081884c4ca7a1093ce4f1626350304330cc0377fcf245a027a625a';

export async function verifyFiles(files) {
  for (const [path, digest] of Object.entries(files)) {
    assert.equal(hash(await readFile(at(path))), digest, `Frozen input changed: ${path}`);
  }
}

export function checksumList(bytes) {
  const files = {};
  for (const line of bytes.toString('utf8').trim().split(/\r?\n/)) {
    const match = /^([a-f\d]{64})  ([\w./-]+)$/.exec(line);
    assert(match && !match[2].startsWith('/') && !match[2].split('/').includes('..') && !Object.hasOwn(files, match[2]));
    files[match[2]] = match[1];
  }
  return files;
}

export async function prepareRequests() {
  const settings = await readJson(at('benchmark-v2/proposed-settings.json'));
  const { cases } = await readJson(at('benchmark-v2/manifests/dataset.json'));
  const evidence = await readJson(at('benchmark-v2/manifests/evidence.json'));
  const planned = await readJson(at('benchmark-v2/manifests/assessment-plan.json'));
  const instructions = (await readFile(at('benchmark-v2/assessment.txt'), 'utf8')).trim();
  assert.deepEqual(planned.settings, settings);
  const payloads = new Map();
  for (const row of cases) {
    assert.equal(stableHash(evidence[row.caseId]), row.evidenceHash, `Evidence hash differs: ${row.caseId}`);
    if (row.partition === 'evaluation') payloads.set(row.caseId, payloadPair(evidence[row.caseId], instructions, settings));
  }
  assert.deepEqual(assessmentPlan(cases, settings, payloads), planned.slots, 'Prepared requests differ from the frozen schedule');
  return { settings, plan: planned.slots, cases, evidence, payloads };
}

export async function readFreeze() {
  const bytes = await readFile(at(freezePath));
  const record = JSON.parse(bytes);
  const files = checksumList(await readFile(at(releasePath, 'frozen-sha256.txt')));
  const digest = hash(bytes);
  assert.equal(files[freezePath], digest, 'Freeze record digest differs');
  assert.deepEqual(files, { [freezePath]: digest, ...record.files }, 'Freeze checksum list differs');
  assert.equal(record.experimentId, 'evaluation-02');
  assert.equal(record.freezeApproved, true);
  assert.equal(record.batchApproved, false);
  assert.equal(record.files[candidatePath], approvedCandidate);
  await verifyFiles(record.files);
  return { record, digest };
}
