import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { isCryptoError, parseKeyBundle, type KeyBundle } from '@memory-journal/crypto';
import { DriveClient, openRemote, readKeyBundle } from '@memory-journal/core';
import { accessToken, signIn } from '../services/google';
import { fetchKeyBundle } from '../services/api';
import { hasJournalKey, hasPin, localBundle, rearmBiometric, setPin, storeJournalKey, unlockWithSecret } from '../services/vault';
import { startSession } from '../services/session';
import { syncNow } from '../services/sync';
import { PinSetup } from './Setup';
import { c, s } from '../ui/theme';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const CRYPTO_MESSAGES: Record<string, string> = {
  'wrong-passphrase': 'That passphrase does not open this journal.',
  'bad-recovery-code': 'That recovery code is not right. Check for typos; the groups of four are separated by dashes.',
  'wrong-recovery-code': 'That recovery code does not open this journal.',
};

type Step = 'signin' | 'secret' | 'working' | 'pin' | 'pulling';

/**
 * Open the journal with the passphrase or recovery code.
 * - On this phone (fingerprint key wiped, or PIN forgotten): uses the local key bundle.
 * - On a new phone: sign in to Google, fetch the bundle from Drive (or the key vault),
 *   unlock, then download and decrypt every entry.
 */
export function Restore({ onDone, onBack }: { onDone: (dk: Uint8Array) => void; onBack: () => void }) {
  const local = localBundle();
  const [step, setStep] = useState<Step>(local ? 'secret' : 'signin');
  const [bundle, setBundle] = useState<KeyBundle | null>(local);
  const [mode, setMode] = useState<'passphrase' | 'recovery'>('passphrase');
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [dk, setDk] = useState<Uint8Array | null>(null);
  const [progress, setProgress] = useState('');

  const findBundle = async () => {
    setErr(null);
    setStep('working');
    try {
      const user = await signIn();
      if (!user) return setStep('signin');
      const drive = new DriveClient(accessToken);
      const remote = await openRemote(drive);
      let b = remote ? await readKeyBundle(drive, remote) : null;
      if (!b) {
        const v = await fetchKeyBundle().catch(() => null);
        b = v ? parseKeyBundle(v) : null;
      }
      if (!b) throw new Error('No journal key found in this Google account (neither on Drive nor in the key vault).');
      setBundle(b);
      setStep('secret');
    } catch (e) {
      setErr(errText(e));
      setStep('signin');
    }
  };

  const pull = async (key: Uint8Array, b: KeyBundle) => {
    setStep('pulling');
    await startSession(key);
    const r = await syncNow(key, b, (done, total) => setProgress(`Decrypting ${done} of ${total}…`));
    if (r.failed) setProgress(`${r.failed} entries could not be read.`);
  };

  const open = async () => {
    if (!bundle) return;
    setErr(null);
    setStep('working');
    await new Promise((r) => setTimeout(r, 50));
    try {
      const key = await unlockWithSecret(bundle, secret.trim(), mode);
      setSecret('');
      setDk(key);
      if (local && (await hasJournalKey())) {
        await rearmBiometric(key);
        if (await hasPin()) return onDone(key);
        return setStep('pin');
      }
      await storeJournalKey(key, bundle); // fingerprint prompt
      setStep('pin');
    } catch (e) {
      setErr(isCryptoError(e) ? (CRYPTO_MESSAGES[e.code] ?? e.message) : errText(e));
      setStep('secret');
    }
  };

  const pinChosen = async (pin: string) => {
    if (!dk || !bundle) return;
    try {
      await setPin(dk, pin);
      if (!local) await pull(dk, bundle);
      onDone(dk);
    } catch (e) {
      setErr(errText(e));
      // The key is stored by now; whatever failed (usually the download) can be retried from Settings.
      onDone(dk);
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>{local ? 'Unlock with passphrase' : 'Restore journal'}</Text>

      {step === 'signin' && (
        <View style={{ marginTop: 16 }}>
          <Text style={s.body}>Sign in with the Google account that holds your journal backup.</Text>
          {err ? <Text style={[s.mute, { color: c.red, marginTop: 8 }]}>{err}</Text> : null}
          <Pressable style={[s.btn, { marginTop: 20 }]} onPress={findBundle}>
            <Text style={s.btnText}>Sign in with Google</Text>
          </Pressable>
        </View>
      )}

      {step === 'secret' && (
        <View style={{ marginTop: 16 }}>
          <View style={{ flexDirection: 'row', marginBottom: 12 }}>
            {(['passphrase', 'recovery'] as const).map((m) => (
              <Pressable key={m} onPress={() => setMode(m)} style={[s.ghost, { flex: 1, marginRight: m === 'passphrase' ? 8 : 0, borderColor: mode === m ? c.text : c.glowDim }]}>
                <Text style={s.ghostText}>{m === 'passphrase' ? 'Passphrase' : 'Recovery code'}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            style={s.input}
            value={secret}
            onChangeText={setSecret}
            secureTextEntry={mode === 'passphrase'}
            autoCapitalize={mode === 'recovery' ? 'characters' : 'none'}
            autoCorrect={false}
            placeholder={mode === 'passphrase' ? 'Passphrase' : 'XXXX-XXXX-…'}
            placeholderTextColor={c.mute}
            onSubmitEditing={open}
          />
          {err ? <Text style={[s.mute, { color: c.red, marginTop: 8 }]}>{err}</Text> : null}
          <Pressable style={[s.btn, { marginTop: 14 }]} onPress={open}>
            <Text style={s.btnText}>Unlock</Text>
          </Pressable>
        </View>
      )}

      {(step === 'working' || step === 'pulling') && (
        <View style={{ marginTop: 40, alignItems: 'center' }}>
          <ActivityIndicator color={c.text} />
          <Text style={[s.mute, { marginTop: 12, textAlign: 'center' }]}>
            {step === 'pulling' ? progress || 'Downloading your journal…' : 'Working… a passphrase check can take up to a minute.'}
          </Text>
        </View>
      )}

      {step === 'pin' && (
        <View style={{ marginTop: 16 }}>
          <PinSetup onPin={pinChosen} />
          {err ? <Text style={[s.mute, { color: c.red, marginTop: 8 }]}>{err}</Text> : null}
        </View>
      )}

      {(step === 'signin' || step === 'secret') && (
        <Pressable style={{ marginTop: 24, alignItems: 'center' }} onPress={onBack}>
          <Text style={[s.mute, { textDecorationLine: 'underline' }]}>Back</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}
