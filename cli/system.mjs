import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, open, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const npmLimit = 8 * 1024 * 1024;

export function inside(root, path) {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export async function boundedFile(root, file, limit) {
  const path = await realpath(resolve(root, file));
  if (!inside(root, path)) throw new Error('File resolves outside project');
  if (!(await stat(path)).isFile()) throw new Error('File is outside the supported type');
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error('File exceeds scope or size limit');
    const buffer = Buffer.alloc(info.size + 1);
    let read = 0;
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    if (read !== info.size) throw new Error('File changed during read');
    return { path, text: buffer.toString('utf8', 0, read) };
  } finally {
    await handle.close();
  }
}

export async function readJson(root, file, limit = npmLimit) {
  const { text } = await boundedFile(root, file, limit);
  return JSON.parse(text.replace(/^\uFEFF/u, ''));
}

export async function temporary(prefix) {
  return mkdtemp(join(await realpath(tmpdir()), prefix));
}

export async function withTemporary(prefix, work) {
  const path = await temporary(prefix);
  try {
    return await work(path);
  } finally {
    await rm(path, { recursive: true, force: true, maxRetries: 2 });
  }
}

async function npmRunner(target, env) {
  const nodeDir = dirname(process.execPath);
  const pathValue = Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '';
  const directories = pathValue.split(delimiter).filter(isAbsolute);
  const candidates = env.GHOSTDEPENDENCY_NPM_CLI ? [env.GHOSTDEPENDENCY_NPM_CLI] : [
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ...directories.flatMap(directory => [
      join(directory, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      join(directory, 'npm'),
    ]),
  ];
  for (const candidate of candidates) {
    if (!isAbsolute(candidate)) continue;
    try {
      const path = await realpath(candidate);
      if (basename(path) === 'npm-cli.js' && !inside(target, path)) {
        await access(path, constants.R_OK);
        return path;
      }
    } catch {
      // Try the next installed npm location.
    }
  }
  return null;
}

function commandEnvironment(scratch) {
  const allowed = new Set(['systemroot', 'windir', 'comspec', 'systemdrive']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())));
  return { ...env, PATH: dirname(process.execPath), HOME: scratch, USERPROFILE: scratch, TMPDIR: scratch,
    TEMP: scratch, TMP: scratch, NO_UPDATE_NOTIFIER: '1' };
}

export async function withNpm(target, env, work) {
  const script = await npmRunner(target, env);
  if (!script) return work(async () => ({ code: null, data: null, problem: 'npm-unavailable' }), null);
  if (inside(target, await realpath(tmpdir()))) {
    return work(async () => ({ code: null, data: null, problem: 'temporary-directory-inside-target' }), null);
  }
  return withTemporary('ghostdependency-npm-', async scratch => {
    const userConfig = join(scratch, 'user.npmrc');
    const globalConfig = join(scratch, 'global.npmrc');
    await Promise.all([writeFile(userConfig, ''), writeFile(globalConfig, '')]);
    const run = async (command, cwd) => {
      const args = [
        '--json', '--ignore-scripts', '--no-progress', '--no-update-notifier', '--logs-max=0',
        '--registry=https://registry.npmjs.org/', '--strict-ssl=true', '--fetch-retries=0',
        '--fetch-timeout=20000', '--cache', join(scratch, 'cache'),
        '--userconfig', userConfig, '--globalconfig', globalConfig, '--prefix', cwd, '--global=false',
        '--include=prod', '--include=dev', '--include=optional', '--include=peer',
      ];
      if (command === 'list') args.push('ls', '--all', '--long', '--offline', '--audit=false');
      else args.push('audit', '--package-lock-only');
      let result;
      let code = 0;
      try {
        result = await exec(process.execPath, [script, ...args], {
          cwd, env: commandEnvironment(scratch), timeout: 30000, maxBuffer: npmLimit, windowsHide: true,
        });
      } catch (error) {
        if (typeof error.code !== 'number') {
          const problems = { EPERM: 'npm-spawn-denied', EACCES: 'npm-spawn-denied',
            ENOENT: 'npm-executable-missing', ERR_CHILD_PROCESS_STDIO_MAXBUFFER: 'npm-output-limit' };
          return { code: null, data: null, problem: error.killed ? 'npm-timeout' : problems[error.code] ?? 'npm-command-failed' };
        }
        result = error;
        code = error.code;
      }
      try {
        const data = JSON.parse(result.stdout);
        return { code, data, problem: null };
      } catch {
        return { code, data: null, problem: 'invalid-npm-json' };
      }
    };
    return work(run, scratch);
  });
}

export async function saveReport(report, target, destination) {
  let path;
  if (destination) {
    const requested = resolve(destination);
    const parent = await realpath(dirname(requested));
    path = join(parent, basename(requested));
    if (inside(target, path)) throw new Error('Choose a report destination outside the scanned project.');
  } else {
    if (inside(target, await realpath(tmpdir()))) throw new Error('Choose a report destination outside the scanned project.');
    const directory = await temporary('ghostdependency-report-');
    path = join(directory, 'report.json');
  }
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return path;
}
