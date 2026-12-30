import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { analyzeSource, descendants, environmentRead, memberName } from './evidence.mjs';
import { packageLocation, packageName } from './inventory.mjs';
import { boundedFile, inside, readJson } from './system.mjs';
import semver from 'semver';

const functions = new Set(['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration']);
const label = (root, file) => relative(root, file).replaceAll('\\', '/');
const initializer = (fn, name) => fn.body.body?.flatMap(node => node.type === 'VariableDeclaration' && node.kind === 'const'
  ? node.declarations : []).find(decl => decl.id.name === name)?.init;
const statements = fn => fn.body.body ?? [];

function exits(node) {
  if (!node) return false;
  if (['ReturnStatement', 'ThrowStatement', 'BreakStatement', 'ContinueStatement'].includes(node.type)) return true;
  if (node.type === 'BlockStatement') return node.body.some(exits);
  if (node.type !== 'IfStatement') return false;
  if (node.test.type === 'Literal' && typeof node.test.value === 'boolean') {
    return exits(node.test.value ? node.consequent : node.alternate);
  }
  return exits(node.consequent) && exits(node.alternate);
}

export function bindingModified(file, name) {
  function touches(node) {
    if (!node) return false;
    if (node.type === 'Identifier') return node.name === name;
    return node.type === 'MemberExpression' && touches(node.object);
  }
  for (const { node } of descendants(file.tree)) {
    if (node.type === 'AssignmentExpression' && touches(node.left)) return true;
    if (node.type === 'UpdateExpression' && touches(node.argument)) return true;
    if (node.type === 'UnaryExpression' && node.operator === 'delete' && touches(node.argument)) return true;
    if (node.type === 'WithStatement' || (node.type === 'CallExpression' && node.callee.name === 'eval')) return true;
    if (node.type === 'CallExpression' && ['Object', 'Reflect'].includes(node.callee.object?.name)
      && ['assign', 'defineProperties', 'defineProperty', 'set', 'setPrototypeOf'].includes(memberName(node.callee))
      && touches(node.arguments[0])) return true;
  }
  return false;
}

function exported(file) {
  const result = new Map();
  if (!file?.commonjs) return result;
  const body = file.tree.body;
  if (body.some(exits)) return result;
  const named = new Map(body.filter(node => node.type === 'FunctionDeclaration').map(node => [node.id.name, node]));
  function add(key, value) {
    const fn = value?.type === 'Identifier' ? named.get(value.name) : value;
    result.set(key, !result.has(key) && functions.has(fn?.type) && !fn.generator ? fn : null);
  }
  for (const { node, parents } of descendants(file.tree)) {
    if (node.type !== 'AssignmentExpression' && node.type !== 'UpdateExpression'
      && !(node.type === 'UnaryExpression' && node.operator === 'delete')) continue;
    const left = node.left;
    const target = left ?? node.argument;
    if (target.name === 'exports' || target.name === 'module'
      || (target.computed && (['exports', 'module'].includes(target.object?.name)
        || memberName(target.object) === 'exports'))) return new Map();
    if (!left) {
      if (target.object?.name === 'exports' || memberName(target.object) === 'exports') return new Map();
      continue;
    }
    const base = memberName(left?.object) === 'exports' && left.object.object?.name === 'module';
    const whole = memberName(left) === 'exports' && left.object?.name === 'module';
    const field = (base || left.object?.name === 'exports') && memberName(left);
    if (!whole && !field) continue;
    if (parents.length !== 2 || node.operator !== '=') return new Map();
    if (whole) {
      if (result.size) return new Map();
      if (node.right.type === 'ObjectExpression') {
        for (const property of node.right.properties) {
          if (property.type !== 'Property' || property.computed || property.key.type !== 'Identifier') return new Map();
          add(property.key.name, property.value);
        }
      } else add('', node.right);
    } else add(field, node.right);
  }
  return result;
}

function returned(fn, name) {
  const last = statements(fn).at(-1);
  return last?.type === 'ReturnStatement' && last.argument?.name === name;
}

