import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const args = process.argv.slice(2);
let backup = process.env.OSCAR_BACKUP_DIR;
if (backup === undefined) {
  try {
    backup = parseEnv(readFileSync('.env.local', 'utf8')).OSCAR_BACKUP_DIR;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
if (backup) {
  const options = {};
  while (args.length) {
    const option = args.shift();
    if (option === '--port' || option === '-p') options.port = args.shift();
    else if (option === '--hostname' || option === '-H') options.host = args.shift();
    else throw new Error(`Unsupported option with OSCAR_BACKUP_DIR: ${option}`);
  }
  if (options.host && !['127.0.0.1', 'localhost'].includes(options.host)) {
    throw new Error('OSCAR_BACKUP_DIR requires a loopback dev server.');
  }
  const { start } = await import('./oscar-reader.mjs');
  const path = backup.startsWith('~/') ? join(homedir(), backup.slice(2)) : backup;
  await start(['--dev', '--automatic', path, options.port ?? process.env.PORT ?? '3000']);
} else {
  const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
  const child = spawn(process.execPath, [next, 'dev', ...args], { stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143); });
}
