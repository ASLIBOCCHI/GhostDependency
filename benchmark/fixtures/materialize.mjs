import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { at, readJson, writeJson } from '../../src/files.mjs';
import development from '../development/cases.mjs';
import evaluation from '../evaluation/cases.mjs';

export const advisory = await readJson(at('benchmark/fixtures/advisory.json'));
export const contract = await readJson(at('benchmark/fixtures/contract.json'));
export const palette = advisory.package;
const relay = 'gd-synthetic-relay';
const bridge = 'gd-synthetic-bridge';
const modulePath = (name, parent = '') => `${parent ? parent + '/' : ''}node_modules/${name}`;

const statement = {
  gate: 'if (!config.enabled) return finish("disabled");',
  reject: 'if (value === config.deny) return finish("guard");',
  fold: 'value = value.toLowerCase();',
  fixed: 'value = config.fixed;',
  remap: 'value = config.aliases[value] ?? value;',
  preview: 'return downstream.preview(value);',
  publish: 'const outcome = downstream.preview(value);\n  if (!config.publish) return finish("suppressed");\n  return outcome;',
  choose: 'if (config.preferOuter) return outer.preview(value);\n  return downstream.preview(value);',
  alternate: 'return downstream.alternate(value);',
};
const routes = {
  plain: ['preview'], gate: ['gate', 'preview'], reject: ['reject', 'preview'], fixed: ['fixed', 'preview'],
  foldReject: ['fold', 'reject', 'preview'], rejectFold: ['reject', 'fold', 'preview'], publish: ['publish'],
  choose: ['choose'], remap: ['remap', 'preview'], remapReject: ['remap', 'reject', 'preview'],
  rejectRemap: ['reject', 'remap', 'preview'], alternate: ['alternate'],
};

export function cases(split) {
  const families = { development, evaluation }[split];
  if (!families) throw new Error(`Unknown benchmark split ${split}`);
  return families.flatMap(({ variants, ...family }) => variants.map((variant) => ({
    ...family, ...variant, split, application: `gd-app-${variant.id}`,
    config: variant.config ?? {},
    limitations: [
      'Finite synthetic public interface and authored local installation.',
      ...(variant.hidden ? ['Some source is withheld from assessment.'] : []),
      ...(variant.completions ? ['The deployment contract omits an essential configuration value.'] : []),
    ],
  })));
}

function installation(spec) {
  const [outer = '1.0.0', inner = '1.0.0'] = spec.versions ?? [];
  const outerPath = modulePath(palette);
  const relayPath = modulePath(relay);
  const bridgePath = modulePath(bridge);
  const entries = [];
  const pkg = (path, name, version, dependencies = {}) => entries.push({ path, name, version, dependencies });
  if (spec.layout === 'direct') {
    pkg(outerPath, palette, outer);
    return { entry: palette, entries, dependencies: { [palette]: outer } };
  }
  const isNested = ['nested', 'dual'].includes(spec.layout);
  pkg(outerPath, palette, outer);
  if (isNested) pkg(modulePath(palette, relayPath), palette, inner);
  if (spec.layout === 'deep') pkg(bridgePath, bridge, '1.0.0', { [palette]: outer });
  const target = spec.layout === 'deep' ? { [bridge]: '1.0.0' } : { [palette]: isNested ? inner : outer };
  pkg(relayPath, relay, '1.0.0', target);
  const dependencies = { [relay]: '1.0.0' };
  if (isNested) dependencies[palette] = outer;
  return { entry: relay, entries, dependencies };
}

const finish = 'const finish = (status, observed = false) => ({ status, observed });';

function packageSource(entry) {
  const dependency = Object.keys(entry.dependencies)[0];
  if (dependency) {
    return `const dep = require(${JSON.stringify(dependency)});\nmodule.exports = dep;\n`;
  }
  const preview = entry.version.startsWith('1.')
    ? 'return value === "blue" ? finish("marked", true) : finish("different-input");'
    : 'return finish("version-without-marker");';
  return `${finish}\nexports.preview = (value) => { ${preview} };\nexports.alternate = () => finish("alternate-operation");\n`;
}

export async function materialize(spec, config = spec.config) {
  await mkdir(at('.work'), { recursive: true });
  const base = await mkdtemp(at('.work', `${spec.id}-`));
  const { entry, entries, dependencies } = installation(spec);
  const app = { name: spec.application, version: '1.0.0', private: true, main: 'app.cjs', dependencies };
  await writeJson(join(base, 'package.json'), app);
  await writeJson(join(base, 'config.json'), config);
  const lockPackages = { '': { name: app.name, version: app.version, dependencies } };
  for (const { path, ...entry } of entries) {
    const file = join(base, path, 'index.cjs');
    const installed = { ...entry, main: 'index.cjs' };
    await writeJson(join(dirname(file), 'package.json'), installed);
    await writeFile(file, packageSource(entry), 'utf8');
    lockPackages[path] = entry;
  }
  await writeJson(join(base, 'package-lock.json'), { name: app.name, version: app.version, lockfileVersion: 3, packages: lockPackages });
  const imports = [`const downstream = require(${JSON.stringify(entry)});`];
  if (spec.layout === 'dual') imports.push(`const outer = require(${JSON.stringify(palette)});`);
  const steps = routes[spec.route].map((step) => statement[step]);
  const source = [
    ...imports, 'const config = require("./config.json");', finish,
    'exports.handle = function (value) {', ...steps.map((step) => `  ${step}`), '};', '',
  ];
  await writeFile(join(base, 'app.cjs'), source.join('\n'), 'utf8');
  return base;
}
