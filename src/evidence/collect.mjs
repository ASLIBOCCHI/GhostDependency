import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { advisory, contract } from '../../benchmark/fixtures/materialize.mjs';
import { readJson } from '../files.mjs';

const moduleImport = /^const (\w+) = require\("([a-z][a-z0-9-]*)"\);$/;
const slash = (path) => path.replaceAll('\\', '/');

export async function collect(base, hidden = []) {
  const lock = await readJson(join(base, 'package-lock.json'));
  const config = await readJson(join(base, 'config.json'));
  const nodes = [];
  const edges = [];
  const node = (kind, value, source) => {
    const id = `N${nodes.length + 1}`;
    nodes.push({ id, kind, value, source });
    return id;
  };
  const edge = (from, kind, to, value, source) => {
    edges.push({ id: `E${edges.length + 1}`, from, kind, to, value, source });
  };

  const app = node('entry', contract, 'benchmark/fixtures/contract.json');
  const notice = node('advisory', advisory, 'benchmark/fixtures/advisory.json');
  const cfg = node('configuration', config, 'config.json');
  edge(app, 'configured by', cfg, null, 'app.cjs uses config.json when its source is available');
  const installed = new Map();
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path) continue;
    const inventoryId = node('package instance', { path, name: pkg.name, version: pkg.version }, `package-lock.json#packages[${path}]`);
    installed.set(path, inventoryId);
    edge(app, 'has installed instance', inventoryId, null, 'package-lock.json');
    if (pkg.name === advisory.package) edge(notice, 'mentions package name', inventoryId, null, 'advisory.package and lock entry name');
  }

  function resolveImport(file, name) {
    const resolved = createRequire(join(base, file)).resolve(name);
    const path = slash(relative(base, dirname(resolved)));
    if (!installed.has(path)) throw new Error(`Resolved module outside the fixture lock records: ${name}`);
    return { path, file: slash(relative(base, resolved)) };
  }

  async function inspectPackage(path, file, visited) {
    if (visited.has(path)) return;
    visited.add(path);
    const parent = installed.get(path);
    if (hidden.includes(file)) {
      const gap = node('gap', { description: 'Package implementation withheld' }, file);
      edge(parent, 'has evidence gap', gap, null, file);
      return;
    }
    const lines = (await readFile(join(base, file), 'utf8')).split(/\r?\n/);
    const forwarded = lines[0].match(moduleImport);
    if (!forwarded || lines[1] !== `module.exports = ${forwarded[1]};`) return;
    const target = resolveImport(file, forwarded[2]);
    edge(parent, 'forwards exports from', installed.get(target.path), { name: forwarded[2] }, `${file}:1-2 (importer-relative resolution)`);
    await inspectPackage(target.path, target.file, visited);
  }

  if (hidden.includes('app.cjs')) {
    const gap = node('gap', { description: 'Public handler implementation withheld' }, 'app.cjs');
    edge(app, 'has evidence gap', gap, null, 'app.cjs');
    return { schema: 1, nodes, edges };
  }
  const visited = new Set();
  const source = (await readFile(join(base, 'app.cjs'), 'utf8')).split(/\r?\n/);
  let previous = app;
  let inHandler = false;
  for (const [index, line] of source.entries()) {
    const provenance = `app.cjs:${index + 1}`;
    const match = line.match(moduleImport);
    if (match) {
      const target = resolveImport('app.cjs', match[2]);
      edge(app, 'imports', installed.get(target.path), { binding: match[1], name: match[2] }, `${provenance} (importer-relative resolution)`);
      await inspectPackage(target.path, target.file, visited);
    } else if (line === 'exports.handle = function (value) {') {
      inHandler = true;
    } else if (line === '};') {
      inHandler = false;
    } else if (inHandler) {
      const step = node('handler statement', line.trim(), provenance);
      edge(previous, 'next statement on fallthrough', step, null, provenance);
      previous = step;
    }
  }
  if (previous === app) throw new Error('Handler body was not extracted');
  return { schema: 1, nodes, edges };
}
