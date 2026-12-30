import assert from 'node:assert/strict';
import { classifyResponse } from '../src/llm/response.mjs';
import { requestPair } from './evidence.mjs';
import { authoringSeed } from './families.mjs';
import { hash, stableHash } from './plan.mjs';

export function payloadPair(record, instructions, settings) {
  const messages = requestPair(record, instructions);
  const common = { model: settings.model, temperature: settings.temperature, max_tokens: settings.maxTokens };
  return { B2: { ...common, messages: messages.B2 }, B3: { ...common, messages: messages.B3 } };
}

export function validateAnswer(record, attempt) {
  return classifyResponse(attempt, new Set([...record.nodes, ...record.edges].map(({ id }) => id)));
}

export function assessmentPlan(rows, settings, payloads) {
  const orderHash = (row) => hash(`${authoringSeed}/order/${row.caseId}`);
  const ordered = rows.filter(({ partition }) => partition === 'evaluation')
    .sort((a, b) => orderHash(a).localeCompare(orderHash(b), 'en'));
  const planned = [];
  for (const row of ordered) {
    for (const condition of ['B0', 'B1']) planned.push({ caseId: row.caseId, condition, repetition: 1 });
  }
  for (let repetition = 1; repetition <= settings.repetitions; repetition++) {
    for (const [index, row] of ordered.entries()) {
      const order = (index + repetition) % 2 ? ['B2', 'B3'] : ['B3', 'B2'];
      for (const condition of order) {
        const payload = payloads.get(row.caseId)[condition];
        assert.equal(payload.model, settings.model);
        planned.push({ caseId: row.caseId, condition, repetition, bodySha256: stableHash(payload) });
      }
    }
  }
  return planned;
}
