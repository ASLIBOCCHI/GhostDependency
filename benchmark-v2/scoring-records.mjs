import assert from 'node:assert/strict';
import { join } from 'node:path';
import { optionalJson } from '../src/evaluation/checkpoint.mjs';
import { stableHash } from './plan.mjs';

export function recordingSlotId({ caseId, condition, repetition }) {
  assert.match(caseId, /^[a-z\d][a-z\d-]*$/);
  assert.match(condition, /^B[0-3]$/);
  assert(Number.isSafeInteger(repetition) && repetition > 0, 'Invalid slot repetition');
  return `${caseId}-${condition}-r${repetition}`;
}

function checkSlot(record, slot, description) {
  for (const key of ['caseId', 'condition', 'repetition', 'bodySha256']) {
    assert.equal(record[key], slot[key], `${description} ${key} differs from plan`);
  }
}

async function readSlot(directory, slot) {
  const id = recordingSlotId(slot);
  const checkpoint = await optionalJson(join(directory, 'slots', `${id}.json`));
  if (checkpoint) checkSlot(checkpoint, slot, id);
  if (slot.condition === 'B0' || slot.condition === 'B1') return checkpoint;

  const attempts = [];
  const hashes = [];
  for (const number of [1, 2]) {
    const name = `${id}-a${number}`;
    const raw = await optionalJson(join(directory, 'raw', `${name}.json`));
    const started = await optionalJson(join(directory, 'raw', `${name}-started.json`));
    for (const artifact of [raw, started].filter(Boolean)) {
      checkSlot(artifact, slot, name);
      assert.equal(artifact.number, number, `Wrong attempt number: ${name}`);
    }
    if (raw) {
      assert(raw.attempt && typeof raw.attempt === 'object', `Missing attempt body: ${name}`);
      attempts.push(raw.attempt);
      hashes.push(stableHash(raw));
    } else if (started) {
      assert.equal(new Date(started.startedAt).toISOString(), started.startedAt, `Invalid start timestamp: ${name}`);
      attempts.push({ issued: true, status: null, receiptUnknown: true, startedAt: started.startedAt });
    }
    if (raw || started) assert.equal(attempts.length, number, `Gap in saved attempts: ${name}`);
  }
  if (checkpoint) {
    assert(Array.isArray(checkpoint.attemptHashes), `Missing attempt hashes: ${id}`);
    assert.equal(hashes.length, attempts.length, `Final checkpoint contains an unfinished attempt: ${id}`);
    assert.deepEqual(checkpoint.attemptHashes, hashes, `Checkpoint does not match raw attempts: ${id}`);
  }
  if (!checkpoint && attempts.length === 0) return null;
  return { ...slot, attempts, decisionMs: checkpoint?.decisionMs ?? null };
}

/** Read the persisted slot and attempt records from a stopped run using its pinned schedule. */
export async function readScoringRecords(directory, plan) {
  assert.equal(await optionalJson(join(directory, 'run.lock')), null, 'Stop recording before reading scoring records');
  const manifest = await optionalJson(join(directory, 'manifest.json'));
  assert.deepEqual(manifest?.design?.plan, plan, 'Recorder manifest does not match the scoring schedule');
  const records = [];
  for (const slot of plan) {
    const record = await readSlot(directory, slot);
    if (record) records.push(record);
  }
  assert.equal(await optionalJson(join(directory, 'run.lock')), null, 'Recording started during the read');
  return records;
}
