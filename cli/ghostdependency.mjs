#!/usr/bin/env node
import { realpath } from 'node:fs/promises';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { prepareDemo } from './demo/demo.mjs';
import { sanitizer, scan } from './scan.mjs';
import { saveReport, withTemporary } from './system.mjs';

const usage = 'Usage: ghostdependency scan [--allow-registry] [--allow-model] [--max-assessments N] [--report PATH]\n'
  + '       ghostdependency scan --synthetic-advisories FILE [--mock-model | --allow-model] [--report PATH]\n'
  + '       ghostdependency scan --demo [--max-assessments N] [--report PATH]';
const labels = {
  'potentially triggerable': 'Potentially Triggerable',
  'blocked under the stated conditions': 'Blocked',
  unresolved: 'Unresolved',
};

function parseCommand() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      demo: { type: 'boolean' },
      'synthetic-advisories': { type: 'string' },
      'mock-model': { type: 'boolean' },
      'allow-registry': { type: 'boolean' },
      'allow-model': { type: 'boolean' },
      'max-assessments': { type: 'string', default: '10' },
      report: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return { help: true };
  if (positionals.length !== 1 || positionals[0] !== 'scan') throw new Error('Expected the scan command.');
  if (values.demo && (values['allow-registry'] || values['allow-model'])) {
    throw new Error('Demo mode is offline. Omit the network flags.');
  }
  const syntheticAdvisories = values['synthetic-advisories'];
  if ((values.demo && syntheticAdvisories !== undefined)
    || (syntheticAdvisories !== undefined && values['allow-registry'])) {
    throw new Error('Synthetic fixture scans use local advisory coverage. Choose one advisory source.');
  }
  if (values['mock-model'] && (syntheticAdvisories === undefined || values['allow-model'])) {
    throw new Error('Use --mock-model only with local synthetic advisories and without --allow-model.');
  }
  if (!/^(?:[1-9]|1[0-9]|2[0-5])$/u.test(values['max-assessments'])) {
    throw new Error('Use a model request limit from 1 to 25.');
  }
  return { demo: Boolean(values.demo), syntheticAdvisories, mockModel: Boolean(values['mock-model']),
    allowRegistry: Boolean(values['allow-registry']),
    allowModel: Boolean(values['allow-model']), maxAssessments: Number(values['max-assessments']), report: values.report };
}

function summary(report, path) {
  const items = report.inventory.packages;
  const { status, reason } = report.advisoryCoverage;
  const demo = report.mode === 'offline-synthetic-demo';
  const local = report.mode === 'local-synthetic-scan';
  const model = { 'static-rules': 'static evidence rules', mock: 'mocked model responses', 'configured-provider': 'ZephRouter' };
  const lines = [
    demo ? 'GhostDependency | OFFLINE DEMO' : local ? `GhostDependency | ${report.project} synthetic scan` : 'GhostDependency | Dependency evidence scan',
    demo ? 'Synthetic advisories and mocked model responses. Network off.'
      : local ? `Synthetic advisories | ${model[report.model.mode]} | ${report.model.requests} ${report.model.mode === 'mock' ? 'mock' : 'live'} requests`
        : `Advisory coverage: ${status}${reason ? ` (${reason})` : ''} | Model: ${report.model.mode}`,
    `Inventory: ${items.length} instances (${items.filter(item => item.direct).length} direct, ${items.filter(item => item.transitive).length} transitive)`
      + ` | ${report.candidates.length} advisory candidates`,
  ];
  if (report.inventory.status !== 'installed-and-lockfile') lines.push(`Inventory status: ${report.inventory.status}`);
  if (!report.candidates.length) lines.push(status === 'available'
    ? 'The advisory check returned no candidates.' : 'Candidate coverage is incomplete.');
  for (const { advisory, assessment, instance, evidence } of report.candidates.slice(0, 10)) {
    lines.push('', `${labels[assessment.label]} | ${advisory.name} (${advisory.id})`, `  ${assessment.reason}`);
    if (local) {
      const chain = evidence.packageChains.find(item => item.verified);
      lines.push(`  ${chain ? ['app', ...chain.packages.map(pkg => `${pkg.package}@${pkg.version}`)].join(' --> ') : instance} | ${assessment.execution}`);
    } else if (!demo) lines.push(`  ${instance} | ${assessment.execution}`);
  }
  if (report.candidates.length > 10) lines.push('', 'More candidates are listed in the report.');
  const counts = Object.keys(labels).map(label =>
    `${report.candidates.filter(candidate => candidate.assessment.label === label).length} ${labels[label]}`);
  lines.push('', counts.join(' | '), `JSON report: ${sanitizer(process.env)(stripVTControlCharacters(path))}`);
  return lines.join('\n');
}

async function main(options, root) {
  const report = await scan(root, options);
  const path = await saveReport(report, root, options.report);
  console.log(summary(report, path));
}

let options;
try {
  options = parseCommand();
} catch (error) {
  console.error(error.code ? usage : `${error.message}\n${usage}`);
  process.exitCode = 1;
}
if (options?.help) console.log(usage);
else if (options) {
  try {
    if (options.demo) {
      await withTemporary('ghostdependency-demo-', async scratch => main(options, await prepareDemo(scratch)));
    } else await main(options, await realpath(process.cwd()));
  } catch (error) {
    const message = error.code === 'EEXIST' ? 'The report destination already exists. Choose another path.'
      : error.code ? 'Could not read the project or write the report at the requested path.'
        : error.message;
    console.error(`GhostDependency: ${message}`);
    process.exitCode = 1;
  }
}
