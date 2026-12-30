import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { recordRun } from '../benchmark-v2/record-run.mjs';
import { readScoringRecords, recordingSlotId } from '../benchmark-v2/scoring-records.mjs';
import { stableHash } from '../benchmark-v2/plan.mjs';
import { writeJson, readJson } from '../src/files.mjs';

test('the V2 executor retains retry receipts and an interrupted slot without reissuing it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'gd-v2-executor-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const body = { model: 'dummy', temperature: 0, max_tokens: 100, messages: [{ role: 'user', content: 'invented' }] };
  const plan = ['B2', 'B3'].map(condition => ({ caseId: 'synthetic', condition, repetition: 1, bodySha256: stableHash(body) }));
  await writeJson(join(directory, 'raw', `${recordingSlotId(plan[0])}-a1-started.json`), {
    ...plan[0], number: 1, startedAt: '2026-01-01T00:00:00.000Z',
  });
  const issued = [];
  const gateway = { async request(messages, number) {
    assert.deepEqual(messages, body.messages);
    issued.push(number);
    return number === 1 ? { issued: true, status: 503, raw: '', retry: true, retryDelayMs: 0, durationMs: 2 }
      : { issued: true, status: 200, raw: '{"choices":[]}', retry: false, retryDelayMs: 0, durationMs: 3 };
  } };
  const args = { directory, design: { plan, settings: { maxAttempts: 2, concurrency: 2 } },
    evidence: {}, payloads: new Map([['synthetic', { B2: body, B3: body }]]), gateway };
  assert.equal((await recordRun(args)).plannedSlots, 2);
  const [interrupted, retried] = await readScoringRecords(directory, plan);
  assert.equal(interrupted.attempts[0].receiptUnknown, true);
  assert.equal(interrupted.decisionMs, null);
  assert.deepEqual(retried.attempts.map(a => a.status), [503, 200]);
  assert.equal(retried.decisionMs, 5);
  assert.deepEqual((await readJson(join(directory, 'requests', 'synthetic-B2-r1.json'))).body, body);
  await recordRun(args);
  assert.deepEqual(issued, [1, 2]);
});
