// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { oscarPermission, scanOscarBackup } from '@/lib/oscar-backup';
import { loadOscarFiles, planOscarRefresh, type OscarInput } from '@/lib/oscar-index';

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

function input(name: string, stamp: string, fingerprint = 'v1'): OscarInput {
  const path = `Backup/${name}`;
  return {
    path, size: 60000, fingerprint,
    readTimestamp: vi.fn(async () => new TextEncoder().encode(stamp).buffer),
    load: vi.fn(async () => new File(['x'], path)),
  };
}

describe('OSCAR backup', () => {
  it('preserves year paths and fingerprints metadata independent of enumeration order', async () => {
    const a = file('20260112_023425_BRP.edf');
    const b = file('20260111_220919_BRP.edf');
    const scan = (entries: object[]) => scanOscarBackup(directory('Backup', [
      directory('DATALOG', [directory('2026', entries)]), file('STR.edf'), file('ignored.txt'),
    ]));
    const first = await scan([a, b]);
    expect(first.inputs.map(f => f.path)).toEqual([
      `Backup/DATALOG/2026/${a.name}`, `Backup/DATALOG/2026/${b.name}`, 'Backup/STR.edf',
    ]);
    expect((await scan([b, a])).fingerprint).toBe(first.fingerprint);
    expect((await scan([file(a.name, 2), b])).fingerprint).not.toBe(first.fingerprint);
  });

  it('loads only affected therapy nights and their companion files', async () => {
    const earlier = input('DATALOG/2025/20251230_220000_BRP.edf', '30.12.2522.00.00');
    const late = input('DATALOG/2025/20251231_220000_BRP.edf', '31.12.2522.00.00');
    const overnight = input('DATALOG/2026/20260101_020000_BRP.edf', '01.01.2602.00.00');
    const pld = input('DATALOG/2025/20251231_220000_PLD.edf', 'unused');
    const first = await planOscarRefresh([earlier, late, pld], undefined, new Set());
    expect(first.dates).toEqual(new Set(['2025-12-30', '2025-12-31']));
    const settings = input('STR.edf', 'unused', 'v2');
    const unchanged = await planOscarRefresh([earlier, late, pld, settings], first.index, first.dates!);
    expect(unchanged.inputs).toEqual([]);
    const changed = await planOscarRefresh([earlier, late, pld, settings, overnight], first.index, first.dates!);
    expect(changed.dates).toEqual(new Set(['2025-12-31']));
    expect(changed.inputs).toEqual([late, pld, settings, overnight]);
    await loadOscarFiles(changed.inputs);
    expect(earlier.load).not.toHaveBeenCalled();
    expect(late.readTimestamp).toHaveBeenCalledTimes(1);
    expect(pld.readTimestamp).not.toHaveBeenCalled();
    expect(settings.load).toHaveBeenCalledOnce();
    const rebuilt = await planOscarRefresh([earlier, late, pld], first.index, new Set());
    expect(rebuilt.dates).toEqual(first.dates);
    const removed = await planOscarRefresh([earlier, late, pld], changed.index, first.dates!);
    expect(removed.inputs).toEqual([late, pld]);
  });

  it('uses authoritative date folders and falls back when an OSCAR timestamp is malformed', async () => {
    const standard = input('DATALOG/20260111/20260112_023425_BRP.edf', 'unused');
    const first = await planOscarRefresh([standard], undefined, new Set());
    expect(first.dates).toEqual(new Set(['2026-01-11']));
    expect(standard.readTimestamp).not.toHaveBeenCalled();
    const broken = input('DATALOG/2026/20260112_233000_BRP.edf', 'invalid');
    expect(await planOscarRefresh([standard, broken], first.index, first.dates!)).toEqual({ inputs: [standard, broken] });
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
