import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../../src/evaluation/labels.mjs';
import { scan } from '../scan.mjs';
import { readSynthetic } from '../synthetic-advisories.mjs';
import { readJson, withTemporary } from '../system.mjs';

const exec = promisify(execFile);
const taskhub = fileURLToPath(new URL('../demo/taskhub-api/', import.meta.url));
const bin = fileURLToPath(new URL('../ghostdependency.mjs', import.meta.url));
const local = { syntheticAdvisories: 'advisories.json' };
const env = { GHOSTDEPENDENCY_ENDPOINT: 'https://provider.invalid/v1/chat/completions',
  GHOSTDEPENDENCY_MODEL: 'offline-test-model', ZEPHROUTER_API_KEY: 'test-credential-123' };

function onlyList(calls = []) {
  return async (_, __, work) => work(async command => {
    calls.push(command);
    assert.equal(command, 'list', 'local synthetic input should never invoke npm audit');
    return { code: null, data: null, problem: 'offline-test-inventory' };
  }, null);
}

function isolated(work) {
  return withTemporary('gd-taskhub-test-', async folder => {
    const root = join(folder, 'taskhub');
    await mkdir(root);
    for (const file of ['package.json', 'package-lock.json', 'advisories.json']) {
      await copyFile(join(taskhub, file), join(root, file));
    }
    await cp(join(taskhub, 'src'), join(root, 'src'), { recursive: true });
    const lock = await readJson(root, 'package-lock.json');
    for (const location of Object.keys(lock.packages).filter(path => path.startsWith('node_modules/gd-fixture-') || path === 'node_modules/express')) {
      const dir = join(root, location);
      await mkdir(dir, { recursive: true });
      for (const file of ['package.json', location.endsWith('/express') ? 'index.js' : 'index.cjs']) {
        await copyFile(join(taskhub, location, file), join(dir, file));
      }
    }
    return work(root, folder);
  });
}

async function updateJson(root, file, update) {
  const data = await readJson(root, file);
  update(data);
  await writeFile(join(root, file), JSON.stringify(data));
}

async function replace(root, file, from, to) {
  const path = join(root, file);
  const previous = await readFile(path, 'utf8');
  assert(previous.includes(from));
  await writeFile(path, previous.replace(from, to));
}

const task = report => report.candidates.find(item => item.advisory.id === 'SYNTH-TASKHUB-1');
const auth = report => report.candidates.find(item => item.advisory.id === 'SYNTH-TASKHUB-2');
const exportsCase = report => report.candidates.find(item => item.advisory.id === 'SYNTH-TASKHUB-3');

test('TaskHub command scans the existing project and shows static and mocked provenance', async () => {
  await withTemporary('gd-taskhub-report-', async folder => {
    for (const mocked of [false, true]) {
      const name = mocked ? 'mock.json' : 'static.json';
      const { stdout } = await exec(process.execPath, [bin, 'scan', '--synthetic-advisories', 'advisories.json',
        ...(mocked ? ['--mock-model'] : []), '--report', join(folder, name)], { cwd: taskhub });
      assert.match(stdout, /Synthetic advisories/u);
      assert.match(stdout, /1 Potentially Triggerable \| 1 Blocked \| 1 Unresolved/u);
      const report = await readJson(folder, name);
      assert.equal(report.advisoryCoverage.file, 'advisories.json');
      assert.equal(report.model.mode, mocked ? 'mock' : 'static-rules');
      assert.equal(report.model.requests, mocked ? 3 : 0);
      assert.deepEqual([task(report), auth(report), exportsCase(report)].map(item => item.assessment.label),
        [TRIGGERABLE, BLOCKED, UNRESOLVED]);
      const chain = task(report).evidence.packageChains[0];
      assert.equal(chain.verified, true);
      assert.deepEqual(chain.packages.map(item => item.package), ['gd-fixture-task-processing', 'gd-fixture-parser-utility']);
      assert.deepEqual(task(report).dependencyPaths, [['gd-fixture-task-processing']]);
      assert.equal(task(report).evidence.locations[0].scopes[0].method, 'POST');
      assert.equal(auth(report).evidence.nodes[2].value.guards[0].value, false);
      assert.equal(exportsCase(report).evidence.nodes[2].value.effectiveArgument.kind, 'unknown environment');
    }
  });
});

