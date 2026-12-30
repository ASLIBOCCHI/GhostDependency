import { createRequire } from 'node:module';
import { realpath } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { parse } from 'acorn';
import { boundedFile, inside, readJson } from './system.mjs';
import { record } from './inventory.mjs';

const fileLimit = 64 * 1024;
const fileCount = 24;
const totalLimit = 384 * 1024;
const extensions = new Set(['.js', '.cjs', '.mjs']);
const entryDefaults = ['index.js', 'index.cjs', 'index.mjs', 'app.js', 'server.js'];
const declarationKinds = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function pathLabel(root, path) {
  return relative(root, path).replaceAll('\\', '/');
}

function entryPoints(manifest) {
  const result = new Set(typeof manifest.main === 'string' ? [manifest.main] : []);
  const exports = record(manifest.exports) ? manifest.exports['.'] ?? manifest.exports : manifest.exports;
  const options = [[exports, 0]];
  while (options.length && result.size < 8) {
    const [value, depth] = options.pop();
    if (typeof value === 'string') result.add(value);
    else if (record(value) && depth < 4) {
      for (const condition of ['import', 'require', 'node', 'default']) {
        if (Object.hasOwn(value, condition)) options.push([value[condition], depth + 1]);
      }
    }
  }
  return result.size ? [...result] : entryDefaults;
}

export function* descendants(root) {
  const stack = [{ node: root, parents: [] }];
  while (stack.length) {
    const item = stack.pop();
    yield item;
    const next = [...item.parents, item.node];
    for (const value of Object.values(item.node).reverse()) {
      if (value?.type) stack.push({ node: value, parents: next });
      else if (Array.isArray(value)) {
        for (const child of value.slice().reverse()) if (child?.type) stack.push({ node: child, parents: next });
      }
    }
  }
}

function variableNames(pattern) {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier': return [pattern.name];
    case 'RestElement': return variableNames(pattern.argument);
    case 'AssignmentPattern': return variableNames(pattern.left);
    case 'ArrayPattern': return pattern.elements.flatMap(variableNames);
    case 'ObjectPattern': return pattern.properties.flatMap(property => variableNames(property.type === 'RestElement' ? property.argument : property.value));
    default: return [];
  }
}

function requireSource(node) {
  if (node?.type === 'CallExpression' && node.callee.type === 'Identifier'
    && node.callee.name === 'require' && node.arguments.length === 1
    && typeof node.arguments[0].value === 'string') return node.arguments[0].value;
  return null;
}

export function memberName(node) {
  return node?.type === 'MemberExpression' && !node.computed && !node.optional ? node.property.name : null;
}

export function environmentRead(node) {
  if (!node) return false;
  return Array.from(descendants(node)).some(({ node: child }) =>
    (child.type === 'MemberExpression' && memberName(child) === 'env'
      && child.object.type === 'Identifier' && child.object.name === 'process'));
}

function locations(tree) {
  const names = new Map();
  const writes = new Set();
  const items = [...descendants(tree)];
  for (const { node } of items) {
    let listed = [];
    if (node.type === 'VariableDeclarator') listed = variableNames(node.id);
    else if (declarationKinds.has(node.type)) listed = [...variableNames(node.id), ...node.params.flatMap(variableNames)];
    else if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') listed = variableNames(node.id);
    else if (node.type === 'CatchClause') listed = variableNames(node.param);
    else if (node.type === 'ImportDeclaration') listed = node.specifiers.map(spec => spec.local.name);
    for (const name of listed) names.set(name, (names.get(name) ?? 0) + 1);
    if (node.type === 'AssignmentExpression') variableNames(node.left).forEach(name => writes.add(name));
    if (node.type === 'UpdateExpression') variableNames(node.argument).forEach(name => writes.add(name));
  }
  return { names, writes, items };
}

