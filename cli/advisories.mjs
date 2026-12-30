import semver from 'semver';
import { packageLocation, packageName, record } from './inventory.mjs';

export function matchAdvisories(result, inventory) {
  const data = result.data;
  if (!record(data) || data.error || data.auditReportVersion !== 2 || !record(data.vulnerabilities)
    || ![0, 1].includes(result.code)) {
    return { status: 'unavailable', reason: result.problem ?? 'unusable-audit-v2-report', candidates: [], unmatched: [] };
  }
  const candidates = new Map();
  const unmatched = [];
  const packages = new Map();
  for (const instance of inventory.packages) {
    if (!packages.has(instance.name)) packages.set(instance.name, []);
    packages.get(instance.name).push(instance);
  }
  for (const [key, item] of Object.entries(data.vulnerabilities)) {
    if (!packageName(key) || !record(item) || !Array.isArray(item.via) || !Array.isArray(item.nodes)) {
      unmatched.push({ reason: 'invalid-audit-entry' });
      continue;
    }
    const locations = new Set(item.nodes.map(packageLocation).filter(Boolean));
    for (const via of item.via) {
      if (typeof via === 'string') {
        if (!Object.hasOwn(data.vulnerabilities, via) || !record(data.vulnerabilities[via])) {
          unmatched.push({ package: key, reason: 'missing-linked-advisory' });
        }
        continue;
      }
      const name = via?.name ?? via?.dependency;
      const id = String(via?.source ?? '');
      const range = via?.range;
      if (!packageName(name) || name !== key || !/^[A-Za-z0-9_-]{1,80}$/u.test(id)
        || typeof range !== 'string' || range.length > 256 || !semver.validRange(range)) {
        unmatched.push({ package: key, reason: 'invalid-advisory-identity-or-range' });
        continue;
      }
      const severity = ['low', 'moderate', 'high', 'critical', 'info'].includes(via.severity) ? via.severity : null;
      const possible = (packages.get(name) ?? []).filter(instance => locations.size === 0 || locations.has(instance.location));
      const matched = possible.filter(instance => [instance.installedVersion, instance.lockedVersion]
        .some(version => version && semver.satisfies(version, range)));
      if (!matched.length) unmatched.push({ package: name, advisoryId: id, reason: 'no-matching-instance' });
      for (const instance of matched) {
        const scope = !locations.size || locations.size !== item.nodes.length
          ? 'audit-location-uncertain' : instance.state;
        const candidate = { id, name, severity, range, instance, scope,
          ...(result.synthetic ? { criterion: via.criterion } : {}) };
        candidates.set(`${id}|${name}|${instance.location}`, candidate);
      }
    }
    if (!item.via.length) unmatched.push({ package: key, reason: 'missing-advisory-record' });
  }
  return { status: unmatched.length ? 'partial' : 'available', candidates: [...candidates.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.instance.location.localeCompare(b.instance.location, 'en')),
    unmatched };
}