test('validates local synthetic metadata before npm and rejects mixed network or model modes', async () => {
  await isolated(async root => {
    const calls = [];
    const npm = onlyList(calls);
    await assert.rejects(scan(root, { ...local, allowRegistry: true }, { npm }), /one advisory source/u);
    await assert.rejects(scan(root, { ...local, mockModel: true, allowModel: true }, { npm }), /one assessment mode/u);
    await assert.rejects(scan(root, { mockModel: true }, { npm }), /one assessment mode/u);
    await updateJson(root, 'advisories.json', data => {
      data.vulnerabilities['gd-fixture-task-processing'].via[0].criterion.expectedLabel = TRIGGERABLE;
    });
    await assert.rejects(scan(root, local, { npm }), /Invalid synthetic advisory schema/u);
    assert.deepEqual(calls, []);
  });
});

test('uses the nested version selected by the wrapper even when a hoisted duplicate matches the advisory', async () => {
  await isolated(async root => {
    const name = 'gd-fixture-parser-utility';
    const nested = `node_modules/gd-fixture-task-processing/node_modules/${name}`;
    await cp(join(root, 'node_modules', name), join(root, nested), { recursive: true });
    await updateJson(root, `${nested}/package.json`, pkg => { pkg.version = '1.5.0'; });
    await updateJson(root, 'package-lock.json', lock => {
      lock.packages[nested] = { ...lock.packages[`node_modules/${name}`], version: '1.5.0' };
    });
    const deps = { npm: onlyList() };
    const mismatch = task(await scan(root, local, deps));
    assert.equal(mismatch.assessment.label, UNRESOLVED);
    assert.equal(mismatch.evidence.packageChains[0].packages[1].instance, nested);
    assert.equal(mismatch.evidence.packageChains[0].packages[1].version, '1.5.0');
    await updateJson(root, 'advisories.json', data => {
      data.vulnerabilities['gd-fixture-task-processing'].via[0].criterion.terminal.range = '1.5.0';
    });
    const match = task(await scan(root, local, deps));
    assert.equal(match.assessment.label, TRIGGERABLE);
    assert.equal(match.evidence.packageChains[0].verified, true);
  });
});

test('fixture edits change the three verdicts through the same criterion and collector', async () => {
  await isolated(async root => {
    await replace(root, 'src/routes/tasks.cjs', 'taskProcessing.emitInertMarker(true)', 'taskProcessing.emitInertMarker(false)');
    await replace(root, 'src/middleware/auth.cjs', 'DIAGNOSTICS = false', 'DIAGNOSTICS = true');
    await replace(root, 'src/routes/export.cjs', "process.env.TASKHUB_EXPORT_DIAGNOSTICS === 'enabled'", 'true');
    const report = await scan(root, { ...local, mockModel: true }, { npm: onlyList(), fetchRequest: () => assert.fail('mock must not fetch') });
    assert.deepEqual([task(report), auth(report), exportsCase(report)].map(item => item.assessment.label),
      [BLOCKED, TRIGGERABLE, TRIGGERABLE]);
    await updateJson(root, 'advisories.json', data => { delete data.routing; });
    const unscoped = await scan(root, local, { npm: onlyList() });
    assert(unscoped.candidates.every(item => item.assessment.label === UNRESOLVED));
  });
});

test('mixed conditions, missing forwarding code and modified bindings remain Unresolved', async () => {
  await isolated(async root => {
    await replace(root, 'src/routes/tasks.cjs', 'taskProcessing.emitInertMarker(true);',
      'taskProcessing.emitInertMarker(true);\n    taskProcessing.emitInertMarker(false);');
    await replace(root, 'src/middleware/auth.cjs', 'const ENABLE_LEGACY_AUTH_DIAGNOSTICS',
      'authHelper.emitInertMarker = () => "quiet";\nconst ENABLE_LEGACY_AUTH_DIAGNOSTICS');
    await unlink(join(root, 'node_modules/gd-fixture-format-utility/index.cjs'));
    const report = await scan(root, local, { npm: onlyList() });
    assert(report.candidates.every(item => item.assessment.label === UNRESOLVED));
    assert.match(task(report).assessment.reason, /conflicting/u);
    assert.match(auth(report).assessment.reason, /scope could not be established/u);
    assert.equal(exportsCase(report).evidence.packageChains[0].verified, false);
  });
});

