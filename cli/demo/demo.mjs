import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from '../system.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));

export async function prepareDemo(temporaryRoot) {
  const root = join(temporaryRoot, 'project');
  await cp(join(directory, 'project'), root, { recursive: true, errorOnExist: true });
  const lock = await readJson(root, 'package-lock.json');
  for (const [location, item] of Object.entries(lock.packages)) {
    if (!location) continue;
    const folder = join(root, location);
    await mkdir(folder, { recursive: true });
    const name = location.split('/').at(-1);
    const contents = { name, version: item.version, main: 'index.cjs', dependencies: item.dependencies };
    await writeFile(join(folder, 'package.json'), JSON.stringify(contents));
    if (item.dependencies) {
      await writeFile(join(folder, 'index.cjs'), "module.exports = require('gd-demo-unknown');\n");
    } else {
      await copyFile(join(directory, 'marker.cjs'), join(folder, 'index.cjs'));
    }
  }
  return root;
}

export async function demoAudit() {
  return { code: 1, data: await readJson(directory, 'advisories.json') };
}

export async function confirmDemoInventory(root, inventory, local = false) {
  if (inventory.status !== 'lockfile-only') return;
  for (const item of inventory.packages) {
    try {
      const manifest = await readJson(root, join(item.location, 'package.json'), 8192);
      if (manifest.name === item.name && manifest.version === item.lockedVersion) {
        item.installedVersion = manifest.version;
        item.state = 'matched';
        item.verification = 'synthetic-fixture-manifest';
      }
    } catch {
      // A missing demo package remains unconfirmed.
    }
  }
  inventory.status = local ? 'synthetic-lockfile-and-manifests' : 'demo-fixture-verified';
  inventory.problems.push('Synthetic inventory used local fixture manifests where npm ls was unavailable.');
}
