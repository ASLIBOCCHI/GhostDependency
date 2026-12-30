import { domain } from './families.mjs';
import { contract, domains } from './plan.mjs';
import { equivalentRepresentations } from '../src/representations/render.mjs';

export const phases = [
  ['permission check', 'Continue only when permission is true.'],
  ['select candidate', 'Evaluate the application rule and invert its Boolean result only when reversed is true.'],
  ['invoke selected package', 'Use the importer chain for the binding named in the deployment setting.'],
  ['return or suppress marker', 'The matching operation returns DISPLAY_MARK in the indicated releases. The public handler returns it only when visibility is true. Accent changes appearance only.'],
];

function deployment(spec) {
  const { publicValues, uncertain } = contract(spec);
  return Object.fromEntries(['permission', 'visibility', 'binding', 'reversed', 'accent'].map((field) => {
    if (field === spec.withheld || field === uncertain) {
      return [field, {
        state: field === spec.withheld ? 'withheld from review' : 'unspecified in deployment',
        domain: domains[field],
      }];
    }
    if (!Object.hasOwn(publicValues, field)) return [field, { state: 'confirmed absent' }];
    return [field, { state: 'recorded', value: publicValues[field] }];
  }));
}

export function collect(spec, observation) {
  const nodes = [];
  const edges = [];
  const add = (kind, value, source) => {
    const id = `N${nodes.length + 1}`;
    nodes.push({ id, kind, value, source });
    return id;
  };
  const relation = (kind, from, to, value, source) => {
    edges.push({ id: `E${edges.length + 1}`, from, kind, to, value, source });
  };
  const entry = add('entry', { operation: 'handle', inputFields: ['token', 'view'], inputs: domain }, 'app.cjs request contract');
  const conditions = add('deployment', deployment(spec), 'settings.json with published contract visibility');
  const policy = add('selection rule', spec.family.policy, 'policy.json and app.cjs application rules');
  const advisory = add('advisory', { package: 'gd-display-v2', range: '>=1.0.0 <2.0.0', operation: 'display',
    criterion: 'The matching mock release returns DISPLAY_MARK for this operation. Other installed releases return null.' },
  'synthetic advisory contract');
  relation('has deployment settings', entry, conditions, null, 'settings.json');
  const packages = new Map();
  for (const { path, name, version } of observation.entries) {
    packages.set(path, add('package instance', { name, version, path }, `package-lock.json and ${path}/package.json`));
  }
  let previous = entry;
  for (const [name, instruction] of phases) {
    const stage = add('handler stage', { name, instruction }, 'app.cjs public handler');
    relation('next on fallthrough', previous, stage, null, 'app.cjs handler order');
    if (name === 'select candidate') relation('uses selection rule', stage, policy, null, 'app.cjs and policy.json');
    previous = stage;
  }
  const priorForwarders = new Set();
  for (const [binding, trace] of Object.entries(observation.traces).sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const [first, ...rest] = trace.steps;
    relation('imports', entry, packages.get(first), { binding }, 'bindings.cjs and Node resolution');
    let from = first;
    for (const to of rest) {
      const edge = `${from}:${to}`;
      if (!priorForwarders.has(edge)) {
        relation('forwards exports from', packages.get(from), packages.get(to), null, 'module source and Node resolution');
        priorForwarders.add(edge);
      }
      from = to;
    }
  }
  for (const { id, value } of nodes.filter(({ kind }) => kind === 'package instance')) {
    if (value.name === 'gd-display-v2') relation('describes package releases', advisory, id, null, 'advisory package name');
  }
  return { schema: 2, nodes, edges };
}

export function requestPair(record, instructions) {
  const representations = equivalentRepresentations(record);
  return Object.fromEntries(['B2', 'B3'].map((condition) => [
    condition, [{ role: 'system', content: instructions }, { role: 'user', content: representations[condition === 'B2' ? 'text' : 'graph'] }],
  ]));
}
