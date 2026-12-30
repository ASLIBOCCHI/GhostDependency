import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../evaluation/labels.mjs';

const compare = (a, b) => {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
};

function matches(instance, advisory) {
  if (instance.name !== advisory.package) return false;
  const range = advisory.range.match(/^>=(\d+\.\d+\.\d+) <(\d+\.\d+\.\d+)$/);
  if (!range || !/^\d+\.\d+\.\d+$/.test(instance.version)) throw new Error('Unsupported fixture advisory range or version');
  return compare(instance.version, range[1]) >= 0 && compare(instance.version, range[2]) < 0;
}

const evidence = (record, kind) => record.nodes.find((node) => node.kind === kind);

export function advisoryMatching(record) {
  const advisory = evidence(record, 'advisory');
  const instances = record.nodes.filter(({ kind, value }) => kind === 'package instance' && matches(value, advisory.value));
  return {
    assessment: instances.length ? TRIGGERABLE : BLOCKED,
    evidence_ids: [advisory.id, ...instances.map(({ id }) => id)],
    rationale: instances.length ? 'Installed inventory matches synthetic advisory.' : 'No installed version matches synthetic advisory.',
    uncertainty: 'B0 is a binary metadata surrogate for scoring. It does not assess the public handler.',
  };
}

export function staticAssessment(record) {
  const advisory = evidence(record, 'advisory');
  const config = evidence(record, 'configuration');
  const entry = evidence(record, 'entry');
  const nodes = new Map(record.nodes.map((node) => [node.id, node]));
  const used = new Set([entry.id, advisory.id, config.id]);
  const steps = [];
  let current = entry.id;
  for (let next; (next = record.edges.find((edge) => edge.from === current && edge.kind === 'next statement on fallthrough'));) {
    current = next.to;
    steps.push(nodes.get(current));
  }

  const call = (binding, operation, value) => {
    const start = record.edges.find((edge) => edge.kind === 'imports' && edge.value.binding === binding);
    if (!start) return UNRESOLVED;
    used.add(start.id);
    let target = start.to;
    for (let next; (next = record.edges.find((edge) => edge.from === target && edge.kind === 'forwards exports from'));) {
      used.add(next.id);
      target = next.to;
    }
    const instance = nodes.get(target);
    used.add(instance.id);
    if (instance.value.name !== advisory.value.package || record.edges.some((edge) => edge.from === target && edge.kind === 'has evidence gap')) {
      return UNRESOLVED;
    }
    return operation === advisory.value.operation && matches(instance.value, advisory.value) && value === 'blue'
      ? TRIGGERABLE : BLOCKED;
  };

  const interpret = (input) => {
    let value = input;
    let outcome;
    for (const step of steps) {
      used.add(step.id);
      const line = step.value;
      const test = line.match(/^if \(!config\.(\w+)\) return finish\("(?:disabled|suppressed)"\);$/);
      if (test) {
        const flag = config.value[test[1]];
        if (typeof flag !== 'boolean') return UNRESOLVED;
        if (!flag) return BLOCKED;
      } else if (line === 'if (value === config.deny) return finish("guard");') {
        if (typeof config.value.deny !== 'string') return UNRESOLVED;
        if (value === config.value.deny) return BLOCKED;
      } else if (line === 'value = value.toLowerCase();') {
        value = value.toLowerCase();
      } else if (line === 'value = config.fixed;') {
        if (typeof config.value.fixed !== 'string') return UNRESOLVED;
        value = config.value.fixed;
      } else if (line === 'if (config.preferOuter) return outer.preview(value);') {
        if (typeof config.value.preferOuter !== 'boolean') return UNRESOLVED;
        if (config.value.preferOuter) return call('outer', 'preview', value);
      } else if (line === 'const outcome = downstream.preview(value);') {
        outcome = call('downstream', 'preview', value);
      } else if (line === 'return outcome;') {
        return outcome ?? UNRESOLVED;
      } else {
        const direct = line.match(/^return (\w+)\.(preview|alternate)\(value\);$/);
        return direct ? call(direct[1], direct[2], value) : UNRESOLVED;
      }
    }
    return UNRESOLVED;
  };

  const inputs = entry.value.inputs.map(interpret);
  const assessment = inputs.includes(TRIGGERABLE) ? TRIGGERABLE : inputs.every((label) => label === BLOCKED) ? BLOCKED : UNRESOLVED;
  return {
    assessment, evidence_ids: [...used],
    rationale: 'Interpreted supported statements in source order over the finite public input domain.',
    uncertainty: assessment === UNRESOLVED ? 'A necessary statement, condition or resolution is unavailable or outside the supported rule set.' : 'Limited to the documented fixture input domain and configuration.',
  };
}