function factoryReceiver(file, fn, routing, router) {
  const bindings = new Set(file.imports.filter(item => item.mode === 'cjs' && item.specifier === routing.package)
    .flatMap(item => item.bindings.map(binding => binding.name)).filter(name => !bindingModified(file, name)));
  const declarations = statements(fn).flatMap(node => node.type === 'VariableDeclaration' && node.kind === 'const' ? node.declarations : []);
  return declarations.find(decl => {
    const call = decl.init;
    return decl.id.type === 'Identifier' && call?.type === 'CallExpression' && returned(fn, decl.id.name)
      && !bindingModified(file, decl.id.name)
      && (router ? memberName(call.callee) === routing.routerFactory && bindings.has(call.callee.object.name) : bindings.has(call.callee.name));
  })?.id.name;
}

function registrations(fn, receiver) {
  if (!receiver) return [];
  return statements(fn).filter(node => node.type === 'ExpressionStatement')
    .map(node => node.expression)
    .filter(node => node.type === 'CallExpression' && node.callee.object?.name === receiver && memberName(node.callee));
}

export async function applicationScopes(source, select, routing) {
  const scopes = new Map();
  const known = new Map(source.files.map(file => [file.path, file]));
  function localFactory(file, fn, argument) {
    const call = argument.type === 'Identifier' ? initializer(fn, argument.name) : argument;
    if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier') return null;
    const imported = file.imports.find(item => item.mode === 'cjs' && item.specifier.startsWith('.')
      && item.bindings.some(binding => binding.name === call.callee.name && binding.member === null));
    if (!imported) return null;
    const path = resolve(dirname(file.path), imported.specifier);
    const target = ['.js', '.cjs'].includes(extname(path)) ? known.get(path) : null;
    const factory = exported(target).get('');
    return factory ? { file: target, factory, line: call.loc.start.line } : null;
  }
  function add(handler, scope) {
    if (functions.has(handler?.type) && !handler.generator) scopes.set(handler, [...(scopes.get(handler) ?? []), scope]);
  }
  for (const entry of source.files.filter(file => file.entry)) for (const factory of exported(entry).values()) {
    if (!factory) continue;
    add(factory, { kind: 'exported application function' });
    if (!routing) continue;
    const app = factoryReceiver(entry, factory, routing, false);
    if (!app || !await select(entry.path, routing.package)) continue;
    for (const mount of registrations(factory, app)) {
      if (memberName(mount.callee) !== routing.mount || typeof mount.arguments[0]?.value !== 'string') continue;
      const mountPath = mount.arguments[0].value;
      for (const argument of mount.arguments.slice(1)) {
        const target = localFactory(entry, factory, argument);
        if (!target) continue;
        const registration = { entryFile: entry.file, mountLine: mount.loc.start.line, factoryLine: target.line, mountPath };
        const router = factoryReceiver(target.file, target.factory, routing, true);
        const verifiedRouter = router && await select(target.file.path, routing.package);
        for (const route of registrations(target.factory, verifiedRouter ? router : null)) {
          const method = memberName(route.callee);
          if (!routing.routeMethods.includes(method) || typeof route.arguments[0]?.value !== 'string') continue;
          add(route.arguments.at(-1), { ...registration, kind: 'mounted route', method: method.toUpperCase(),
            routePath: route.arguments[0].value, routeLine: route.loc.start.line, precedingMiddleware: mount.arguments.length > 2 });
        }
        const last = statements(target.factory).at(-1);
        if (last?.type === 'ReturnStatement') add(last.argument, { ...registration, kind: 'mounted middleware' });
      }
    }
  }
  return scopes;
}

export function supportedCall(call, handler) {
  const index = call.parents.lastIndexOf(handler);
  if (index === -1) return false;
  const branch = [...call.parents.slice(index + 1), call.node];
  return branch.slice(0, -1).every((node, i) => {
    const child = branch[i + 1];
    if (node.type === 'IfStatement') return child === node.consequent || child === node.alternate;
    if (node.type === 'BlockStatement') {
      const before = node.body.slice(0, node.body.indexOf(child));
      return !before.some(exits);
    }
    return ['ExpressionStatement', 'ReturnStatement'].includes(node.type);
  });
}

export function argumentFact(expression, params = [], incoming = []) {
  if (expression?.type === 'Literal' && typeof expression.value === 'boolean') return { kind: 'boolean', value: expression.value };
  if (expression?.type === 'Identifier') {
    const index = params.findIndex(param => param.type === 'Identifier' && param.name === expression.name);
    if (index >= 0) return incoming[index] ?? { kind: 'unknown' };
  }
  return { kind: environmentRead(expression) ? 'unknown environment' : 'unknown' };
}

