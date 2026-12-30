import { BLOCKED, TRIGGERABLE, UNRESOLVED } from '../src/evaluation/labels.mjs';
import { parse } from '../src/representations/render.mjs';
import { argumentFact, bindingModified, forwardingTracer, instanceResolver, supportedCall, applicationScopes } from './synthetic-source.mjs';

export async function syntheticCollector(root, source, inventory, lockfile, routing) {
  const select = instanceResolver(root, inventory);
  const scopes = await applicationScopes(source, select, routing);
  const trace = forwardingTracer(root, select, lockfile);
  return async candidate => {
    const { name, range, scope, criterion, instance } = candidate;
    const nodes = [
      { id: 'N1', kind: 'synthetic advisory', value: { name, range, criterion }, source: 'Local synthetic advisory' },
      { id: 'N2', kind: 'package instance', value: { version: instance.installedVersion, lockfileVersion: instance.lockedVersion, scope },
        source: instance.verification === 'synthetic-fixture-manifest' ? 'Synthetic fixture manifest and lockfile' : 'npm ls and lockfile' },
    ];
    const edges = [];
    const locations = [];
    const packageChains = [];
    const gaps = new Set();
    if (source.problems.length) gaps.add('Source observations were incomplete or bounded.');
    if (scope !== 'matched') gaps.add('Installed version and advisory location were not both verified.');
    let eligible = false;
    let observations = 0;
    for (const file of source.files) for (const call of file.calls) {
      if (call.imported.specifier !== name || call.member !== criterion.operation) continue;
      const picked = call.imported.mode === 'cjs' && scope === 'matched' ? await select(file.path, name) : null;
      if (picked && picked.instance.location !== instance.location) continue;
      if (observations++ >= 8) {
        gaps.add('Source observations were incomplete or bounded.');
        continue;
      }
      const id = `N${nodes.length + 1}`;
      const handler = [...call.parents].reverse().find(parent => scopes.has(parent));
      const routes = scopes.get(handler) ?? [];
      const supported = routes.length > 0 && supportedCall(call, handler);
      const mutated = bindingModified(file, call.name);
      const args = call.node.arguments.slice(0, 8).map(arg => argumentFact(arg));
      const selected = Boolean(picked);
      if (selected) eligible = true;
      const forwarding = selected && criterion.terminal ? await trace(picked, call.member, args, criterion.terminal)
        : { hops: [], complete: selected && !criterion.terminal };
      const guards = call.guards;
      const hop = forwarding.hops.at(-1);
      const effective = (criterion.terminal && hop ? hop.args : args)[criterion.argumentIndex] ?? { kind: 'unknown' };
      const configuration = effective.kind === 'unknown environment' || guards.some(guard => guard.environment)
        ? 'environment value not read' : null;
      if (configuration) gaps.add('The effective runtime configuration is unknown.');
      if (!selected) gaps.add('The CommonJS importer did not select this verified package instance.');
      if (!supported || mutated) gaps.add('A supported registered or exported application scope could not be established.');
      if (criterion.terminal && !forwarding.complete) gaps.add('The declared forwarding chain or terminal operation could not be verified.');
      const literalFalseGuard = guards.some(guard => guard.value !== null && guard.value !== (guard.branch === 'then'));
      nodes.push({ id, kind: 'static source observation', value: {
        call: call.member, selected, supported: supported && !mutated,
        contexts: routes.map(({ kind, method, precedingMiddleware }) => ({ kind, method, precedingMiddleware })),
        arguments: args, effectiveArgument: effective, guards, literalFalseGuard,
        guardValue: call.guardValue, configuration, forwardingComplete: forwarding.complete,
        forwarding: forwarding.hops.map(({ package: pkg, version, operation, args: passed, line }) =>
          ({ package: pkg, version, operation, arguments: passed, line })),
      }, source: `Application source, line ${call.line}` });
      if (selected) edges.push({ id: `E${edges.length + 1}`, from: id, to: 'N2',
        kind: 'CommonJS importer selects verified installed instance', value: null, source: 'Installed manifests and lockfile' });
      locations.push({ evidenceId: id, file: file.file, line: call.line, importLine: call.imported.line,
        guardLine: call.guardLine, scopes: routes });
      if (selected) packageChains.push({ evidenceId: id, verified: forwarding.complete,
        application: { file: file.file, line: call.line, operation: call.member },
        packages: forwarding.hops.length ? forwarding.hops : [{ package: name, instance: instance.location,
          version: instance.installedVersion, operation: call.member, args }] });
    }
    if (!observations) gaps.add('No supported call to the advisory operation was found in inspected application source.');
    if (source.problems.length || observations > 8) nodes.push({ id: `N${nodes.length + 1}`, kind: 'collection limit',
      value: { complete: false }, source: 'Bounded static collection' });
    const record = { schema: 2, nodes, edges };
    const proof = syntheticVerdict(record);
    if (proof.label === UNRESOLVED && !gaps.size) gaps.add(proof.reason);
    return { record, eligible, proof, gaps: [...gaps], locations, packageChains };
  };
}

function pathState(value, criterion) {
  if (!value.selected || !value.supported || !value.forwardingComplete || value.call !== criterion.operation) return 'unknown';
  if (value.guards.some(guard => guard.value !== null && guard.value !== (guard.branch === 'then'))) return 'guard';
  if (value.guards.some(guard => guard.value === null)) return 'unknown';
  if (value.effectiveArgument.kind !== 'boolean') return 'unknown';
  return value.effectiveArgument.value === criterion.equals ? 'supported' : 'argument';
}

export function syntheticVerdict(record) {
  const criterion = record.nodes[0].value.criterion;
  const paths = record.nodes.filter(node => node.kind === 'static source observation');
  const states = paths.map(node => pathState(node.value, criterion));
  const ids = ['N1', 'N2', ...paths.map(node => node.id)];
  const result = (label, reason) => ({ label, reason, ids });
  if (!paths.length || record.nodes.some(node => node.kind === 'collection limit') || states.includes('unknown')) {
    return result(UNRESOLVED, 'The available call evidence leaves a decisive operation, guard or argument uncertain.');
  }
  if (states.every(state => state === 'supported')) {
    return result(TRIGGERABLE, 'A verified call chain passes the required boolean under the stated handler conditions.');
  }
  if (states.every(state => ['guard', 'argument'].includes(state))) {
    return result(BLOCKED, states.every(state => state === 'guard')
      ? 'An immutable guard excludes the inert operation on each observed supported path.'
      : 'A verified guard or boolean argument excludes the inert operation on each observed supported path.');
  }
  return result(UNRESOLVED, 'Observed paths support conflicting operation conditions.');
}

export function syntheticResponse(verdict) {
  return { issued: true, status: 200, raw: JSON.stringify({ choices: [{ finish_reason: 'stop', message: {
    content: JSON.stringify({ assessment: verdict.label, evidence_ids: verdict.ids, rationale: verdict.reason,
      uncertainty: 'Limited to the verified synthetic operation and stated static scope.' }),
  } }] }) };
}

export function mockSynthetic(messages) {
  return syntheticResponse(syntheticVerdict(parse(messages[1].content, 'text')));
}
