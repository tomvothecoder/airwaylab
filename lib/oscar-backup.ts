import { z } from 'zod';

type Access = 'granted' | 'denied' | 'prompt';
type BackupHandle = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: 'read' }): Promise<Access>;
  requestPermission(options: { mode: 'read' }): Promise<Access>;
  values(): AsyncIterable<FileSystemHandle>;
};
export type OscarConnection = ({ handle: BackupHandle; token?: never; localReader?: never } | { token: string; handle?: never; localReader?: never } | { localReader: true; handle?: never; token?: never }) & {
  auto: boolean;
  fingerprint?: string;
  savedAt?: number;
};

const stores = 'connection';
const readOnly = { mode: 'read' } as const;

export function isLoopbackContext() {
  return typeof window !== 'undefined' && window.isSecureContext &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

export function isStandaloneOscar() {
  return isLoopbackContext() && !process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.NEXT_PUBLIC_POSTHOG_KEY &&
    !process.env.NEXT_PUBLIC_SENTRY_DSN;
}

export function hasAutomaticOscarReader() {
  return process.env.NEXT_PUBLIC_OSCAR_AUTO_READER === '1' && isStandaloneOscar();
}

export function oscarPicker() {
  if (!isStandaloneOscar()) return undefined;
  const picker = (window as Window & {
    showDirectoryPicker?: (options: typeof readOnly) => Promise<BackupHandle>;
  }).showDirectoryPicker;
  return picker?.bind(window, readOnly);
}

export async function oscarPermission(handle: BackupHandle, interactive: boolean) {
  return (await (interactive ? handle.requestPermission(readOnly) : handle.queryPermission(readOnly))) === 'granted';
}

export async function scanOscarBackup(handle: BackupHandle) {
  const datalog = await handle.getDirectoryHandle('DATALOG') as BackupHandle;
  const files: File[] = [];
  await readDatalog(datalog, 'DATALOG', files);
  for await (const entry of handle.values()) {
    if (entry.kind === 'file' && /^(STR\.edf|Identification\.(tgt|json))$/i.test(entry.name)) {
      files.push(await withPath(entry, entry.name));
    }
  }
  const metadata = files.map(f => JSON.stringify([f.webkitRelativePath, f.size, f.lastModified])).sort();
  return { files, fingerprint: await fingerprintFor(metadata) };
}

const readerListing = z.array(z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  path: z.string().min(1).max(1024),
  size: z.number().int().min(0).max(128 * 1024 * 1024),
  lastModified: z.number(),
})).max(20000);
const readerPath = '/_oscar-reader/';

export async function scanOscarReader(token?: string) {
  const listing = readerListing.parse(await (await readerFetch(token, 'files')).json());
  return {
    fingerprint: await fingerprintFor(listing.map(file => file.id).sort()),
    async loadFiles() {
      const files: File[] = [];
      for (let i = 0; i < listing.length; i += 4) {
        const batch = await Promise.all(listing.slice(i, i + 4).map(async ({ id, path, size, lastModified }) => {
          const data = await (await readerFetch(token, id)).blob();
          if (data.size !== size) throw new Error('Backup changed during refresh.');
          const file = new File([data], path.split('/').at(-1)!, { lastModified });
          return Object.defineProperty(file, 'webkitRelativePath', { value: `Backup/${path}` });
        }));
        files.push(...batch);
      }
      return files;
    },
  };
}

async function readerFetch(token: string | undefined, path: string) {
  const response = await fetch(`${readerPath}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : { 'X-AirwayLab-Oscar': '1' },
    cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  if (response.status === 403 || response.status === 404 && path === 'files') {
    throw new DOMException('Reader pairing expired.', 'NotAllowedError');
  }
  if (!response.ok) throw new Error('Could not read the local backup.');
  return response;
}

async function fingerprintFor(metadata: string[]) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(metadata)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function readDatalog(handle: BackupHandle, path: string, files: File[]) {
  for await (const entry of handle.values()) {
    if (entry.kind === 'directory' && /^\d{4}(?:\d{4})?$/.test(entry.name)) {
      await readDatalog(entry as BackupHandle, `${path}/${entry.name}`, files);
    } else if (entry.kind === 'file' && /\.edf$/i.test(entry.name)) {
      files.push(await withPath(entry, `${path}/${entry.name}`));
    }
  }
}

async function withPath(entry: FileSystemHandle, path: string) {
  const file = await (entry as FileSystemFileHandle).getFile();
  return Object.defineProperty(file, 'webkitRelativePath', { value: `Backup/${path}` });
}

export function readOscarConnection() {
  return connectionTx<OscarConnection | undefined>('readonly', store => store.get('backup'));
}

export async function saveOscarConnection(connection?: OscarConnection) {
  if (typeof indexedDB === 'undefined' && !connection) return;
  await connectionTx('readwrite', store => {
    if (hasAutomaticOscarReader()) {
      if (connection?.localReader) store.delete('paused');
      else if (!connection) store.put(true, 'paused');
    }
    return connection ? store.put(connection, 'backup') : store.delete('backup');
  });
}

export function isOscarReaderPaused() {
  return connectionTx<boolean | undefined>('readonly', store => store.get('paused'));
}

function connectionTx<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open('airwaylab_oscar', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(stores);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction(stores, mode);
        const result = operation(tx.objectStore(stores));
        tx.oncomplete = () => { db.close(); resolve(result.result as T); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}
