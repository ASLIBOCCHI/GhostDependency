import assert from 'node:assert/strict';
import { advisoryMatching } from '../src/baselines/rules.mjs';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../src/evaluation/labels.mjs';
import { tokens } from './families.mjs';

export const B0 = advisoryMatching;

function selection(policy, token, view) {
  const i = tokens.indexOf(token);
  assert.ok(i >= 0);
  const wide = view === 'wide';
  if (policy.category === 'resource') return policy.table[i] + Number(wide) * policy.wideShift === policy.target;
  if (policy.category === 'preference') return (wide ? policy.wideTable : policy.compactTable)[i] === policy.target;
  if (policy.category === 'action') return policy.choices[i] === policy.target && [view, 'both'].includes(policy.after);
  if (policy.category === 'render') {
    const base = policy.table[i];
    const result = { add: base + policy.operand, scale: base * policy.operand, subtract: base - policy.operand };
    return (wide ? result[policy.wideOperation] : base) === policy.target;
  }
  assert.equal(policy.category, 'budget');
  const cost = policy.table[i] + Number(wide) * policy.wideCost;
  return { gt: cost > policy.limit, gte: cost >= policy.limit, eq: cost === policy.limit }[policy.comparison];
}

function bindingExposed(record, nodes, advisory, binding) {
  const start = record.edges.find(({ kind, value }) => kind === 'imports' && value.binding === binding);
  if (!start) return null;
  let current = start.to;
  const visited = new Set();
  while (!visited.has(current)) {
    visited.add(current);
    const next = record.edges.find(({ from, kind }) => from === current && kind === 'forwards exports from');
    if (!next) {
      const instance = nodes.get(current);
      return instance?.kind === 'package instance' ? B0({ nodes: [advisory, instance] }).assessment === TRIGGERABLE : null;
    }
    current = next.to;
  }
  return null;
}

export function B1(record) {
  const nodeOf = (kind) => record.nodes.find((node) => node.kind === kind);
  const advisory = nodeOf('advisory');
  const policy = nodeOf('selection rule');
  const entry = nodeOf('entry');
  const deployment = nodeOf('deployment');
  const nodes = new Map(record.nodes.map((node) => [node.id, node]));
  const ids = [entry, advisory, deployment, policy, ...record.edges.filter(({ kind }) =>
    kind === 'imports' || kind === 'forwards exports from'), ...record.nodes.filter(({ kind }) => kind === 'package instance')]
    .filter(Boolean).slice(0, 12).map(({ id }) => id);
  if (!advisory || !policy || !entry || !deployment) return decision(UNRESOLVED, ids);
  let worlds = [{}];
  for (const field of ['permission', 'visibility', 'binding', 'reversed']) {
    const setting = deployment.value[field];
    const values = setting?.state === 'recorded' ? [setting.value] : setting?.domain;
    if (!values?.length) return decision(UNRESOLVED, ids);
    worlds = worlds.flatMap((world) => values.map((value) => ({ ...world, [field]: value })));
  }
  const outcomes = worlds.map(({ permission, visibility, binding, reversed }) => {
    if (!permission || !visibility) return false;
    if (!entry.value.inputs.some(([token, view]) => selection(policy.value, token, view) !== reversed)) return false;
    return bindingExposed(record, nodes, advisory, binding);
  });
  const label = outcomes.every((outcome) => outcome === true) ? TRIGGERABLE
    : outcomes.every((outcome) => outcome === false) ? BLOCKED : UNRESOLVED;
  return decision(label, ids);
}

function decision(assessment, evidence_ids) {
  return {
    assessment, evidence_ids,
    rationale: 'Enumerated the declared inputs and plausible deployment settings from fixture evidence.',
    uncertainty: 'The finite rules apply only to the enumerated fixture operations.',
  };
}
