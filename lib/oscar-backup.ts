type Access = 'granted' | 'denied' | 'prompt';
type BackupHandle = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: 'read' }): Promise<Access>;
  requestPermission(options: { mode: 'read' }): Promise<Access>;
  values(): AsyncIterable<FileSystemHandle>;
};
export type OscarConnection = { handle: BackupHandle; auto: boolean; fingerprint?: string; savedAt?: number };

const stores = 'connection';
const readOnly = { mode: 'read' } as const;

export function isStandaloneOscar() {
  return typeof window !== 'undefined' && window.isSecureContext &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) &&
    !process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.NEXT_PUBLIC_POSTHOG_KEY &&
    !process.env.NEXT_PUBLIC_SENTRY_DSN;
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
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(metadata)));
  const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  return { files, fingerprint };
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

export function saveOscarConnection(connection?: OscarConnection) {
  if (typeof indexedDB === 'undefined' && !connection) return Promise.resolve(undefined);
  return connectionTx<undefined>('readwrite', store => connection ? store.put(connection, 'backup') : store.delete('backup'));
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