test('refuses paths outside the project and does not execute target application or package code', async () => {
  await isolated(async (root, folder) => {
    await copyFile(join(root, 'advisories.json'), join(folder, 'outside.json'));
    await assert.rejects(readSynthetic(root, '../outside.json'), /inside the project/u);
    await writeFile(join(folder, 'outside.cjs'), 'throw new Error("outside source must not be read or run");');
    await updateJson(root, 'node_modules/gd-fixture-parser-utility/package.json', pkg => { pkg.main = '../../../outside.cjs'; });
    await replace(root, 'src/routes/tasks.cjs', 'taskProcessing.emitInertMarker(true);',
      'if (true) return;\n    taskProcessing.emitInertMarker(true);');
    const report = await scan(root, local, { npm: onlyList() });
    assert.equal(task(report).assessment.label, UNRESOLVED);
    assert.equal(task(report).evidence.packageChains[0].verified, false);
    assert(!JSON.stringify(report).includes('outside.cjs'));
  });
});

function response(assessment, ids = ['N1', 'N2', 'N3']) {
  const content = JSON.stringify({ assessment, evidence_ids: ids, rationale: 'Offline response envelope.', uncertainty: 'Synthetic scope.' });
  return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }));
}

test('live selection validates IDs and rejects unsupported labels without using the mock on failure', async () => {
  await isolated(async root => {
    const calls = [];
    let requests = 0;
    const report = await scan(root, { ...local, allowModel: true }, {
      env, npm: onlyList(calls), fetchRequest: async (url, options) => {
        assert.equal(url, env.GHOSTDEPENDENCY_ENDPOINT);
        const input = JSON.parse(options.body).messages[1].content;
        assert(!input.includes('src/routes') && !input.includes(env.ZEPHROUTER_API_KEY));
        requests++;
        if (requests === 1) return response(BLOCKED, ['N99']);
        if (requests === 2) return response(TRIGGERABLE);
        return new Response('offline transport failure', { status: 503 });
      },
    });
    assert.deepEqual(calls, ['list']);
    assert.equal(report.model.mode, 'configured-provider');
    assert.equal(report.model.provider, 'ZephRouter');
    assert.equal(requests, 3);
    assert.deepEqual(report.candidates.map(item => item.assessment.execution),
      ['invalid-model-response', 'unsupported-model-verdict', 'provider-failed']);
    assert(report.candidates.every(item => item.assessment.label === UNRESOLVED && item.assessment.mode === 'configured-provider'));
    const unconfigured = await scan(root, { ...local, allowModel: true }, {
      env: {}, npm: onlyList(), fetchRequest: () => assert.fail('Unconfigured provider must not send'),
    });
    assert(unconfigured.candidates.every(item => item.assessment.execution === 'provider-unconfigured'));
    const expected = [BLOCKED, UNRESOLVED, TRIGGERABLE];
    const accepted = await scan(root, { ...local, allowModel: true }, {
      env, npm: onlyList(), fetchRequest: async () => response(expected.shift()),
    });
    assert.deepEqual([auth(accepted), exportsCase(accepted), task(accepted)].map(item => item.assessment.label),
      [BLOCKED, UNRESOLVED, TRIGGERABLE]);
  });
});

test('live mode caps local synthetic requests at three even when the caller requests a larger budget', async () => {
  await isolated(async root => {
    await updateJson(root, 'advisories.json', data => {
      const via = data.vulnerabilities['gd-fixture-task-processing'].via;
      via.push({ ...via[0], source: 'SYNTH-CAP-1' }, { ...via[0], source: 'SYNTH-CAP-2' });
    });
    let requests = 0;
    const report = await scan(root, { ...local, allowModel: true, maxAssessments: 25 }, {
      env, npm: onlyList(), fetchRequest: async () => { requests++; return response(UNRESOLVED); },
    });
    assert.equal(requests, 3);
    assert.equal(report.candidates.filter(item => item.assessment.execution === 'request-limit').length, 2);
  });
});
