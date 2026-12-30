import { isAbsolute, relative } from 'node:path';
import semver from 'semver';
import { packageLocation, packageName, record } from './inventory.mjs';
import { boundedFile } from './system.mjs';

const operationName = /^[A-Za-z_$][\w$]{0,63}$/u;
const advisoryId = /^SYNTH-[A-Z0-9_-]{1,73}$/u;

function exactKeys(value, required, optional = []) {
  return record(value) && required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function validRange(value) {
  return typeof value === 'string' && value.length <= 256 && value.trim().length > 0 && semver.validRange(value) !== null;
}

function criterion(value) {
  if (!exactKeys(value, ['operation', 'argumentIndex', 'equals'], ['terminal'])
    || typeof value.operation !== 'string' || !operationName.test(value.operation)
    || !Number.isInteger(value.argumentIndex) || value.argumentIndex < 0 || value.argumentIndex > 7
    || typeof value.equals !== 'boolean') return false;
  if (!Object.hasOwn(value, 'terminal')) return true;
  const terminal = value.terminal;
  return exactKeys(terminal, ['package', 'range', 'operation']) && packageName(terminal.package)
    && validRange(terminal.range) && typeof terminal.operation === 'string' && operationName.test(terminal.operation);
}

export function validateSynthetic(data) {
  const fail = () => { throw new Error('Invalid synthetic advisory schema. Use labeled audit-v2 records with unique SYNTH IDs, package locations and boolean operation criteria.'); };
  if (!exactKeys(data, ['auditReportVersion', 'synthetic', 'vulnerabilities'], ['notice', 'routing'])
    || data.auditReportVersion !== 2 || data.synthetic !== true || !record(data.vulnerabilities)) fail();
  const routing = data.routing;
  if (Object.hasOwn(data, 'routing') && (!exactKeys(routing, ['package', 'routerFactory', 'mount', 'routeMethods'])
    || !packageName(routing.package) || typeof routing.routerFactory !== 'string' || !operationName.test(routing.routerFactory)
    || typeof routing.mount !== 'string' || !operationName.test(routing.mount)
    || !Array.isArray(routing.routeMethods) || !routing.routeMethods.length || routing.routeMethods.length > 8
    || routing.routeMethods.some(method => typeof method !== 'string' || !/^[a-z]{2,12}$/u.test(method))
    || routing.routeMethods.includes(routing.mount))) fail();
  const entries = Object.entries(data.vulnerabilities);
  if (entries.length > 40 || ('notice' in data && typeof data.notice !== 'string')) fail();
  const seen = new Set();
  for (const [name, entry] of entries) {
    if (!packageName(name) || !exactKeys(entry, ['via', 'nodes'], ['synthetic'])
      || ('synthetic' in entry && entry.synthetic !== true)
      || !Array.isArray(entry.nodes) || !entry.nodes.length || entry.nodes.length > 40
      || entry.nodes.some(node => !packageLocation(node)) || new Set(entry.nodes).size !== entry.nodes.length
      || !Array.isArray(entry.via) || !entry.via.length || entry.via.length > 20) fail();
    for (const item of entry.via) {
      if (typeof item === 'string') {
        if (!packageName(item) || item === name || !data.vulnerabilities[item]?.via?.some?.(record)) fail();
        continue;
      }
      if (!exactKeys(item, ['source', 'name', 'range', 'criterion'], ['synthetic', 'severity'])
        || item.name !== name || typeof item.source !== 'string' || !advisoryId.test(item.source) || seen.has(item.source)
        || !validRange(item.range) || !criterion(item.criterion) || ('synthetic' in item && item.synthetic !== true)
        || ('severity' in item && !['info', 'low', 'moderate', 'high', 'critical'].includes(item.severity))) fail();
      seen.add(item.source);
    }
  }
  return { code: 0, data, synthetic: true, routing };
}

export async function readSynthetic(root, file) {
  if (typeof file !== 'string' || !file || isAbsolute(file)) throw new Error('Use a project-relative synthetic advisory file.');
  let path;
  let data;
  try {
    const input = await boundedFile(root, file, 128 * 1024);
    path = relative(root, input.path).replaceAll('\\', '/');
    if (!path.endsWith('.json') || path.split('/').includes('node_modules')) throw new Error('Unsupported source path');
    data = JSON.parse(input.text.replace(/^\uFEFF/u, ''));
  } catch {
    throw new Error('Could not read synthetic advisory JSON inside the project.');
  }
  return { ...validateSynthetic(data), path };
}
