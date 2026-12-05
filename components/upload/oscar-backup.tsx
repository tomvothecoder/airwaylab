'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { oscarPermission, oscarPicker, readOscarConnection, saveOscarConnection, scanOscarBackup, type OscarConnection } from '@/lib/oscar-backup';
import { loadPersistedResults } from '@/lib/persistence';
import { validateSDFiles } from '@/lib/upload-validation';

type Props = {
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onAnalyze: (files: File[]) => Promise<boolean>;
};

export function OscarBackup({ disabled, onBusy, onAnalyze }: Props) {
  const [available, setAvailable] = useState(false);
  const [connection, setConnection] = useState<OscarConnection>();
  const [busy, setBusy] = useState(false);
  const [reconnect, setReconnect] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef(false);

  const refresh = useCallback(async (current: OscarConnection | undefined, interactive: boolean) => {
    if (running.current) return;
    running.current = true;
    onBusy(true);
    setBusy(true);
    setMessage('');
    try {
      if (!current) {
        const handle = await oscarPicker()?.();
        if (!handle) return;
        current = { handle, auto: false };
      } else if (!await oscarPermission(current.handle, interactive)) {
        setReconnect(true);
        setMessage('Reconnect the backup to let AirwayLab read it again.');
        return;
      }
      const { files, fingerprint } = await scanOscarBackup(current.handle);
      const validation = validateSDFiles(files);
      if (!validation.valid || validation.deviceType !== 'resmed') {
        setMessage('Select the ResMed Backup folder containing DATALOG and uncompressed EDF flow files.');
        return;
      }
      setReconnect(false);
      const cached = await loadPersistedResults();
      if (current.fingerprint === fingerprint && cached?.nights.length && cached.savedAt === current.savedAt) {
        setMessage('Your OSCAR backup is up to date.');
        return;
      }
      await saveOscarConnection(current);
      setConnection(current);
      if (!await onAnalyze(files)) {
        setMessage('Refresh did not finish cleanly. Check the results or try refreshing again.');
        return;
      }
      const result = await loadPersistedResults();
      const next = { ...current, fingerprint, savedAt: result?.savedAt };
      await saveOscarConnection(next);
      setConnection(next);
      setMessage('OSCAR backup refreshed.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (current && error instanceof DOMException && ['NotFoundError', 'NotAllowedError', 'NotReadableError'].includes(error.name)) {
        setReconnect(true);
      }
      setMessage('Could not read the OSCAR backup. Select the Backup folder again or use Select Folder.');
    } finally {
      running.current = false;
      setBusy(false);
      onBusy(false);
    }
  }, [onAnalyze, onBusy]);

  useEffect(() => {
    if (!oscarPicker()) return;
    let active = true;
    void readOscarConnection().then(saved => {
      if (!active) return;
      setAvailable(true);
      setConnection(saved);
      if (saved?.auto) void refresh(saved, false);
    }).catch(() => {
      if (!active) return;
      setAvailable(true);
      setMessage('Could not restore the OSCAR connection. You can still use Select Folder.');
    });
    return () => { active = false; };
  }, [refresh]);

  async function changeConnection(next?: OscarConnection) {
    running.current = true;
    setBusy(true);
    try {
      await saveOscarConnection(next);
      setConnection(next);
      setReconnect(false);
      setMessage(next ? '' : 'OSCAR backup disconnected. Existing results were kept.');
    } catch {
      setMessage('Could not save the OSCAR connection preference.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (!available) return null;
  const locked = disabled || busy;
  return (
    <section aria-label="OSCAR backup" className="mx-auto mb-4 max-w-lg space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={locked} onClick={() => void refresh(connection, true)}>
          {busy ? 'Checking OSCAR backup…' : reconnect ? 'Reconnect OSCAR Backup' : connection ? 'Refresh OSCAR Backup' : 'Connect OSCAR Backup'}
        </Button>
        {connection && reconnect && <Button variant="outline" size="sm" disabled={locked} onClick={() => void refresh(undefined, true)}>Choose another folder</Button>}
        {connection && <Button variant="ghost" size="sm" disabled={locked} onClick={() => void changeConnection()}>Disconnect</Button>}
      </div>
      {connection && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={connection.auto} disabled={locked} onChange={e => void changeConnection({ ...connection, auto: e.target.checked })} />
        Refresh when Analyze opens
      </label>}
      <p className="text-xs text-muted-foreground">Choose the ResMed Backup folder in your OSCAR profile. AirwayLab reads it in this browser.</p>
      <p role="status" className="text-sm text-muted-foreground">{message}</p>
    </section>
  );
}