export function instanceResolver(root, inventory) {
  const byLocation = new Map(inventory.packages.map(item => [item.location, item]));
  const cache = new Map();
  async function locate(importer, name) {
    if (!inside(root, importer) || !packageName(name)) return null;
    let cursor = dirname(importer);
    while (inside(root, cursor)) {
      if (basename(cursor) !== 'node_modules') {
        const folder = join(cursor, 'node_modules', name);
        try {
          const info = await lstat(folder);
          const location = packageLocation(label(root, folder));
          if (!location || !info.isDirectory() || await realpath(folder) !== folder) return null;
          const instance = byLocation.get(location);
          if (instance?.state !== 'matched' || instance.name !== name) return null;
          const manifestPath = join(folder, 'package.json');
          if (await realpath(manifestPath) !== manifestPath) return null;
          const manifest = await readJson(root, manifestPath, 65536);
          if (manifest.name !== name || manifest.version !== instance.installedVersion || manifest.version !== instance.lockedVersion
            || manifest.exports || manifest.type === 'module') return null;
          const main = typeof manifest.main === 'string' ? manifest.main : 'index.js';
          const entry = resolve(folder, main);
          if (!inside(folder, entry) || !['.js', '.cjs'].includes(extname(entry)) || label(folder, entry).includes('/')
            || await realpath(entry) !== entry || !(await lstat(entry)).isFile()) return null;
          return { instance, entry };
        } catch (error) {
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return null;
          if (byLocation.has(packageLocation(label(root, folder)))) return null;
        }
      }
      if (cursor === root) break;
      cursor = dirname(cursor);
    }
    return null;
  }
  return (importer, name) => {
    const key = `${dirname(importer)}|${name}`;
    if (!cache.has(key)) cache.set(key, locate(importer, name));
    return cache.get(key);
  };
}

export function forwardingTracer(root, select, lockfile) {
  const parsed = new Map();
  let bytes = 0;
  async function load({ entry }) {
    if (parsed.size >= 24 || bytes >= 384 * 1024) return null;
    const file = await boundedFile(root, entry, Math.min(64 * 1024, 384 * 1024 - bytes));
    if (file.path !== entry) return null;
    bytes += Buffer.byteLength(file.text);
    return { ...analyzeSource(file.text, 'script'), path: entry };
  }
  async function trace(selected, operation, args, terminal, trail = []) {
    if (trail.length >= 4 || trail.some(hop => hop.instance === selected.instance.location)) return { hops: trail, complete: false };
    const { name, location, installedVersion } = selected.instance;
    const pathKey = selected.entry;
    if (!parsed.has(pathKey)) parsed.set(pathKey, load(selected).catch(() => null));
    const file = await parsed.get(pathKey);
    const fn = exported(file).get(operation);
    if (!fn) return { hops: trail, complete: false };
    const hop = { package: name, instance: location, version: installedVersion, operation, args,
      file: label(root, file.path), line: fn.loc.start.line };
    const hops = [...trail, hop];
    if (name === terminal.package) {
      return { hops, complete: operation === terminal.operation && semver.satisfies(installedVersion, terminal.range) };
    }
    const body = fn.body.type === 'BlockStatement'
      ? fn.body.body.length === 1 && fn.body.body[0].type === 'ReturnStatement' ? fn.body.body[0].argument : null
      : fn.body;
    const next = file.calls.find(call => call.node === body && call.imported.mode === 'cjs');
    if (!next || next.imported.specifier.startsWith('.') || fn.params.some(param => param.type !== 'Identifier')
      || bindingModified(file, next.name)
      || !['dependencies', 'optionalDependencies', 'peerDependencies'].some(field =>
        Object.hasOwn(lockfile.packages[location]?.[field] ?? {}, next.imported.specifier))) {
      return { hops, complete: false };
    }
    const target = await select(file.path, next.imported.specifier);
    if (!target) return { hops, complete: false };
    return trace(target, next.member, next.node.arguments.slice(0, 8).map(arg => argumentFact(arg, fn.params, args)), terminal, hops);
  }
  return trace;
}
