"use client";

import { useCallback, useEffect, useState } from 'react';
import { CloudOff, Lock, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { eraseAll, hasPasscode, isUnlocked, offlineSupported, queuedCount, setPasscode, unlock } from '@/lib/offline/queue';
import { syncQueuedVisits } from '@/lib/offline/sync';

const MIN_PASSCODE = 6;

export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return online;
}

type Prompt = { mode: 'setup' | 'unlock'; resolve: (ok: boolean) => void } | null;

// Visits saved on this device while offline: how many are waiting, the passcode that locks
// them, and sending them once there is internet (see src/lib/offline/queue.ts).
export function useOfflineQueue() {
  const t = useT();
  const { toast } = useToast();
  const online = useOnline();
  const [count, setCount] = useState(0);
  const [prompt, setPrompt] = useState<Prompt>(null);

  const refresh = useCallback(async () => {
    if (!offlineSupported()) return;
    try { setCount(await queuedCount()); } catch { /* storage blocked */ }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  // Resolves true once the device is unlocked (asking for the passcode, or choosing one the first time).
  const ask = useCallback(async (): Promise<boolean> => {
    if (isUnlocked()) return true;
    const has = await hasPasscode();
    return new Promise<boolean>(resolve => setPrompt({ mode: has ? 'unlock' : 'setup', resolve }));
  }, []);

  const sync = useCallback(async () => {
    if (!navigator.onLine || (await queuedCount()) === 0) return;
    if (!(await ask())) return;
    const result = await syncQueuedVisits();
    await refresh();
    if (result.signedOut) toast({ title: t('Sign in to send'), description: t('Your saved visits are safe on this device. Sign in again to send them.'), variant: 'destructive' });
    else if (result.sent + result.duplicates > 0) toast({ title: t('Sent'), description: t('{count} saved visit(s) sent.', { count: result.sent + result.duplicates }) });
    if (result.failed > 0) toast({ title: t('Some visits could not be sent'), description: t('They stay on this device. Try again later.'), variant: 'destructive' });
  }, [ask, refresh, t, toast]);

  // Back online with the device already unlocked: send without asking.
  useEffect(() => { if (online && count > 0 && isUnlocked()) void sync(); }, [online, count, sync]);

  const dialog = <PasscodeDialog prompt={prompt} onDone={ok => { prompt?.resolve(ok); setPrompt(null); void refresh(); }} />;
  return { online, count, ask, sync, refresh, dialog };
}

function PasscodeDialog({ prompt, onDone }: { prompt: Prompt; onDone: (ok: boolean) => void }) {
  const t = useT();
  const [code, setCode] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (prompt) { setCode(''); setAgain(''); setError(''); setBusy(false); } }, [prompt]);
  if (!prompt) return null;
  const setup = prompt.mode === 'setup';

  const submit = async () => {
    setError('');
    if (setup) {
      if (code.length < MIN_PASSCODE) { setError(t('Use at least {n} characters.', { n: MIN_PASSCODE })); return; }
      if (code !== again) { setError(t('The two passcodes do not match.')); return; }
    }
    setBusy(true);
    try {
      if (setup) await setPasscode(code);
      else if (!(await unlock(code))) { setError(t('Wrong passcode.')); setBusy(false); return; }
      onDone(true);
    } catch { setError(t('Could not use secure storage on this device.')); setBusy(false); }
  };

  const forgot = async () => {
    if (!window.confirm(t('This erases every visit saved on this device that has not been sent. Continue?'))) return;
    await eraseAll();
    onDone(false);
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onDone(false); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Lock className="h-5 w-5" /> {setup ? t('Choose a passcode for this device') : t('Enter the passcode')}</DialogTitle>
          <DialogDescription>
            {setup
              ? t('Visits saved without internet are locked with this passcode and kept only on this device until they are sent. You will be asked for it again before they are sent. There is no way to recover it.')
              : t('Needed to save more visits or to send the ones waiting on this device.')}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
          <div>
            <Label htmlFor="deviceCode">{t('Passcode')}</Label>
            <Input id="deviceCode" type="password" autoComplete="off" autoFocus value={code} onChange={e => setCode(e.target.value)} />
          </div>
          {setup && (
            <div>
              <Label htmlFor="deviceCode2">{t('Passcode again')}</Label>
              <Input id="deviceCode2" type="password" autoComplete="off" value={again} onChange={e => setAgain(e.target.value)} />
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2 sm:justify-between">
            {!setup ? <Button type="button" variant="ghost" size="sm" onClick={forgot}>{t('Forgot it? Erase saved visits')}</Button> : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onDone(false)}>{t('Cancel')}</Button>
              <Button type="submit" disabled={busy || !code}>{setup ? t('Set passcode') : t('Unlock')}</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The strip at the top of the quick visit screens: offline notice and visits waiting to be sent.
export function OfflineQueueBar({ queue }: { queue: ReturnType<typeof useOfflineQueue> }) {
  const t = useT();
  if (queue.online && queue.count === 0) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/50 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <span className="flex items-center gap-2">
        {!queue.online && <CloudOff className="h-4 w-4 shrink-0" />}
        {!queue.online ? t('No internet. Visits are saved on this device and sent when you are back online.') : null}
        {queue.count > 0 && <strong>{t('{count} saved visit(s) waiting to be sent.', { count: queue.count })}</strong>}
      </span>
      {queue.online && queue.count > 0 && <Button size="sm" onClick={() => void queue.sync()}><Send className="mr-2 h-4 w-4" /> {t('Send now')}</Button>}
    </div>
  );
}
