import { isDeepStrictEqual } from 'node:util';
import { isAbsolute, relative } from 'node:path';
import semver from 'semver';

const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const packagePattern = '(?:@[a-z0-9_.-]+/)?[a-z0-9_.-]+';
const packageExpression = new RegExp(`^${packagePattern}$`);
const locationExpression = new RegExp(`^(?:node_modules/${packagePattern}/)*node_modules/${packagePattern}$`);
const maxWalk = 30000;

export function packageName(name) {
  return typeof name === 'string' && name.length <= 214 && packageExpression.test(name)
    && name.split('/').every(part => part !== '.' && part !== '..');
}

export function packageLocation(path) {
  if (typeof path !== 'string' || path.length > 1500 || !locationExpression.test(path)) return null;
  return path.split('/').every(part => part !== '.' && part !== '..') ? path : null;
}

export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function entries(value) {
  return record(value) ? Object.entries(value) : [];
}

function dependencies(value) {
  return [...new Set(dependencyFields.flatMap(field => entries(value?.[field]).map(([name]) => name)))].filter(packageName);
}

function identity(location, data) {
  const installName = location.split(/(?:^|\/)node_modules\//u).at(-1);
  return packageName(data.name) ? data.name : installName;
}

function lockMatches(lock, importer, name) {
  let current = importer;
  while (current) {
    const nested = `${current}/node_modules/${name}`;
    if (lock.has(nested)) return nested;
    const parent = current.lastIndexOf('/node_modules/');
    current = parent === -1 ? '' : current.slice(0, parent);
  }
  const root = `node_modules/${name}`;
  return lock.has(root) ? root : null;
}

export function buildInventory(manifest, lockfile, listing) {
  if (!record(manifest) || !record(lockfile?.packages) || ![2, 3].includes(lockfile.lockfileVersion)
      || !record(lockfile.packages[''])) {
    throw new Error('A package.json and an npm lockfile v2 or v3 are required.');
  }
  const roots = dependencies(manifest);
  const locked = new Map();
  const instances = new Map();
  const warnings = new Set();
  let walked = 0;
  let installedNodes = 0;
  let omitted = 0;

  for (const [path, info] of Object.entries(lockfile.packages)) {
    if (!path) continue;
    const location = packageLocation(path);
    if (!location || !record(info)) {
      omitted++;
      continue;
    }
    const version = semver.valid(info.version);
    const name = identity(location, info);
    locked.set(location, info);
    instances.set(location, { name, location, lockedVersion: version, installedVersion: null,
      state: info.link ? 'linked' : 'lockfile-only', paths: [], installedPaths: [], lockedPaths: [] });
  }
  const pending = roots.map(name => ({ name, importer: '', chain: [], seen: [] }));
  while (pending.length && walked++ < maxWalk) {
    const { name, importer, chain, seen } = pending.pop();
    const path = lockMatches(locked, importer, name);
    if (!path || seen.includes(path) || chain.length >= 32) continue;
    const next = [...chain, name];
    instances.get(path).lockedPaths.push(next);
    for (const child of dependencies(locked.get(path))) pending.push({ name: child, importer: path, chain: next, seen: [...seen, path] });
  }
  if (pending.length) warnings.add('Lockfile dependency traversal reached its limit.');
  if (omitted) warnings.add('Some nonstandard lockfile locations were omitted.');

  const listRoot = record(listing.data) && (listing.code === 0 || listing.data.error?.code === 'ELSPROBLEMS')
    && (!listing.data.error || listing.data.error.code === 'ELSPROBLEMS') ? listing.data : null;
  const stack = [{ children: listRoot?.dependencies, chain: [] }];
  while (stack.length && installedNodes < maxWalk) {
    const { children, chain } = stack.pop();
    if (chain.length >= 32) {
      warnings.add('Installed dependency depth reached its limit.');
      continue;
    }
    for (const [name, node] of entries(children)) {
      if (!packageName(name) || !record(node)) continue;
      if (installedNodes++ >= maxWalk) break;
      const next = [...chain, name];
      stack.push({ children: node.dependencies, chain: next });
      const location = typeof node.path === 'string' && isAbsolute(node.path) && typeof listRoot.path === 'string'
        ? packageLocation(relative(listRoot.path, node.path).replaceAll('\\', '/')) : packageLocation(node.location);
      if (!location || node.missing) continue;
      const version = semver.valid(node.version);
      if (!version) continue;
      const instance = instances.get(location) ?? { name: packageName(node.name) ? node.name : name,
        location, lockedVersion: null, installedVersion: null, state: 'installed-only', paths: [], installedPaths: [], lockedPaths: [] };
      if (instance.installedVersion && instance.installedVersion !== version) instance.state = 'conflict';
      instance.installedVersion = version;
      if (node.invalid || node.extraneous || (instance.lockedVersion && instance.lockedVersion !== version)) {
        instance.state = 'conflict';
      } else if (instance.state === 'lockfile-only') instance.state = 'matched';
      instance.installedPaths.push(next);
      instances.set(location, instance);
    }
  }
  if (stack.length) warnings.add('Installed dependency traversal reached its limit.');
  if (!listRoot) warnings.add('npm ls was unavailable or returned unusable JSON. Inventory comes from the lockfile.');
  else if (listing.code !== 0 || listRoot.problems?.length) warnings.add('npm ls reported an incomplete or inconsistent installation.');
  if (listRoot && instances.size && ![...instances.values()].some(item => item.installedVersion)) {
    warnings.add('No installed package locations were confirmed by npm ls.');
  }
  if (manifest.workspaces || entries(lockfile.packages).some(([, info]) => info?.link)) {
    warnings.add('Workspace and linked package resolution is outside the supported scope.');
  }
  const manifestDiffers = dependencyFields.some(field =>
    !isDeepStrictEqual(Object.fromEntries(entries(manifest[field])), Object.fromEntries(entries(lockfile.packages[''][field]))));
  if (manifestDiffers) warnings.add('Root dependency declarations differ between the manifest and lockfile.');

  const problems = [...warnings];
  const packages = [...instances.values()].map(instance => {
    const unique = new Map([...instance.installedPaths, ...instance.lockedPaths].map(path => [path.join('>'), path]));
    instance.paths = [...unique.values()].slice(0, 20);
    instance.direct = instance.paths.some(path => path.length === 1);
    instance.transitive = instance.paths.some(path => path.length > 1);
    if (unique.size > 20) instance.pathsTruncated = true;
    return instance;
  }).sort((a, b) => a.location.localeCompare(b.location, 'en'));
  return { status: listRoot ? (problems.length ? 'partial' : 'installed-and-lockfile') : 'lockfile-only',
    npmStatus: listRoot ? (listing.code === 0 ? 'ok' : 'partial') : (listing.problem ?? 'invalid-inventory'),
    manifestDiffers, problems, packages };
}

// The audit mirror carries only public npm names, exact versions and normal semver ranges.
export function auditInputs(manifest, lockfile) {
  if (manifest.workspaces || !record(lockfile?.packages)) return null;
  const name = 'ghostdependency-audit-mirror';
  const version = '0.0.0';
  const filteredManifest = { name, version };
  const filteredLock = { name, version, lockfileVersion: lockfile.lockfileVersion, packages: Object.create(null) };
  function copyDependencies(from, to) {
    for (const field of dependencyFields) {
      const items = entries(from[field]);
      if (items.some(([key, range]) =>
        !packageName(key) || typeof range !== 'string' || range.length > 256 || !semver.validRange(range))) return false;
      if (items.length) to[field] = Object.fromEntries(items);
    }
    return true;
  }
  if (!copyDependencies(manifest, filteredManifest)) return null;
  for (const [location, info] of Object.entries(lockfile.packages)) {
    if (!record(info)) return null;
    const item = {};
    if (location) {
      if (!packageLocation(location) || info.link || !semver.valid(info.version)
        || (info.name && (!packageName(info.name) || location.split(/(?:^|\/)node_modules\//u).at(-1) !== info.name))) return null;
      if (info.resolved) {
        try {
          const origin = new URL(info.resolved);
          if (origin.origin !== 'https://registry.npmjs.org' || origin.username || origin.password || origin.search || origin.hash) return null;
        } catch { return null; }
      }
      item.version = info.version;
      for (const flag of ['dev', 'optional', 'peer', 'devOptional', 'inBundle', 'hasInstallScript']) {
        if (info[flag] === true) item[flag] = true;
      }
    } else Object.assign(item, { name, version });
    if (!copyDependencies(info, item)) return null;
    filteredLock.packages[location] = item;
  }
  return { manifest: filteredManifest, lockfile: filteredLock };
}
