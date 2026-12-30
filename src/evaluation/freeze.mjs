import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { at, readJson } from '../files.mjs';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const oracleSnapshot = 'experiments/logs/oracle-evaluation.json';
const artifactList = 'experiments/configs/frozen-sha256.txt';
const frozenPaths = ['benchmark', 'src', 'prompts', 'scripts', 'tests', 'docs/experimental-protocol.md',
  'docs/dataset-card.md', 'experiments/configs/evaluation.json', oracleSnapshot, 'package.json', 'GhostDependency_IEEE_Proposal.pdf'];

export function hashListing(files, freezeHash) {
  return [...Object.entries(files).map(([name, hash]) => `${hash}  ${name}`),
    `${freezeHash}  experiments/configs/freeze.json`, ''].join('\n');
}

export function evidenceFingerprints(canonical, representations) {
  return {
    canonical: digest(JSON.stringify(canonical)),
    text: digest(representations.text),
    graph: digest(representations.graph),
    textBytes: Buffer.byteLength(representations.text),
    graphBytes: Buffer.byteLength(representations.graph),
  };
}

async function paths(relativePath) {
  let entries;
  try {
    entries = await readdir(at(relativePath), { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOTDIR') return [relativePath];
    throw error;
  }
  const files = await Promise.all(entries.map((entry) => paths(`${relativePath}/${entry.name}`)));
  return files.flat();
}

export async function fingerprints() {
  const files = (await Promise.all(frozenPaths.map(paths))).flat().sort();
  const digests = await Promise.all(files.map(async (file) => [file, digest(await readFile(at(file)))]));
  return Object.fromEntries(digests);
}

export async function checkFreeze(id, plannedSlots, maxAttempts) {
  const raw = await readFile(at('experiments/configs/freeze.json'), 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('Evaluation is gated on researcher approval and a recorded protocol freeze', { cause: error });
  });
  const record = JSON.parse(raw);
  assert.ok(record.approvedBy && record.freezeApproved && record.batchApproved, 'Freeze and batch approvals are required');
  assert.equal(id, record.experimentId, 'Use the evaluation identifier authorized in the freeze record');
  assert.equal(plannedSlots, record.maxModelSlots, 'Evaluation slot count differs from the approved batch');
  assert.equal(maxAttempts, record.maxAttempts, 'Retry bound differs from the approved batch');
  assert.deepEqual(await fingerprints(), record.files, 'Frozen inputs changed');
  const hash = digest(raw);
  assert.equal(await readFile(at(artifactList), 'utf8'), hashListing(record.files, hash), 'Freeze hash listing changed');
  return { record, hash };
}
