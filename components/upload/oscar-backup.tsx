'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { hasAutomaticOscarReader, isLoopbackContext, isOscarReaderPaused, isStandaloneOscar, oscarPermission, oscarPicker, readOscarConnection, saveOscarConnection, scanOscarBackup, scanOscarReader, type OscarConnection } from '@/lib/oscar-backup';
import { loadPersistedResults } from '@/lib/persistence';
import { loadOscarFiles, planOscarRefresh, type OscarNightLoader } from '@/lib/oscar-index';
import { validateSDFiles } from '@/lib/upload-validation';

type Props = {
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onAnalyze: (files: File[], dates?: ReadonlySet<string>) => Promise<boolean>;
  onSource: (loadNight?: OscarNightLoader) => void;
};

export function OscarBackup({ disabled, onBusy, onAnalyze, onSource }: Props) {
  const [available, setAvailable] = useState(false);
  const [connection, setConnection] = useState<OscarConnection>();
  const pairingToken = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [reconnect, setReconnect] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef(false);
  const localDev = process.env.NODE_ENV === 'development';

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
      } else if (current.handle && !await oscarPermission(current.handle, interactive)) {
        setReconnect(true);
        setMessage('Reconnect the backup to let AirwayLab read it again.');
        return;
      }
      const scan = current.handle ? await scanOscarBackup(current.handle) : await scanOscarReader(current.token);
      const { fingerprint } = scan;
      setReconnect(false);
      const cached = await loadPersistedResults();
      const cachedDates = new Set(cached?.nights.map(night => night.dateStr));
      const snapshotUnchanged = current.fingerprint === fingerprint && cachedDates.size > 0 && cached?.savedAt === current.savedAt;
      if (snapshotUnchanged && current.index === null) {
        setMessage('Your OSCAR backup is up to date.');
        return;
      }
      const plan = await planOscarRefresh(scan.inputs, current.index ?? undefined, cachedDates);
      if (plan.dates?.size === 0 || (snapshotUnchanged && current.index === undefined)) {
        const next = { ...current, fingerprint, index: plan.index ?? null, savedAt: cached?.savedAt };
        await saveOscarConnection(next);
        setConnection(next);
        onSource(plan.loadNight);
        setMessage('Your OSCAR backup is up to date.');
        return;
      }
      const files = await loadOscarFiles(plan.inputs);
      const validation = validateSDFiles(files);
      if (!validation.valid || validation.deviceType !== 'resmed') {
        setMessage('Use the ResMed Backup folder containing DATALOG and uncompressed EDF flow files.');
        return;
      }
      await saveOscarConnection(current);
      pairingToken.current = undefined;
      setConnection(current);
      if (!await onAnalyze(files, plan.dates)) {
        setMessage('Refresh did not finish cleanly. Check the results or try refreshing again.');
        return;
      }
      const result = await loadPersistedResults();
      const next = { ...current, fingerprint, index: plan.index ?? null, savedAt: result?.savedAt };
      await saveOscarConnection(next);
      setConnection(next);
      onSource(plan.loadNight);
      setMessage('OSCAR backup refreshed.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (current && error instanceof DOMException && ['NotFoundError', 'NotAllowedError', 'NotReadableError'].includes(error.name)) {
        setReconnect(true);
      }
      if (current?.localReader) setMessage('Could not read the OSCAR backup. Check OSCAR_BACKUP_DIR and refresh again.');
      else if (current?.token) setMessage('Could not read the OSCAR backup. Check that the reader is running, or open its pairing link again.');
      else setMessage('Could not read the OSCAR backup. Select the Backup folder again or use Select Folder.');
    } finally {
      running.current = false;
      setBusy(false);
      onBusy(false);
    }
  }, [onAnalyze, onBusy, onSource]);

  useEffect(() => {
    if (localDev && isLoopbackContext()) setAvailable(true);
    if (!isStandaloneOscar()) return;
    try {
      const token = sessionStorage.getItem('airwaylab_oscar_pairing');
      sessionStorage.removeItem('airwaylab_oscar_pairing');
      if (token && /^[0-9a-f]{64}$/.test(token)) pairingToken.current = token;
    } catch {
      setMessage('Browser storage is unavailable. You can still use Select Folder.');
    }
    let active = true;
    const automatic = hasAutomaticOscarReader();
    void Promise.all([readOscarConnection(), automatic ? isOscarReaderPaused() : false]).then(([saved, paused]) => {
      if (!active) return;
      setAvailable(Boolean(localDev || oscarPicker() || saved?.token || pairingToken.current));
      const current: OscarConnection | undefined = automatic && !paused
        ? saved?.localReader ? saved : { localReader: true, auto: true }
        : saved?.localReader && !automatic ? undefined : saved;
      setConnection(current);
      if (current?.auto && !pairingToken.current) void refresh(current, false);
    }).catch(() => {
      if (!active) return;
      setAvailable(Boolean(localDev || oscarPicker() || pairingToken.current));
      setMessage('Could not restore the OSCAR connection. You can still use Select Folder.');
    });
    return () => { active = false; };
  }, [localDev, refresh]);

  async function changeConnection(next?: OscarConnection) {
    running.current = true;
    setBusy(true);
    try {
      await saveOscarConnection(next);
      setConnection(next);
      if (!next) onSource();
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
  const pending = pairingToken.current;
  const locked = disabled || busy;
  const automatic = hasAutomaticOscarReader();
  const canConnect = Boolean(automatic || pending || connection || oscarPicker());
  const connect = () => refresh(pending ? { token: pending, auto: connection?.auto ?? false }
    : connection ?? (automatic ? { localReader: true, auto: true } : undefined), true);
  return (
    <section aria-label="OSCAR backup" className="mx-auto mb-4 max-w-lg space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap gap-2">
        {localDev && !canConnect && (
          <Button variant="outline" size="sm" disabled={locked} onClick={() => setMessage('Set OSCAR_BACKUP_DIR in .env.local and restart npm run dev to connect automatically.')}>
            Connect OSCAR Reader
          </Button>
        )}
        {canConnect && (
          <Button variant="outline" size="sm" disabled={locked} onClick={() => void connect()}>
            {busy ? 'Checking OSCAR backup…' : pending ? 'Connect OSCAR Reader' : reconnect ? 'Reconnect OSCAR Backup' : connection ? 'Refresh OSCAR Backup' : 'Connect OSCAR Backup'}
          </Button>
        )}
        {connection?.handle && reconnect && <Button variant="outline" size="sm" disabled={locked} onClick={() => void refresh(undefined, true)}>Choose another folder</Button>}
        {connection && <Button variant="ghost" size="sm" disabled={locked} onClick={() => void changeConnection()}>Disconnect</Button>}
      </div>
      {connection && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={connection.auto} disabled={locked} onChange={e => void changeConnection({ ...connection, auto: e.target.checked })} />
        Refresh when Analyze opens
      </label>}
      <p className="text-xs text-muted-foreground">
        {automatic || pending || connection?.token || !oscarPicker()
          ? 'The local reader only opens the OSCAR backup you configured. AirwayLab analyzes the files in this browser.'
          : 'Choose the ResMed Backup folder in your OSCAR profile. AirwayLab reads it in this browser.'}
      </p>
      <p role="status" className="text-sm text-muted-foreground">{message}</p>
    </section>
  );
}
