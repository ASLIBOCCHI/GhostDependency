import { cases, materialize } from '../benchmark/fixtures/materialize.mjs';
import { oracle } from '../benchmark/ground-truth/oracle.mjs';
import { collect } from '../src/evidence/collect.mjs';
import { writeJson, at } from '../src/files.mjs';

const split = process.argv[2] ?? 'development';
const records = [];
for (const spec of cases(split)) {
  try {
    const result = await oracle(spec);
    const base = await materialize(spec);
    const reviewed = await collect(base, spec.hidden);
    const complete = spec.hidden ? await collect(base) : reviewed;
    const entry = complete.nodes.find(({ kind }) => kind === 'entry');
    const loaded = [];
    for (const imported of complete.edges.filter(({ from, kind }) => from === entry.id && kind === 'imports')) {
      let target = imported.to;
      let depth = 1;
      for (let next; (next = complete.edges.find(({ from, kind }) => from === target && kind === 'forwards exports from'));) {
        target = next.to;
        depth += 1;
      }
      loaded.push({ binding: imported.value.binding, depth, instance: complete.nodes.find(({ id }) => id === target).value });
    }
    records.push({ status: 'passed', ...result, independentlyEnumeratedResolutionPaths: loaded, availableEvidence: reviewed });
  } catch (error) {
    records.push({ status: 'failed', caseId: spec.id, error: error.message });
  }
}
await writeJson(at('experiments', 'logs', `oracle-${split}.json`), records);
const passed = records.filter(({ status }) => status === 'passed').length;
console.log(`${split}: ${passed}/${records.length} independent oracle checks passed`);
if (passed !== records.length) process.exitCode = 1;
