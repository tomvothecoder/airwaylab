// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { oscarPermission, scanOscarBackup } from '@/lib/oscar-backup';

type Handle = Parameters<typeof scanOscarBackup>[0];

function directory(name: string, entries: object[]): Handle {
  return {
    name, kind: 'directory',
    async *values() { yield* entries; },
    getDirectoryHandle: async (key: string) => {
      const found = entries.find(entry => (entry as Handle).name === key);
      if (!found) throw new DOMException('Missing folder', 'NotFoundError');
      return found;
    },
  } as unknown as Handle;
}

function file(name: string, lastModified = 1) {
  return { name, kind: 'file', getFile: async () => new File(['x'], name, { lastModified }) };
}

describe('OSCAR backup', () => {
  it('preserves year paths and fingerprints metadata independent of enumeration order', async () => {
    const a = file('20260112_023425_BRP.edf');
    const b = file('20260111_220919_BRP.edf');
    const scan = (entries: object[]) => scanOscarBackup(directory('Backup', [
      directory('DATALOG', [directory('2026', entries)]), file('STR.edf'), file('ignored.txt'),
    ]));
    const first = await scan([a, b]);
    expect(first.files.map(f => f.webkitRelativePath)).toEqual([
      `Backup/DATALOG/2026/${a.name}`, `Backup/DATALOG/2026/${b.name}`, 'Backup/STR.edf',
    ]);
    expect((await scan([b, a])).fingerprint).toBe(first.fingerprint);
    expect((await scan([file(a.name, 2), b])).fingerprint).not.toBe(first.fingerprint);
  });

  it('does not prompt during background refresh', async () => {
    const handle = Object.assign(directory('Backup', []), {
      queryPermission: vi.fn().mockResolvedValue('prompt'),
      requestPermission: vi.fn().mockResolvedValue('granted'),
    });
    expect(await oscarPermission(handle, false)).toBe(false);
    expect(handle.requestPermission).not.toHaveBeenCalled();
    expect(await oscarPermission(handle, true)).toBe(true);
  });
});
