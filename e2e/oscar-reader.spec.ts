import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const fixtures = '__tests__/fixtures/sd-card/DATALOG/20260111';

test('pairs and refreshes without a native folder picker', async ({ page }) => {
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
    const copy = (file: string) => copyFile(join(fixtures, file), join(year, file));
    await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined }));
    await copy('20260111_220919_BRP.edf');
    await page.goto(pairing);
    const panel = page.getByRole('region', { name: 'OSCAR backup' });
    await panel.getByRole('button', { name: 'Connect OSCAR Reader' }).click();
    await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 45000 });
    await expect(page).toHaveURL(`${origin}/analyze`);
    await panel.getByRole('checkbox').click();
    await expect(panel.getByRole('checkbox')).toBeChecked();
    await copy('20260112_023425_BRP.edf');
    await page.reload();
    await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 45000 });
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
