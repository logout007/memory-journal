import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { needsSignIn, pendingUploads, reconnectBackup } from '../services/sync';
import { c, s } from './theme';

/**
 * Shown when Google's Drive permission has lapsed (about weekly while the OAuth app
 * stays in Testing mode). Entries keep saving on the phone; this just resumes uploads.
 */
export function BackupBanner({ onChange }: { onChange?: () => void }) {
  const [show, setShow] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const check = useCallback(async () => {
    setShow(await needsSignIn());
    setWaiting(pendingUploads());
  }, []);

  useEffect(() => {
    check();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check());
    return () => sub.remove();
  }, [check]);

  if (!show) return null;

  const reconnect = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const n = await reconnectBackup();
      if (n === null) setMsg('Sign-in cancelled. Your entries are safe on this phone.');
      else {
        setMsg(null);
        setShow(false);
        onChange?.();
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      check();
    }
  };

  return (
    <View style={[s.card, { backgroundColor: "#2a1411", borderColor: c.red, marginBottom: 12 }]}>
      <Text style={s.body}>Backup paused</Text>
      <Text style={[s.mute, { marginTop: 4 }]}>
        Google asks you to sign in again every week or so.{' '}
        {waiting ? `${waiting} ${waiting === 1 ? 'file is' : 'files are'} waiting, safe and encrypted on this phone.` : 'Nothing is lost.'}
      </Text>
      {msg ? <Text style={[s.mute, { color: c.text, marginTop: 6 }]}>{msg}</Text> : null}
      <Pressable style={[s.btn, { marginTop: 10, opacity: busy ? 0.5 : 1 }]} onPress={reconnect} disabled={busy}>
        <Text style={s.btnText}>{busy ? 'Uploading…' : 'Sign in to Google'}</Text>
      </Pressable>
    </View>
  );
}
