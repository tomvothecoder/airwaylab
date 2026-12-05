import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const folder = '__tests__/fixtures/sd-card/DATALOG/20260111';

test('refreshes an OSCAR year folder, remembers opt-in, and reconnects without a background prompt', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.addInitScript(() => {
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => localStorage.getItem('permission') ?? 'granted',
      requestPermission: async () => {
        localStorage.setItem('permission', 'granted');
        return 'granted';
      },
    });
    Object.assign(window, { showDirectoryPicker: () => navigator.storage.getDirectory() });
  });
  await page.goto('/analyze');
  const panel = page.getByRole('region', { name: 'OSCAR backup' });
  const addSession = async (name: string) => {
    const data = readFileSync(`${folder}/${name}`).toString('base64');
    await page.evaluate(async ({ name, data }) => {
      const root = await navigator.storage.getDirectory();
      const datalog = await root.getDirectoryHandle('DATALOG', { create: true });
      const year = await datalog.getDirectoryHandle('2026', { create: true });
      const file = await year.getFileHandle(name, { create: true });
      const writer = await file.createWritable();
      await writer.write(Uint8Array.from(atob(data), char => char.charCodeAt(0)));
      await writer.close();
    }, { name, data });
  };
  await addSession('20260111_220919_BRP.edf');
  await panel.getByRole('button', { name: 'Connect OSCAR Backup' }).click();
  await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 60000 });
  await page.reload();
  await expect(panel.getByRole('checkbox')).not.toBeChecked();
  await expect(panel.getByRole('status')).toBeEmpty();
  await panel.getByRole('button', { name: 'Refresh OSCAR Backup' }).click();
  await expect(panel.getByRole('status')).toHaveText('Your OSCAR backup is up to date.');
  await panel.getByRole('checkbox').click();
  await expect(panel.getByRole('checkbox')).toBeChecked();
  await addSession('20260112_023425_BRP.edf');
  await page.reload();
  await expect(panel.getByRole('status')).toHaveText('OSCAR backup refreshed.', { timeout: 60000 });
  await page.evaluate(() => localStorage.setItem('permission', 'prompt'));
  await page.reload();
  await expect(panel.getByRole('button', { name: 'Reconnect OSCAR Backup' })).toBeVisible();
  await expect(page.getByText(/Previous session restored.*1 night\b/)).toBeVisible();
  await panel.getByRole('button', { name: 'Reconnect OSCAR Backup' }).click();
  await expect(panel.getByRole('status')).toHaveText('Your OSCAR backup is up to date.');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const data = await root.getDirectoryHandle('DATALOG');
    const year = await data.getDirectoryHandle('2026');
    const damaged = await year.getFileHandle('20260111_232323_BRP.edf', { create: true });
    const writer = await damaged.createWritable();
    await writer.write(new Uint8Array(60000));
    await writer.close();
  });
  await panel.getByRole('button', { name: 'Refresh OSCAR Backup' }).click();
  await expect(panel.getByRole('status')).toHaveText(/did not finish cleanly/);
  await panel.getByRole('button', { name: 'Refresh OSCAR Backup' }).click();
  await expect(panel.getByRole('status')).toHaveText(/did not finish cleanly/);
  await panel.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Connect OSCAR Backup' })).toBeVisible();
  expect(posts).toEqual([]);
});