export function analyzeSource(text, mode) {
  const tree = parse(text, { ecmaVersion: 'latest', sourceType: mode, locations: true });
  const { names, writes, items } = locations(tree);
  const reliable = name => names.get(name) === 1 && !writes.has(name);
  const imports = [];
  const relativeImports = new Set();
  const constants = new Map();
  const cjs = mode === 'script' && !names.has('require') && !writes.has('require');
  for (const statement of tree.body) {
    if (statement.type === 'ImportDeclaration') {
      const specifier = statement.source.value;
      if (specifier.startsWith('.')) relativeImports.add(specifier);
      imports.push({ specifier, mode: 'esm', line: statement.loc.start.line, bindings: statement.specifiers
        .filter(spec => reliable(spec.local.name))
        .map(spec => ({ name: spec.local.name, member: spec.imported?.name ?? null,
          namespace: spec.type === 'ImportNamespaceSpecifier' })) });
    }
    if (statement.type !== 'VariableDeclaration') continue;
    for (const decl of statement.declarations) {
      if (statement.kind === 'const' && decl.id.type === 'Identifier' && reliable(decl.id.name)
        && decl.init?.type === 'Literal' && typeof decl.init.value === 'boolean') {
        constants.set(decl.id.name, { value: decl.init.value, before: decl.end });
      }
      if (!cjs) continue;
      const specifier = requireSource(decl.init);
      if (!specifier) continue;
      if (specifier.startsWith('.')) relativeImports.add(specifier);
      const bindings = decl.id.type === 'Identifier' ? [{ name: decl.id.name, member: null, namespace: true }]
        : decl.id.type === 'ObjectPattern' ? decl.id.properties.filter(p =>
          p.type === 'Property' && p.key.type === 'Identifier' && p.value.type === 'Identifier' && !p.computed)
          .map(p => ({ name: p.value.name, member: p.key.name, namespace: false })) : [];
      imports.push({ specifier, mode: 'cjs', line: decl.loc.start.line,
        bindings: bindings.filter(item => reliable(item.name)) });
    }
  }
  if (cjs) {
    for (const { node, parents } of items) {
      const specifier = requireSource(node);
      if (specifier && specifier.startsWith('.')) relativeImports.add(specifier);
      if (specifier && parents.at(-1)?.type !== 'VariableDeclarator' && !specifier.startsWith('.')) {
        imports.push({ specifier, mode: 'cjs', line: node.loc.start.line, bindings: [] });
      }
    }
  }
  const calls = [];
  const bindings = new Map();
  for (const imported of imports) {
    for (const binding of imported.bindings) bindings.set(binding.name, { imported, binding });
  }
  for (const { node, parents } of items) {
    if (node.type !== 'CallExpression' || node.optional) continue;
    const callee = node.callee;
    const name = callee.type === 'Identifier' ? callee.name : memberName(callee) ? callee.object.name : null;
    const match = bindings.get(name);
    if (!match) continue;
    const { imported, binding } = match;
    const method = memberName(callee);
    if (method && !binding.namespace) continue;
    const argument = node.arguments[0];
    const guard = [...parents].reverse().find(parent => parent.type === 'IfStatement');
    const inBranch = guard && parents[parents.indexOf(guard) + 1];
    const literal = guard?.test.type === 'Literal' ? guard.test.value : undefined;
    const constant = guard?.test.type === 'Identifier' ? constants.get(guard.test.name) : null;
    const condition = typeof literal === 'boolean' ? literal : constant?.before < guard?.start ? constant.value : undefined;
    const guardType = !inBranch ? null : inBranch === guard.consequent ? 'then' : inBranch === guard.alternate ? 'else' : null;
    const guardForm = guardType ? (typeof condition === 'boolean' ? 'literal boolean'
      : environmentRead(guard.test) ? 'environment-dependent' : 'unresolved condition') : null;
    const handler = parents.find(parent => declarationKinds.has(parent.type));
    const assignment = parents[2];
    const isExport = assignment?.type === 'AssignmentExpression' && assignment.operator === '='
      && assignment.left.object?.name === 'exports' && memberName(assignment.left)
      && assignment.right === handler && !names.has('exports') && !writes.has('exports');
    const scope = isExport ? 'exported CommonJS handler' : parents.some(parent => declarationKinds.has(parent.type))
      ? 'function body' : 'top-level expression';
    const guards = parents.flatMap((parent, index) => {
      if (parent.type !== 'IfStatement') return [];
      const child = parents[index + 1] ?? node;
      const branch = child === parent.consequent ? 'then' : child === parent.alternate ? 'else' : null;
      if (!branch) return [];
      const binding = parent.test.type === 'Identifier' ? constants.get(parent.test.name) : null;
      const known = parent.test.type === 'Literal' ? parent.test.value : binding?.before < parent.start ? binding.value : null;
      return [{ branch, value: typeof known === 'boolean' ? known : null, line: parent.loc.start.line,
        environment: environmentRead(parent.test) }];
    });
    calls.push({ imported, name, member: method ?? binding.member ?? '(direct call)', line: node.loc.start.line,
      node, parents, guards,
      scope, guard: guardForm, guardLine: guardType ? guard.loc.start.line : null,
      guardValue: guardType && typeof condition === 'boolean' ? condition : null, guardBranch: guardType,
      configuration: environmentRead(argument) || (guardType && environmentRead(guard.test)) ? 'environment value not read' : null,
      literalBoolean: argument?.type === 'Literal' && typeof argument.value === 'boolean' ? argument.value : null });
  }
  return { imports, relativeImports, calls, tree, commonjs: cjs };
}

