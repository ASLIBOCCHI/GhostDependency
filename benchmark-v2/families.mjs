export const categories = [
  { id: 'resource', title: 'Resource selection', inspiration: 'Path traversal', secBench: 169, cweBench: 126, split: [3, 2, 8] },
  { id: 'preference', title: 'Preference scopes', inspiration: 'Prototype pollution', secBench: 192, cweBench: 248, split: [3, 3, 9] },
  { id: 'action', title: 'Display action selection', inspiration: 'Command injection', secBench: 101, cweBench: 180, split: [2, 3, 7] },
  { id: 'render', title: 'Display calculation', inspiration: 'Code injection', secBench: 40, cweBench: 84, split: [2, 2, 5] },
  { id: 'budget', title: 'Work budget', inspiration: 'ReDoS', secBench: 98, cweBench: 156, split: [2, 2, 7] },
];

export const authoringSeed = 20261221;
export const splits = ['development', 'calibration', 'evaluation'];
export const tokens = ['amber', 'blue', 'green', 'plum'];
export const views = ['compact', 'wide'];
export const domain = tokens.flatMap((token) => views.map((view) => [token, view]));

const designs = {
  resource: [
    ['archive shelf', [0, 2, 1, 0], 1, 1],
    ['map drawer', [2, 3, 0, 2], 2, 3],
    ['photo gallery', [1, 0, 2, 3], -1, 1],
    ['reading list', [3, 1, 0, 1], 1, 2],
    ['museum wall', [2, 0, 1, 3], 2, 2],
    ['program board', [1, 2, 1, 0], -1, 1],
    ['ticket rack', [1, 3, 2, 3], -2, 1],
    ['garden map', [1, 2, 2, 1], 1, 2],
    ['timeline rail', [3, 0, 3, 2], -1, 2],
    ['catalog tab', [0, 0, 0, 3], 3, 3],
    ['painting grid', [2, 1, 3, 0], -2, 1],
    ['tile library', [3, 3, 1, 0], 2, 3],
    ['record carousel', [2, 0, 3, 1], -1, 0],
  ],
  preference: [
    ['contrast board', [0, 1, 0, 2], [1, 2, 0, 0], 1],
    ['label layout', [1, 2, 1, 0], [0, 0, 2, 1], 2],
    ['calendar tone', [2, 1, 3, 2], [3, 0, 2, 1], 3],
    ['chapter style', [3, 0, 1, 3], [1, 1, 2, 0], 1],
    ['window accent', [0, 2, 0, 1], [2, 1, 3, 1], 0],
    ['gallery filter', [2, 0, 3, 1], [1, 3, 2, 0], 2],
    ['board density', [1, 3, 2, 2], [2, 0, 0, 3], 2],
    ['outline weight', [3, 2, 1, 0], [3, 2, 0, 3], 3],
    ['grid backdrop', [2, 1, 2, 3], [1, 0, 1, 2], 1],
    ['schedule pane', [0, 1, 3, 0], [2, 3, 1, 0], 0],
    ['index lettering', [2, 3, 0, 2], [0, 2, 3, 1], 2],
    ['diagram caption', [1, 1, 3, 2], [0, 3, 3, 0], 3],
    ['panel alignment', [3, 0, 2, 1], [1, 2, 0, 2], 1],
    ['page spacing', [2, 0, 1, 2], [0, 0, 0, 2], 0],
    ['section markers', [0, 3, 2, 0], [3, 2, 1, 3], 3],
  ],
  action: [
    ['card board', [0, 1, 2, 1], 1, 'wide'],
    ['page tabs', [2, 1, 2, 0], 2, 'compact'],
    ['gallery controls', [1, 0, 3, 2], 3, 'both'],
    ['preview tray', [3, 0, 2, 3], 3, 'wide'],
    ['poster chooser', [2, 2, 1, 0], 0, 'compact'],
    ['reading controls', [1, 1, 0, 3], 1, 'both'],
    ['notice cards', [0, 0, 1, 0], 0, 'wide'],
    ['map controls', [0, 1, 0, 2], 0, 'both'],
    ['tile chooser', [3, 1, 2, 3], 1, 'compact'],
    ['outline actions', [1, 3, 2, 1], 2, 'wide'],
    ['calendar selector', [2, 1, 0, 2], 2, 'both'],
    ['sample controls', [3, 2, 2, 1], 2, 'compact'],
  ],
  render: [
    ['screen score', [1, 2, 3, 0], 'add', 1, 2],
    ['badge scale', [1, 2, 1, 3], 'scale', 2, 2],
    ['column ruler', [2, 3, 1, 0], 'subtract', 1, 1],
    ['line preview', [0, 2, 2, 3], 'add', 2, 2],
    ['row preview', [3, 1, 0, 2], 'scale', 3, 3],
    ['margin ruler', [3, 0, 2, 1], 'subtract', 2, 1],
    ['panel score', [0, 3, 1, 3], 'add', 3, 3],
    ['caption scale', [2, 1, 3, 2], 'scale', 2, 2],
    ['card count', [1, 3, 0, 0], 'subtract', 1, 0],
  ],
  budget: [
    ['frame count', [1, 2, 3, 0], 1, 2, 'gt'],
    ['story panels', [2, 0, 1, 3], 2, 3, 'gte'],
    ['tile load', [3, 1, 0, 2], 1, 2, 'eq'],
    ['page limit', [0, 2, 3, 2], 2, 3, 'gt'],
    ['column limit', [2, 3, 1, 0], 1, 3, 'gte'],
    ['caption load', [0, 1, 2, 3], 2, 2, 'eq'],
    ['record load', [1, 3, 0, 1], 2, 3, 'gt'],
    ['label count', [3, 2, 0, 1], 2, 4, 'gte'],
    ['card ceiling', [2, 3, 0, 1], 1, 3, 'eq'],
    ['display load', [3, 0, 2, 1], 1, 1, 'gt'],
    ['archive load', [1, 0, 3, 2], 2, 4, 'gte'],
  ],
};

function policy(category, [name, table, a, b, c]) {
  switch (category) {
    case 'resource': return { category, table, wideShift: a, target: b };
    case 'preference': return { category, compactTable: table, wideTable: a, target: b };
    case 'action': return { category, choices: table, target: a, after: b };
    case 'render': return { category, table, wideOperation: a, operand: b, target: c };
    case 'budget': return { category, table, wideCost: a, limit: b, comparison: c };
    default: throw new Error(`Invalid family category for ${name}`);
  }
}

const ambiguity = {
  development: [['resource-01', 'preference-02'], ['action-01', 'budget-01']],
  calibration: [['resource-04', 'render-04'], ['preference-05', 'action-04']],
  evaluation: [
    ['resource-06', 'resource-10', 'preference-07', 'preference-12', 'action-06', 'action-11', 'render-06', 'budget-06'],
    ['resource-08', 'resource-12', 'preference-09', 'preference-14', 'action-08', 'render-08', 'budget-09', 'budget-11'],
  ],
};

export const families = categories.flatMap(({ id, split }) => designs[id].map((row, index) => {
  const key = `${id}-${String(index + 1).padStart(2, '0')}`;
  const partition = splits[index < split[0] ? 0 : index < split[0] + split[1] ? 1 : 2];
  const group = ambiguity[partition].findIndex((ids) => ids.includes(key));
  return { key, name: row[0], category: id, partition, policy: policy(id, row), ambiguity: group };
}));
