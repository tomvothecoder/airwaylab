// @vitest-environment node
import { once } from 'node:events';
import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createOscarServer } from '@/scripts/oscar-reader.mjs';

it('exposes only listed backup files to the paired loopback client', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'oscar-reader-'));
  const path = 'DATALOG/2026/example_BRP.edf';
  await mkdir(join(directory, 'DATALOG/2026'), { recursive: true });
  const edf = `${' '.repeat(168)}31.12.2522.01.00more data`;
  await writeFile(join(directory, path), edf);
  await writeFile(join(directory, 'private.txt'), 'private');
  await symlink(join(directory, 'private.txt'), join(directory, 'DATALOG/2026/link.edf'));
  const { server, token } = await createOscarServer(directory, () => {});
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/_oscar-reader/`;
    const headers = { Authorization: `Bearer ${token}` };
    expect((await fetch(`${url}files`)).status).toBe(403);
    expect((await fetch(`${url}files`, { headers: { ...headers, Origin: 'https://example.com' } })).status).toBe(403);
    const [wrongHost] = await once(get(`${url}files`, { headers: { ...headers, Host: 'localhost' } }), 'response') as [IncomingMessage];
    wrongHost.resume();
    expect(wrongHost.statusCode).toBe(403);
    expect((await fetch(`${url}files`, { headers, method: 'POST' })).status).toBe(405);
    expect((await fetch(`${url}%2e%2e%2fprivate.txt`, { headers })).status).toBe(404);
    const list = await fetch(`${url}files`, { headers });
    expect(list.headers.get('cache-control')).toBe('no-store');
    const files = await list.json();
    expect(files).toEqual([{ path, id: expect.any(String), size: edf.length, lastModified: expect.any(Number) }]);
    const fileUrl = `${url}${files[0].id}`;
    expect(await (await fetch(fileUrl, { headers })).text()).toBe(edf);
    const timestampUrl = `${url}timestamp/${files[0].id}`;
    expect((await fetch(timestampUrl)).status).toBe(403);
    expect(await (await fetch(timestampUrl, { headers })).text()).toBe('31.12.2522.01.00');
    await rm(join(directory, path));
    await symlink(join(directory, 'private.txt'), join(directory, path));
    expect((await fetch(fileUrl, { headers })).status).toBe(409);
  } finally {
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('requires same-origin browser metadata even when automatic mode is enabled', async () => {
  const { server } = await createOscarServer('__tests__/fixtures/sd-card', () => {}, true);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    const status = async (headers: Record<string, string>) => {
      const [response] = await once(get(`${origin}/_oscar-reader/files`, { headers }), 'response') as [IncomingMessage];
      response.resume();
      return response.statusCode;
    };
    const headers = { 'X-AirwayLab-Oscar': '1', 'Sec-Fetch-Site': 'same-origin' };
    expect(await status({ 'X-AirwayLab-Oscar': '1' })).toBe(403);
    expect(await status({ ...headers, 'Sec-Fetch-Site': 'cross-site' })).toBe(403);
    expect(await status({ ...headers, Origin: 'https://example.com' })).toBe(403);
    expect(await status(headers)).toBe(200);
    expect(await status({ ...headers, Host: `localhost:${port}`, Origin: `http://localhost:${port}` })).toBe(200);
    expect(await status({ ...headers, Host: `localhost:${port}`, Origin: origin })).toBe(403);
    expect(await status({ ...headers, Host: `example.com:${port}` })).toBe(403);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
