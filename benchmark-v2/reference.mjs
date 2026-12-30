import assert from 'node:assert/strict';

// The rows list accepted requests in the documented domain order, before deployment gates.
const ledger = {
  resource: [
    [1, 4, 7], [2], [0, 5], [3, 7], [0, 3], [0, 3, 4], [0, 3, 7],
    [1, 2, 4, 7], [1, 5, 6], [1, 3, 5, 6], [2, 5], [0, 2, 5], [2, 7],
  ],
  preference: [
    [1, 2], [2, 5], [1, 4], [1, 3, 4], [0, 4], [0, 5], [1, 4, 6], [0, 1, 7],
    [1, 2, 5], [0, 6, 7], [0, 3, 6], [3, 4, 5], [1, 6], [1, 2, 3, 5], [1, 2, 7],
  ],
  action: [
    [3, 7], [0, 4], [4, 5], [1, 7], [6], [0, 1, 2, 3],
    [1, 3, 7], [0, 1, 4, 5], [2], [5], [0, 1, 6, 7], [2, 4],
  ],
  render: [
    [1, 2], [1, 2, 5], [1, 4], [1, 2, 4], [3, 0], [1, 6], [1, 2, 6], [3, 0, 6], [1, 4, 6],
  ],
  budget: [
    [3, 4, 5], [1, 5, 6, 7], [3, 6], [3, 5, 7], [1, 2, 3], [1, 4],
    [3], [1, 3], [1, 2], [0, 1, 4, 5, 7], [5, 7],
  ],
};

const noMarker = {
  permission: 'permission',
  visibility: 'visibility',
  release: 'release',
  binding: 'release',
};

export function authoredTrial(spec, settings, index) {
  const { family, scenario, primary } = spec;
  const row = ledger[family.category][Number(family.key.slice(-2)) - 1];
  assert.ok(row && row.length > 0 && row.length < 8);
  const accepted = row.includes(index) !== scenario.reversed;
  if (!settings.permission) return 'permission';
  if (!accepted) return 'selection';
  if (scenario.event === 'block') return noMarker[scenario.control];
  if (scenario.event === 'unknown') {
    const permits = scenario.control === 'binding' ? settings.binding === primary : settings[scenario.control];
    if (!permits) return noMarker[scenario.control];
  }
  return 'marker';
}
