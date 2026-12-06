import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const host = '127.0.0.1';
const prefix = '/_oscar-reader/';
const maxFiles = 20000;
const maxBytes = 128 * 1024 * 1024;
const settings = /^(STR\.edf|Identification\.(tgt|json))$/i;

/**
 * @param {string} directory
 * @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => unknown} appHandler
 * @param {boolean} [automatic]
 */
export async function createOscarServer(directory, appHandler, automatic = false) {
  const root = await realpath(directory);
  if (!(await lstat(join(root, 'DATALOG'))).isDirectory()) throw new Error('Select the Backup folder containing DATALOG.');
  const token = randomBytes(32).toString('hex');
  const credential = Buffer.from(`Bearer ${token}`);
  let files = new Map();
  let activeReads = 0;
  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const port = req.socket.localPort;
    const authority = req.headers.host;
    const isLoopbackHost = authority === `${host}:${port}` || (automatic && authority === `localhost:${port}`);
    if (!isLoopbackHost || !url.startsWith('/') || url.startsWith('//')) {
      res.writeHead(403).end();
      return;
    }
    if (!url.startsWith(prefix)) {
      try {
        await appHandler(req, res);
      } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!automatic && req.method === 'GET' && url === `${prefix}pair`) {
      const nonce = randomBytes(16).toString('hex');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'`,
        'Referrer-Policy': 'no-referrer',
      }).end(`<!doctype html><title>Pair OSCAR reader</title><script nonce="${nonce}">
        const key = location.hash.slice(1);
        if (/^[a-f0-9]{64}$/.test(key)) sessionStorage.setItem('airwaylab_oscar_pairing', key);
        location.replace('/analyze');
      </script>`);
      return;
    }
    const supplied = Buffer.from(req.headers.authorization ?? '');
    const sameOriginBrowser = req.headers['sec-fetch-site'] === 'same-origin';
    const authorized = automatic
      ? sameOriginBrowser && req.headers['x-airwaylab-oscar'] === '1'
      : supplied.length === credential.length && timingSafeEqual(supplied, credential);
    if ((req.headers.origin && req.headers.origin !== `http://${authority}`) ||
        (req.headers['sec-fetch-site'] && !sameOriginBrowser) || !authorized) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    if (activeReads >= 6) {
      res.writeHead(429).end();
      return;
    }
    activeReads++;
    try {
      if (url === `${prefix}files`) {
        const listed = await listFiles(root);
        files = new Map(listed.map(file => [file.id, file]));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(listed));
        return;
      }
      const route = url.slice(prefix.length);
      const timestampOnly = route.startsWith('timestamp/');
      const id = timestampOnly ? route.slice('timestamp/'.length) : route;
      const file = files.get(id);
      if (!file) {
        res.writeHead(404).end();
        return;
      }
      const path = join(root, file.path);
      if (await realpath(path) !== path) {
        res.writeHead(409).end();
        return;
      }
      const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await fd.stat();
        const identity = fileId(file.path, stat);
        if (!stat.isFile() || stat.nlink !== 1 || identity !== id || await realpath(path) !== path) {
          res.writeHead(409).end();
          return;
        }
        if (timestampOnly) {
          const bytes = Buffer.alloc(16);
          const { bytesRead } = await fd.read(bytes, 0, bytes.length, 168);
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytesRead });
          res.end(bytes.subarray(0, bytesRead));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size });
        if (file.size === 0) res.end();
        else await pipeline(createReadStream(path, { fd: fd.fd, autoClose: false, end: file.size - 1 }), res);
      } finally {
        await fd.close();
      }
    } catch {
      if (!res.headersSent) res.writeHead(409);
      res.end();
    } finally {
      activeReads--;
    }
  });
  return { server, token };
}

async function listFiles(root) {
  const result = [];
  async function walk(relative, depth) {
    const directory = join(root, relative);
    if (await realpath(directory) !== directory) throw new Error('Backup directory changed.');
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory() && (depth === 0 ? entry.name === 'DATALOG' : depth < 3 && /^\d{4}(?:\d{4})?$/.test(entry.name))) {
        await walk(path, depth + 1);
      } else if (entry.isFile() && (depth === 0 ? settings.test(entry.name) : /\.edf$/i.test(entry.name))) {
        const absolute = join(root, path);
        const stat = await lstat(absolute);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || result.length >= maxFiles || await realpath(absolute) !== absolute) {
          throw new Error('Unsupported backup file.');
        }
        result.push({ id: fileId(path, stat), path, size: stat.size, lastModified: stat.mtimeMs });
      }
    }
  }
  await walk('', 0);
  return result;
}

function fileId(path, stat) {
  return createHash('sha256').update(JSON.stringify([path, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs])).digest('hex');
}

export async function start(args) {
  const dev = args.includes('--dev');
  const automatic = dev && args.includes('--automatic');
  const [directory, portArg] = args.filter(arg => arg !== '--dev' && arg !== '--automatic');
  const port = Number(portArg ?? '3125');
  if (!directory || !Number.isInteger(port) || (port !== 0 && port < 1024) || port > 65535) throw new Error('Usage: node scripts/oscar-reader.mjs [--dev] <Backup folder> [port]');
  if (dev) {
    // Scope the standalone settings to this process; do not change .env.local.
    for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_POSTHOG_KEY', 'NEXT_PUBLIC_SENTRY_DSN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) process.env[name] = '';
  }
  process.env.NEXT_PUBLIC_OSCAR_AUTO_READER = automatic ? '1' : '';
  const { default: next } = await import('next');
  const app = next({ dev, hostname: host, port });
  await app.prepare();
  if (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_POSTHOG_KEY || process.env.NEXT_PUBLIC_SENTRY_DSN) {
    await app.close();
    throw new Error('Use a standalone AirwayLab build without Supabase or telemetry.');
  }
  const { server, token } = await createOscarServer(resolve(directory), app.getRequestHandler(), automatic);
  server.on('error', () => { console.error('Could not start the local OSCAR reader. Check whether the port is in use.'); process.exitCode = 1; });
  server.listen(port, host, () => {
    const origin = `http://${host}:${server.address().port}`;
    if (automatic) console.info(`Automatic OSCAR refresh enabled for this local dev server. Open http://localhost:${server.address().port}/analyze`);
    else console.info(`Open this private pairing link in your browser:\n${origin}${prefix}pair#${token}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start(process.argv.slice(2)).catch(() => {
    console.error('Could not start the OSCAR reader. Check the Backup folder, port, and build. For development, set OSCAR_BACKUP_DIR and run npm run dev.');
    process.exitCode = 1;
  });
}
