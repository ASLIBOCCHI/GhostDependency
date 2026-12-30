import assert from 'node:assert/strict';
import { mkdir, open, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson } from '../files.mjs';

export async function optionalJson(path) {
  try {
    return await readJson(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export async function withRunLock(directory, work) {
  await mkdir(directory, { recursive: true });
  const lock = join(directory, 'run.lock');
  let handle;
  try {
    handle = await open(lock, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const owner = await optionalJson(lock);
    throw new Error(`Run is locked by ${JSON.stringify(owner)}. Verify that the process ended before removing only this run.lock.`);
  }
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, host: hostname() }));
    return await work();
  } finally {
    await handle.close();
    await unlink(lock);
  }
}

export async function useManifest(directory, manifest) {
  const path = join(directory, 'manifest.json');
  const previous = await optionalJson(path);
  if (previous) {
    assert.deepEqual(previous.design, manifest.design, 'Run inputs changed. Use a new experiment identifier.');
    return previous;
  }
  await writeJson(path, manifest);
  return manifest;
}
