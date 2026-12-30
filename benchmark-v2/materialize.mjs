import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opposite, stableHash } from './plan.mjs';

export const packageName = 'gd-display-v2';
export const marker = 'DISPLAY_MARK';
export const work = new URL('../.work/benchmark-v2/', import.meta.url);
const handler = await readFile(new URL('./fixture/handler.cjs', import.meta.url), 'utf8');
const normalize = (path) => path.split(sep).join('/');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function layout(spec) {
  const primaryVersion = spec.scenario.event === 'block' && spec.scenario.control === 'release' ? '2.0.0' : '1.2.0';
  const secondaryVersion = spec.extraUnknown === 'binding' ? '1.7.0' : '2.1.0';
  const entries = new Map();
  const add = (path, name, version, imports = null) => entries.set(path, { path, name, version, imports });
  const display = `node_modules/${packageName}`;
  const relay = 'gd-view-relay';
  const bridge = 'gd-view-bridge';
  let entry = packageName;
  let primaryPath = display;
  let secondaryPath = display;
  let alternate = packageName;

  if (spec.depth === 1) {
    add(display, packageName, primaryVersion);
    if (spec.duplicate) {
      alternate = bridge;
      const parent = `node_modules/${bridge}`;
      secondaryPath = `${parent}/${display}`;
      add(parent, bridge, '1.0.0', packageName);
      add(secondaryPath, packageName, secondaryVersion);
    }
  } else {
    entry = relay;
    const parent = `node_modules/${relay}`;
    const middle = spec.reverseRelay ? `${parent}/node_modules/${bridge}` : `node_modules/${bridge}`;
    add(parent, relay, '1.0.0', spec.depth === 2 ? packageName : bridge);
    if (spec.depth === 3) add(middle, bridge, '1.0.0', packageName);
    if (spec.duplicate) {
      const nearest = spec.depth === 2 ? parent : middle;
      primaryPath = `${nearest}/${display}`;
      add(display, packageName, secondaryVersion);
    } else {
      alternate = entry;
    }
    add(primaryPath, packageName, primaryVersion);
    if (!spec.duplicate) secondaryPath = primaryPath;
  }
  const bindings = { [spec.primary]: { name: entry, final: primaryPath },
    [opposite(spec.primary)]: { name: alternate, final: secondaryPath } };
  return { entries: [...entries.values()], bindings };
}

export function fixtureFiles(spec, settings) {
  const { entries, bindings } = layout(spec);
  const files = {
    'app.cjs': handler,
    'settings.json': json(settings),
    'policy.json': json(spec.family.policy),
    'bindings.cjs': `exports.left = require(${JSON.stringify(bindings.left.name)});\nexports.right = require(${JSON.stringify(bindings.right.name)});\n`,
  };
  const lock = { '': { name: 'gd-synthetic-app-v2', version: '1.0.0', dependencies: {} } };
  for (const { path, name, version, imports } of entries) {
    const dependency = imports && (entries.find((item) => item.path === `${path}/node_modules/${imports}`) ?? entries.find((item) => item.name === imports));
    const dependencies = dependency ? { [imports]: dependency.version } : {};
    const pkg = { name, version, private: true, main: 'index.cjs', dependencies };
    files[`${path}/package.json`] = json(pkg);
    const value = version.startsWith('1.') ? JSON.stringify(marker) : 'null';
    files[`${path}/index.cjs`] = imports
      ? `module.exports = require(${JSON.stringify(imports)});\n`
      : `module.exports = () => ${value};\n`;
    lock[path] = pkg;
  }
  for (const { name } of Object.values(bindings)) lock[''].dependencies[name] = lock[`node_modules/${name}`].version;
  files['package.json'] = json({ ...lock[''], main: 'app.cjs', private: true });
  files['package-lock.json'] = json({ name: 'gd-synthetic-app-v2', version: '1.0.0', lockfileVersion: 3, packages: lock });
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b, 'en')));
  return { files: sorted, sha256: stableHash(sorted), entries, bindings };
}

export async function materialize(spec, settings) {
  const fixture = fixtureFiles(spec, settings);
  await mkdir(work, { recursive: true });
  const parent = await mkdtemp(fileURLToPath(new URL('case-', work)));
  for (const [name, contents] of Object.entries(fixture.files)) {
    const path = join(parent, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents, { flag: 'wx' });
  }
  const fromApp = createRequire(join(parent, 'app.cjs'));
  const installed = new Map(fixture.entries.map((item) => [item.path, item]));
  const traces = {};
  for (const [binding, expected] of Object.entries(fixture.bindings)) {
    let resolved = fromApp.resolve(expected.name);
    const steps = [];
    for (;;) {
      const path = normalize(relative(parent, dirname(resolved)));
      const entry = installed.get(path);
      assert.ok(entry && steps.length < 4, 'Resolution left the local fixture or reached an unexpected chain');
      steps.push(path);
      if (!entry.imports) {
        assert.equal(path, expected.final);
        traces[binding] = { path, depth: steps.length, steps, version: entry.version };
        break;
      }
      resolved = createRequire(resolved).resolve(entry.imports);
    }
  }
  const handle = fromApp('./app.cjs').handle;
  return { ...fixture, handle, traces };
}
