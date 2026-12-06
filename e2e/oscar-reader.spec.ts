import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const fixtures = '__tests__/fixtures/sd-card/DATALOG/20260111';

function readNightSummaries(page: Page) {
  return page.evaluate(() => new Promise<unknown[]>((resolve, reject) => {
    const db = indexedDB.open('airwaylab');
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const request = db.result.transaction('dashboard-summary').objectStore('dashboard-summary').get('current');
      request.onerror = () => { db.result.close(); reject(request.error); };
      request.onsuccess = () => { db.result.close(); resolve(JSON.parse(request.result.json).nights); };
    };
  }));
}

test('pairs and refreshes without a native folder picker', async ({ page, browser }) => {
  const backup = await mkdtemp(join(tmpdir(), 'oscar-browser-'));
  const year = join(backup, 'DATALOG/2026');
  await mkdir(year, { recursive: true });
  const reader = spawn(process.execPath, ['scripts/oscar-reader.mjs', backup, '0'], {
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: '', NEXT_PUBLIC_SUPABASE_ANON_KEY: '', NEXT_PUBLIC_POSTHOG_KEY: '', NEXT_PUBLIC_SENTRY_DSN: '' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: reader.stdout });
  try {
    const pairing = await new Promise<string>((resolve, reject) => {
      lines.on('line', line => { if (line.startsWith('http://127.0.0.1:')) resolve(line); });
      reader.once('error', reject);
      reader.once('exit', () => reject(new Error('Local reader exited before pairing.')));
    });
    const origin = new URL(pairing).origin;
    const copy = (file: string, directory = fixtures) => copyFile(join(directory, file), join(year, file));
    const downloads: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin && /^\/_oscar-reader\/[a-f0-9]{64}$/.test(url.pathname)) downloads.push(url.pathname);
    });
    await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined }));
    await copy('20260111_220919_BRP.edf');
    await page.goto(pairing);
    const panel = page.getByRole('region', { name: 'OSCAR backup' });
    await panel.getByRole('button', { name: 'Connect OSCAR Reader' }).click();
    await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 45000 });
    await expect(page).toHaveURL(`${origin}/analyze`);
    await panel.getByRole('checkbox').click();
    await expect(panel.getByRole('checkbox')).toBeChecked();
    downloads.length = 0;
    await copy('20260310_000159_BRP.edf', '__tests__/fixtures/sd-card/DATALOG/20260309');
    await page.reload();
    await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 45000 });
    expect(downloads).toHaveLength(1);
    const [unrelatedNight] = downloads;

    downloads.length = 0;
    await copy('20260112_023425_BRP.edf');
    await panel.getByRole('button', { name: 'Refresh OSCAR Backup' }).click();
    await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 45000 });
    expect(downloads).toHaveLength(2);
    expect(downloads).not.toContain(unrelatedNight);

    downloads.length = 0;
    await panel.getByRole('button', { name: 'Refresh OSCAR Backup' }).click();
    await expect(panel.getByRole('status')).toHaveText('Your OSCAR backup is up to date.');
    expect(downloads).toHaveLength(0);

    const incrementalNights = await readNightSummaries(page);
    expect(incrementalNights).toHaveLength(2);
    const full = await browser.newPage();
    try {
      await full.goto(pairing);
      const fullPanel = full.getByRole('region', { name: 'OSCAR backup' });
      await fullPanel.getByRole('button', { name: 'Connect OSCAR Reader' }).click();
      await expect(fullPanel.getByRole('status')).toHaveText('OSCAR backup refreshed.');
      expect(await readNightSummaries(full)).toEqual(incrementalNights);
    } finally {
      await full.close();
    }

    await panel.getByRole('button', { name: 'Disconnect' }).click();
    await expect(panel.getByRole('status')).toHaveText(/disconnected/);
    await page.reload();
    await expect(panel).toHaveCount(0);
  } finally {
    lines.close();
    reader.kill();
    await rm(backup, { recursive: true, force: true });
  }
});
