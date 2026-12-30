import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { at } from '../src/files.mjs';
import { provider } from '../src/llm/provider.mjs';
import { prepareRequests, readFreeze } from './frozen.mjs';
import { stableHash } from './plan.mjs';
import { recordRun } from './record-run.mjs';

const { values } = parseArgs({ options: { check: { type: 'boolean' }, 'batch-approved-by': { type: 'string' } } });
const approvedBy = values['batch-approved-by']?.trim();
assert(values.check !== Boolean(approvedBy) && (values.check || approvedBy),
  'Use --check for offline verification or --batch-approved-by NAME only after separate batch authorization');
const { record, digest } = await readFreeze();
const { plan, settings, evidence, payloads } = await prepareRequests();
assert.equal(plan.length, record.plannedSlots);
assert.equal(plan.filter(({ bodySha256 }) => bodySha256).length, record.modelSlots);
if (values.check) {
  console.log(`Verified ${record.experimentId} freeze ${digest} and ${plan.length} planned slots.`);
} else {
  const bodies = new Set(plan.map(({ bodySha256 }) => bodySha256).filter(Boolean));
  const gateway = provider({ ...settings, split: 'evaluation' }, {
    fetchRequest(url, options) {
      const { model, temperature, max_tokens, messages } = JSON.parse(options.body);
      const body = { model, temperature, max_tokens, messages };
      assert(bodies.has(stableHash(body)), 'Provider body is outside the frozen plan');
      return fetch(url, { ...options, body: JSON.stringify(body) });
    },
  });
  const completion = await recordRun({ directory: at('experiments/runs', record.experimentId), evidence, payloads, gateway,
    design: { experimentId: record.experimentId, freezeSha256: digest, batchApprovedBy: approvedBy, plan, settings } });
  console.log(JSON.stringify(completion));
}
