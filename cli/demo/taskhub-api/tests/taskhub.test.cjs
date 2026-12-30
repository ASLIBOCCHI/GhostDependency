const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { readFileSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createApp } = require('../src/app.cjs');

const root = join(__dirname, '..');
const token = 'test-only-token';

async function withServer(run) {
  const server = createApp({ config: { demoToken: token } }).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, options = {}) => fetch(base + path, {
      ...options,
      headers: { authorization: `Bearer ${token}`, ...options.headers },
    });
    await run(request);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

function json(method, body) {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

test('authentication, task CRUD and validation', async () => {
  await withServer(async request => {
    assert.equal((await request('/health', { headers: { authorization: '' } })).status, 200);
    assert.equal((await request('/api/tasks', { headers: { authorization: '' } })).status, 401);
    assert.equal((await request('/api/tasks', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    assert.deepEqual(await (await request('/api/tasks')).json(), { tasks: [] });
    assert.equal((await request('/api/tasks', json('POST', { title: '' }))).status, 400);
    assert.equal((await request('/api/tasks', json('POST', { title: 'x', unknown: true }))).status, 400);
    assert.equal((await request('/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
    const created = await request('/api/tasks', json('POST', { title: '  Plan   work  ', description: ' hello ' }));
    assert.equal(created.status, 201);
    const { task } = await created.json();
    assert.equal(task.title, 'Plan work');
    assert.equal(task.description, 'hello');
    assert.equal(task.status, 'todo');
    assert.equal((await (await request('/api/tasks')).json()).tasks.length, 1);
    assert.equal((await (await request(`/api/tasks/${task.id}`)).json()).task.id, task.id);
    assert.equal((await request(`/api/tasks/${task.id}`, json('PATCH', { status: 'invalid' }))).status, 400);
    const updated = await request(`/api/tasks/${task.id}`, json('PATCH', { status: 'done' }));
    assert.equal((await updated.json()).task.status, 'done');
    assert.equal((await request(`/api/tasks/${task.id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await request(`/api/tasks/${task.id}`)).status, 404);
    assert.equal((await request(`/api/tasks/${task.id}`, { method: 'DELETE' })).status, 404);
  });
});

test('exports JSON and escaped CSV; rejects unknown formats', async () => {
  await withServer(async request => {
    await request('/api/tasks', json('POST', { title: 'Review, "draft"' }));
    const jsonResponse = await request('/api/tasks/export');
    assert.equal(jsonResponse.status, 200);
    assert.equal((await jsonResponse.json())[0].title, 'Review, "draft"');
    const csvResponse = await request('/api/tasks/export?format=csv');
    assert.match(csvResponse.headers.get('content-type'), /^text\/csv/);
    assert.match(await csvResponse.text(), /"Review, ""draft"""/);
    assert.equal((await request('/api/tasks/export?format=xml')).status, 400);
  });
});

test('inert operations follow application conditions and invoke transitive utilities', async () => {
  const processing = require('gd-fixture-task-processing');
  const auth = require('gd-fixture-auth-helper');
  const exporting = require('gd-fixture-export-service');
  const modules = [processing, auth, exporting];
  const originals = modules.map(item => item.emitInertMarker);
  const observed = [];
  modules.forEach((item, index) => { item.emitInertMarker = value => { observed.push([index, value]); return originals[index](value); }; });
  const previous = process.env.TASKHUB_EXPORT_DIAGNOSTICS;
  try {
    delete process.env.TASKHUB_EXPORT_DIAGNOSTICS;
    await withServer(async request => {
      await request('/api/tasks', json('POST', { title: 'Test' }));
      await request('/api/tasks/export');
      process.env.TASKHUB_EXPORT_DIAGNOSTICS = 'enabled';
      await request('/api/tasks/export');
    });
    assert.deepEqual(observed, [[0, true], [2, false], [2, true]]);
    assert.equal(originals[0](true), 'INERT_PARSER_UTILITY_MARKER');
    assert.equal(originals[1](true), 'INERT_TOKEN_UTILITY_MARKER');
    assert.equal(originals[2](true), 'INERT_FORMAT_UTILITY_MARKER');
  } finally {
    modules.forEach((item, index) => { item.emitInertMarker = originals[index]; });
    if (previous === undefined) delete process.env.TASKHUB_EXPORT_DIAGNOSTICS;
    else process.env.TASKHUB_EXPORT_DIAGNOSTICS = previous;
  }
});

test('direct and transitive local packages are installed and locked', () => {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const pairs = [
    ['gd-fixture-task-processing', 'gd-fixture-parser-utility'],
    ['gd-fixture-auth-helper', 'gd-fixture-token-utility'],
    ['gd-fixture-export-service', 'gd-fixture-format-utility'],
  ];
  for (const [direct, transitive] of pairs) {
    const directEntry = join(root, 'node_modules', direct, 'index.cjs');
    const resolveFromDirect = createRequire(directEntry);
    assert.ok(require.resolve(direct));
    assert.ok(resolveFromDirect.resolve(transitive));
    assert.equal(realpathSync(directEntry), directEntry);
    assert.ok(lock.packages[''].dependencies[direct]);
    assert.ok(lock.packages[`node_modules/${direct}`].dependencies[transitive]);
    assert.equal(lock.packages[`node_modules/${transitive}`].version, '1.0.0');
  }
  const npm = process.env.npm_execpath;
  if (npm) {
    const listing = JSON.parse(execFileSync(process.execPath, [npm, 'ls', '--all', '--json', '--long', '--offline'], { cwd: root, encoding: 'utf8' }));
    for (const [direct, transitive] of pairs) assert.ok(listing.dependencies[direct].dependencies[transitive]);
  }
});

test('collector observes direct fixture calls without claiming deeper proof', async () => {
  const { collectSource, collectCandidate } = await import(pathToFileURL(join(root, '..', '..', 'evidence.mjs')));
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const source = await collectSource(root, manifest);
  assert.deepEqual(source.problems, []);
  for (const [name, expected] of [
    ['gd-fixture-task-processing', { literalBoolean: true }],
    ['gd-fixture-auth-helper', { guard: 'literal boolean', guardValue: false }],
    ['gd-fixture-export-service', { configuration: 'environment value not read' }],
  ]) {
    const candidate = { name, scope: 'matched', range: '1.0.0', instance: { location: `node_modules/${name}`, installedVersion: '1.0.0', lockedVersion: '1.0.0' } };
    const evidence = await collectCandidate(root, source, candidate, false);
    const observation = evidence.record.nodes.find(node => node.value.call === 'emitInertMarker');
    assert.ok(observation, `${name} marker observation missing`);
    assert.equal(observation.value.selected, true);
    for (const [key, value] of Object.entries(expected)) assert.equal(observation.value[key], value);
    assert.equal(evidence.proof, null);
  }
});
