import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../../src/evaluation/labels.mjs';
import { scan } from '../scan.mjs';
import { readJson, withTemporary } from '../system.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../', import.meta.url));
const local = { syntheticAdvisories: 'fixtures.json' };
const adapter = 'node_modules/@gd-independent/bridge';
const middle = `${adapter}/node_modules/gd-independent-middle`;
const terminal = 'node_modules/@gd-independent/leaf';
const declarations = { '@gd-independent/bridge': '1.0.0' };
const fixture = { auditReportVersion: 2, synthetic: true, vulnerabilities: {
  '@gd-independent/bridge': {
    nodes: [adapter], via: [{ source: 'SYNTH-INDEPENDENT', name: '@gd-independent/bridge', range: '^1',
      criterion: { operation: 'proxy', argumentIndex: 1, equals: true,
        terminal: { package: '@gd-independent/leaf', range: '^2', operation: 'signal' } } }],
  },
} };
const offlineInventory = async (_, __, work) => work(async name => {
  assert.equal(name, 'list');
  return { code: null, data: null, problem: 'offline-test-inventory' };
}, null);

async function file(root, path, value) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, typeof value === 'string' ? value : JSON.stringify(value));
}

async function independentProject(root) {
  const manifest = { name: 'independent-commonjs-demo', version: '1.0.0', main: 'entry.cjs', dependencies: declarations };
  const packages = {
    '': manifest,
    [adapter]: { version: '1.0.0', dependencies: { 'gd-independent-middle': '1.0.0' } },
    [middle]: { version: '1.0.0', dependencies: { '@gd-independent/leaf': '2.0.0' } },
    [terminal]: { version: '2.0.0' },
  };
  await Promise.all([
    file(root, 'entry.cjs', "const bridge = require('@gd-independent/bridge');\nexports.invoke = () => bridge.proxy(false, true);\n"),
    file(root, 'package.json', manifest),
    file(root, 'package-lock.json', { lockfileVersion: 3, packages }),
    file(root, 'fixtures.json', fixture),
    file(root, `${adapter}/package.json`, { name: '@gd-independent/bridge', main: 'index.cjs', ...packages[adapter] }),
    file(root, `${adapter}/index.cjs`, "const middle = require('gd-independent-middle');\nexports.proxy = (a, b) => middle.forward(a, b);\n"),
    file(root, `${middle}/package.json`, { name: 'gd-independent-middle', main: 'index.cjs', ...packages[middle] }),
    file(root, `${middle}/index.cjs`, "const leaf = require('@gd-independent/leaf');\nexports.forward = (a, b) => leaf.signal(a, b);\n"),
    file(root, `${terminal}/package.json`, { name: '@gd-independent/leaf', main: 'index.cjs', ...packages[terminal] }),
    file(root, `${terminal}/index.cjs`, "exports.signal = (a, b) => b === true ? 'INERT_TEST_MARKER' : 'quiet';\n"),
  ]);
}

test('generic CommonJS fixture follows scoped, nested and hoisted instances and a different argument index', async () => {
  await withTemporary('gd-independent-', async root => {
    await independentProject(root);
    const scanFixture = async () => (await scan(root, local, { npm: offlineInventory })).candidates[0];
    const initial = await scanFixture();
    assert.equal(initial.assessment.label, TRIGGERABLE);
    assert.deepEqual(initial.evidence.packageChains[0].packages.map(item => item.instance), [adapter, middle, terminal]);
    await file(root, `${middle}/index.cjs`, "const leaf = require('@gd-independent/leaf');\nexports.forward = (a, b) => leaf.signal(a, false);\n");
    assert.equal((await scanFixture()).assessment.label, BLOCKED);
    await file(root, `${middle}/index.cjs`, "const leaf = require('@gd-independent/leaf');\nexports.forward = (a, b) => leaf.signal(a, process.env.TEST_FLAG === 'on');\n");
    const unknown = await scanFixture();
    assert.equal(unknown.assessment.label, UNRESOLVED);
    assert.match(unknown.assessment.reason, /runtime configuration/u);
  });
});

test('a public audit response cannot activate synthetic criteria or the mock model', async () => {
  await withTemporary('gd-independent-', async folder => {
    const root = join(folder, 'project');
    await independentProject(root);
    const commands = [];
    const npm = async (_, __, work) => work(async name => {
      commands.push(name);
      if (name === 'audit') return { code: 1, data: fixture };
      return { code: 0, data: { dependencies: {
        '@gd-independent/bridge': { location: adapter, version: '1.0.0' },
      } } };
    }, folder);
    const report = await scan(root, { allowRegistry: true }, { npm });
    assert.deepEqual(commands, ['list', 'audit']);
    assert.equal(report.advisoryCoverage.source, 'public-npm-audit');
    assert.equal(report.model.mode, 'disabled');
    assert.equal(report.candidates[0].advisory.criterion, undefined);
    assert.equal(report.candidates[0].assessment.label, UNRESOLVED);
  });
});

test('the command works from an isolated checkout with no TaskHub or bundled demo project', async () => {
  await withTemporary('gd-standalone-', async folder => {
    const checkout = join(folder, 'checkout');
    const standalone = join(checkout, 'cli');
    const root = join(folder, 'project');
    await independentProject(root);
    await mkdir(join(standalone, 'demo'), { recursive: true });
    for (const file of ['advisories.mjs', 'evidence.mjs', 'ghostdependency.mjs', 'inventory.mjs', 'scan.mjs',
      'synthetic-advisories.mjs', 'synthetic-evidence.mjs', 'synthetic-source.mjs', 'system.mjs']) {
      await copyFile(join(cli, file), join(standalone, file));
    }
    await copyFile(join(cli, 'demo/demo.mjs'), join(standalone, 'demo/demo.mjs'));
    for (const name of ['acorn', 'semver']) {
      await cp(join(cli, 'node_modules', name), join(standalone, 'node_modules', name), { recursive: true });
    }
    for (const module of ['evaluation/labels.mjs', 'llm/provider.mjs', 'llm/response.mjs', 'representations/render.mjs']) {
      const target = join(checkout, 'src', module);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(cli, '..', 'src', module), target);
    }
    const report = join(folder, 'report.json');
    await exec(process.execPath, [join(standalone, 'ghostdependency.mjs'), 'scan', '--synthetic-advisories',
      'fixtures.json', '--mock-model', '--report', report], { cwd: root });
    const result = await readJson(folder, 'report.json');
    assert.equal(result.project, 'independent-commonjs-demo');
    assert.equal(result.candidates[0].assessment.label, TRIGGERABLE);
  });
});
