import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { unlock } from '../services/keys';
import { c, s } from '../ui/theme';

const MESSAGES: Record<string, string> = {
  'no-biometric': 'Set up a fingerprint or face unlock in Android settings first. The journal key only opens with a strong biometric.',
  cancelled: 'Cancelled. Tap to try again.',
  'key-invalidated':
    'A new fingerprint was added, so Android wiped the journal key. Restore from Drive with your passphrase (coming in the next build).',
  error: 'Could not unlock.',
};

export function Lock({ onUnlocked }: { onUnlocked: (key: string, created: boolean) => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    const r = await unlock();
    setBusy(false);
    if (r.ok) onUnlocked(r.key, r.created);
    else setMsg(MESSAGES[r.reason] + (r.reason === 'error' && r.message ? ` ${r.message}` : ''));
  };

  useEffect(() => {
    go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={[s.screen, { justifyContent: 'center', alignItems: 'center' }]}>
      <View style={{ width: 84, height: 84, borderRadius: 42, borderWidth: 3, borderColor: c.red, marginBottom: 24 }} />
      <Text style={s.h1}>Unlock journal</Text>
      <Text style={[s.mute, { textAlign: 'center', marginTop: 8, maxWidth: 300 }]}>
        {msg ?? 'Your fingerprint opens the key that decrypts everything.'}
      </Text>
      <Pressable style={[s.btn, { marginTop: 28, minWidth: 200, opacity: busy ? 0.5 : 1 }]} onPress={go} disabled={busy}>
        <Text style={s.btnText}>{busy ? 'Waiting…' : 'Unlock'}</Text>
      </Pressable>
    </View>
  );
}
