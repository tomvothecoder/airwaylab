import { parseEDFRecordingDate } from './parsers/edf-parser';
import { determineSleepNight, extractFolderDate, extractPLDFilenameDate, filterBRPFiles } from './parsers/night-grouper';
import { determineSA2NightDate } from './parsers/sa2-parser';

export type OscarInput = {
  path: string;
  size: number;
  fingerprint: string;
  readTimestamp: () => Promise<ArrayBuffer>;
  load: () => Promise<File>;
};

type IndexedFile = { path: string; fingerprint: string; date: string | null; flow: boolean };
export type OscarIndex = IndexedFile[];
export type OscarNightLoader = (date: string) => Promise<File[]>;
const decoder = new TextDecoder('ascii');

export async function planOscarRefresh(
  inputs: OscarInput[],
  previous: OscarIndex | undefined,
  cachedDates: ReadonlySet<string>,
): Promise<{ inputs: OscarInput[]; index?: OscarIndex; dates?: ReadonlySet<string>; loadNight?: OscarNightLoader }> {
  const oldByPath = new Map(previous?.map(file => [file.path, file]));
  const index: OscarIndex = [];
  for (let i = 0; i < inputs.length; i += 4) {
    const batch = await Promise.all(inputs.slice(i, i + 4).map(async input => {
      const old = oldByPath.get(input.path);
      if (old?.fingerprint === input.fingerprint) return old;
      return indexInput(input);
    }));
    if (batch.some(entry => entry === undefined)) return { inputs };
    for (const entry of batch) if (entry) index.push(entry);
  }
  const dateByPath = new Map(index.map(file => [file.path, file.date]));
  const flowDates = new Set(index.filter(file => file.flow && file.date).map(file => file.date!));
  const dates = new Set<string>();
  for (const entry of index) {
    if (entry.date && (!cachedDates.has(entry.date) || oldByPath.get(entry.path)?.fingerprint !== entry.fingerprint)) {
      dates.add(entry.date);
    }
  }
  // A moved, removed or re-dated session can also change its previous night.
  for (const old of oldByPath.values()) {
    if (old.date && dateByPath.get(old.path) !== old.date) dates.add(old.date);
  }
  for (const date of dates) if (!flowDates.has(date)) dates.delete(date);
  const select = (selected: ReadonlySet<string>) => inputs.filter(input => {
    const date = dateByPath.get(input.path);
    return date ? selected.has(date) : !input.path.startsWith('Backup/DATALOG/');
  });
  return {
    inputs: previous ? (dates.size ? select(dates) : []) : inputs,
    index,
    dates: previous ? dates : flowDates.size ? flowDates : undefined,
    loadNight: (date: string) => loadOscarFiles(select(new Set([date]))),
  };
}

export async function loadOscarFiles(inputs: OscarInput[]) {
  const files: File[] = [];
  for (let i = 0; i < inputs.length; i += 4) {
    files.push(...await Promise.all(inputs.slice(i, i + 4).map(input => input.load())));
  }
  return files;
}

async function indexInput(input: OscarInput): Promise<IndexedFile | undefined> {
  const { path, size, fingerprint } = input;
  const name = path.split('/').at(-1)!;
  const lower = name.toLowerCase();
  const flow = filterBRPFiles([{ name, path, size }]).length > 0;
  let date = extractFolderDate(path);
  if (!date && lower.endsWith('pld.edf')) date = extractPLDFilenameDate(path);
  if (!date && (flow || lower.endsWith('sa2.edf'))) {
    const stamp = decoder.decode(await input.readTimestamp());
    if (!/^\d{2}\.\d{2}\.\d{2}\d{2}\.\d{2}\.\d{2}$/.test(stamp)) return undefined;
    const recordingDate = parseEDFRecordingDate(stamp.slice(0, 8), stamp.slice(8));
    if (!Number.isFinite(recordingDate.getTime())) return undefined;
    date = flow ? determineSleepNight({ filePath: path, recordingDate }) : determineSA2NightDate(path, recordingDate);
  }
  return { path, fingerprint, date, flow };
}