export async function collectSource(root, manifest) {
  const entries = new Set(entryPoints(manifest).map(file => resolve(root, file)));
  const queue = [...entries];
  const files = [];
  const problems = new Set();
  const visited = new Set();
  let bytes = 0;
  while (queue.length && visited.size < fileCount && bytes < totalLimit) {
    const input = queue.shift();
    if (visited.has(input)) continue;
    if (!inside(root, input) || pathLabel(root, input).split('/').includes('node_modules')) {
      problems.add('An application source reference was outside the allowed application paths.');
      continue;
    }
    visited.add(input);
    const options = extname(input) ? [input] : [input + '.js', input + '.cjs', input + '.mjs', join(input, 'index.js')];
    for (const path of options) {
      if (!extensions.has(extname(path))) {
        problems.add('Some entry points or local references use unsupported file types.');
        continue;
      }
      try {
        const file = await boundedFile(root, path, Math.min(fileLimit, totalLimit - bytes));
        const label = pathLabel(root, file.path);
        if (label.split('/').includes('node_modules') || files.some(item => item.file === label)) break;
        bytes += Buffer.byteLength(file.text);
        const mode = extname(file.path) === '.mjs' || (extname(file.path) === '.js' && manifest.type === 'module') ? 'module' : 'script';
        let data;
        try {
          data = analyzeSource(file.text, mode);
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          try { data = analyzeSource(file.text, mode === 'module' ? 'script' : 'module'); }
          catch (fallbackError) {
            if (!(fallbackError instanceof SyntaxError)) throw fallbackError;
            problems.add('Some JavaScript files could not be parsed within the supported syntax.');
            break;
          }
          // An inferred syntax mode cannot establish Node's module loading mode.
          for (const entry of data.imports) entry.mode = 'unverified module mode';
          data.commonjs = false;
        }
        files.push({ file: label, path: file.path, entry: entries.has(input), ...data });
        for (const source of data.relativeImports) queue.push(resolve(dirname(file.path), source));
        break;
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') problems.add('Some source files were unreadable, outside the project or too large.');
      }
    }
  }
  if (queue.length) problems.add('Source collection reached its file or byte limit.');
  return { files, problems: [...problems] };
}

async function resolvesTo(root, path, candidate) {
  try {
    const expected = resolve(root, candidate.instance.location);
    if (await realpath(expected) !== expected) return false;
    const selected = await realpath(createRequire(path).resolve(candidate.name));
    if (!inside(expected, selected) || pathLabel(expected, selected).split('/').includes('node_modules')) return false;
    const manifest = await readJson(root, join(candidate.instance.location, 'package.json'), fileLimit);
    return manifest.name === candidate.name && manifest.version === candidate.instance.installedVersion;
  } catch {
    return false;
  }
}

export async function collectCandidate(root, source, candidate) {
  const observations = [];
  const { scope, range, instance, name } = candidate;
  for (const file of source.files) {
    const imports = file.imports.filter(item => item.specifier === name);
    if (!imports.length) continue;
    const mayResolve = scope === 'matched' && imports.some(item => item.mode === 'cjs');
    const resolved = mayResolve && await resolvesTo(root, file.path, candidate);
    for (const imported of imports.slice(0, 10)) {
      const calls = file.calls.filter(call => call.imported === imported);
      const selected = Boolean(resolved && imported.mode === 'cjs');
      for (const call of calls.length ? calls.slice(0, 8) : [null]) {
        observations.push({ file: file.file, line: call?.line ?? imported.line, importLine: imported.line,
          importMode: imported.mode, selected, call: call?.member ?? null, scope: call?.scope ?? null,
          guard: call?.guard ?? null, guardLine: call?.guardLine ?? null, guardValue: call?.guardValue ?? null,
          guardBranch: call?.guardBranch ?? null, configuration: call?.configuration ?? null,
          literalBoolean: call?.literalBoolean ?? null });
      }
    }
  }
  const eligible = scope === 'matched' && observations.some(item => item.selected && item.call);
  const gaps = [];
  if (scope !== 'matched') gaps.push('Installed version and audited lockfile location were not both confirmed.');
  if (!observations.length) gaps.push('No relevant import was found in the source inspected.');
  else if (!observations.some(item => item.selected)) gaps.push('The selected package instance could not be established for the observed import.');
  else if (!eligible) gaps.push('No statically identifiable call was found for the bound import.');
  gaps.push('The npm audit record lacks a verified affected operation and its application-level trigger and safeguard conditions.');
  if (observations.some(item => item.configuration)) gaps.push('The effective runtime configuration is unknown.');
  if (source.problems.length || observations.length > 8) gaps.push('Source observations were incomplete or bounded.');

  const nodes = [
    { id: 'N1', kind: 'advisory', value: { name, range }, source: 'npm audit' },
    { id: 'N2', kind: 'package instance', value: { version: instance.installedVersion, lockfileVersion: instance.lockedVersion, scope },
      source: instance.verification === 'synthetic-fixture-manifest' ? 'Synthetic fixture manifest and lockfile' : 'npm ls and lockfile' },
  ];
  const edges = [];
  for (const observation of observations.slice(0, 8)) {
    const id = `N${nodes.length + 1}`;
    const { file, line, ...value } = observation;
    nodes.push({ id, kind: 'static source observation', value, source: `Application source, line ${line}` });
    if (observation.selected) edges.push({ id: `E${edges.length + 1}`, from: id, to: 'N2',
      kind: 'CommonJS importer resolves to installed instance', value: null, source: 'Node module resolution, without loading' });
  }
  return { record: { schema: 2, nodes, edges }, eligible, gaps, proof: null,
    locations: observations.slice(0, 8).map(({ file, line, importLine, guardLine }, index) =>
      ({ evidenceId: `N${index + 3}`, file, line, importLine, guardLine })) };
}
