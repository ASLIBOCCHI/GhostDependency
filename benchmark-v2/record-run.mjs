import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { optionalJson, useManifest, withRunLock } from '../src/evaluation/checkpoint.mjs';
import { writeJson } from '../src/files.mjs';
import { B0, B1 } from './baselines.mjs';
import { stableHash } from './plan.mjs';
import { recordingSlotId } from './scoring-records.mjs';

export async function recordRun({ directory, design, evidence, payloads, gateway }) {
  return withRunLock(directory, async () => {
    const alreadyComplete = await optionalJson(join(directory, 'completion.json'));
    const manifest = await useManifest(directory, {
      design, startedAt: new Date().toISOString(), runtime: process.version,
    });
    if (alreadyComplete) return alreadyComplete;
    assert.equal(manifest.runtime, process.version, 'Resume with the same Node version');
    const { plan, settings } = design;
    let cursor = 0;

    async function recordSlot(slot) {
      const id = recordingSlotId(slot);
      const checkpointPath = join(directory, 'slots', `${id}.json`);
      if (await optionalJson(checkpointPath)) return;
      const canonical = evidence[slot.caseId];
      if (slot.condition === 'B0' || slot.condition === 'B1') {
        const start = performance.now();
        const prediction = (slot.condition === 'B0' ? B0 : B1)(canonical);
        await writeJson(checkpointPath, { ...slot, prediction, decisionMs: performance.now() - start });
        return;
      }
      const body = payloads.get(slot.caseId)[slot.condition];
      assert.equal(stableHash(body), slot.bodySha256);
      const requestPath = join(directory, 'requests', `${id}.json`);
      const request = { ...slot, body };
      const previous = await optionalJson(requestPath);
      if (previous) assert.deepEqual(previous, request);
      else await writeJson(requestPath, request);

      const hashes = [];
      let prior;
      let duration = 0;
      for (let number = 1; number <= settings.maxAttempts; number++) {
        const prefix = join(directory, 'raw', `${id}-a${number}`);
        const saved = await optionalJson(`${prefix}.json`);
        const started = await optionalJson(`${prefix}-started.json`);
        for (const event of [saved, started].filter(Boolean)) {
          for (const [key, value] of Object.entries({ ...slot, number })) assert.equal(event[key], value);
        }
        let attempt = saved?.attempt;
        if (!attempt) {
          if (started) {
            attempt = { issued: true, status: null, receiptUnknown: true, startedAt: started.startedAt, retry: false };
          } else {
            if (prior?.retry) {
              const remaining = Date.parse(prior.finishedAt) + prior.retryDelayMs - Date.now();
              if (remaining > 0) await sleep(remaining);
            }
            await writeJson(`${prefix}-started.json`, { ...slot, number, startedAt: new Date().toISOString() });
            attempt = await gateway.request(body.messages, number);
            if (attempt.issued && attempt.status == null) attempt = { ...attempt, receiptUnknown: true };
          }
          attempt = { ...attempt, finishedAt: new Date().toISOString() };
          await writeJson(`${prefix}.json`, { ...slot, number, attempt });
        }
        hashes.push(stableHash({ ...slot, number, attempt }));
        duration = attempt.receiptUnknown || !Number.isFinite(attempt.durationMs) ? NaN
          : duration + attempt.durationMs + (prior?.retryDelayMs ?? 0);
        prior = attempt;
        if (!attempt.retry) break;
      }
      await writeJson(checkpointPath, { ...slot, attemptHashes: hashes, decisionMs: Number.isFinite(duration) ? duration : null });
    }

    let failed = false;
    const results = await Promise.allSettled(Array.from({ length: settings.concurrency }, async () => {
      try {
        while (!failed && cursor < plan.length) await recordSlot(plan[cursor++]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }));
    const failure = results.find(({ status }) => status === 'rejected');
    if (failure) throw failure.reason;
    const completion = { finishedAt: new Date().toISOString(), plannedSlots: plan.length };
    await writeJson(join(directory, 'completion.json'), completion);
    return completion;
  });
}
