import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { MIN_PASSPHRASE_CHARS, checkPassphrase, checkPin, isCryptoError } from '@memory-journal/crypto';
import { createJournalKey, setPin, storeJournalKey, type NewKey } from '../services/vault';
import { c, font, s } from '../ui/theme';
import { Heading, HudButton, HudInput, Panel, Screen } from '../ui/hud';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Choose a 6–12 digit PIN, twice. Shared by first-run setup and restore. */
export function PinSetup({ onPin, busy }: { onPin: (pin: string) => void; busy?: boolean }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const go = () => {
    try {
      checkPin(a);
    } catch (e) {
      return setErr(isCryptoError(e) ? e.message : errText(e));
    }
    if (a !== b) return setErr('The two PINs differ.');
    onPin(a);
  };
  const digits = (t: string) => t.replace(/\D/g, '').slice(0, 12);
  return (
    <View>
      <Text style={s.h2}>Pick a backup PIN</Text>
      <Text style={[s.mute, { marginVertical: 8 }]}>
        For when the fingerprint won't work. It stays on this phone only and is erased after 10 wrong tries.
      </Text>
      <HudInput value={a} onChangeText={(t) => setA(digits(t))} keyboardType="number-pad" secureTextEntry placeholder="PIN (6–12 digits)" />
      <HudInput style={{ marginTop: 8 }} value={b} onChangeText={(t) => setB(digits(t))} keyboardType="number-pad" secureTextEntry placeholder="Same PIN again" />
      {err ? <Text style={[s.mute, { color: c.red, marginTop: 8 }]}>{err}</Text> : null}
      <View style={{ marginTop: 14 }}>
        <HudButton title={busy ? 'Saving…' : 'Set PIN'} onPress={go} disabled={busy} />
      </View>
    </View>
  );
}

type Step = 'welcome' | 'passphrase' | 'working' | 'recovery' | 'pin' | 'saving';

/**
 * First run: make the journal key.
 * Passphrase → (Argon2id, slow) → recovery code shown once → PIN → fingerprint.
 */
export function Setup({ onDone, onRestore }: { onDone: (dk: Uint8Array) => Promise<void> | void; onRestore: () => void }) {
  const [step, setStep] = useState<Step>('welcome');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState<NewKey | null>(null);
  const [wrote, setWrote] = useState(false);

  const makeKey = async () => {
    setErr(null);
    try {
      checkPassphrase(p1);
    } catch (e) {
      return setErr(isCryptoError(e) ? e.message : errText(e));
    }
    if (p1 !== p2) return setErr('The two passphrases differ.');
    setStep('working');
    // Let the spinner paint before Argon2id blocks the JS thread.
    await new Promise((r) => setTimeout(r, 50));
    try {
      setKey(await createJournalKey(p1));
      setP1('');
      setP2('');
      setStep('recovery');
    } catch (e) {
      setErr(errText(e));
      setStep('passphrase');
    }
  };

  const finish = async (pin: string) => {
    if (!key) return;
    setStep('saving');
    setErr(null);
    try {
      await setPin(key.dk, pin);
      await storeJournalKey(key.dk, key.bundle);
      await onDone(key.dk);
    } catch (e) {
      setErr(`${errText(e)} Try again.`);
      setStep('pin');
    }
  };

  return (
    <Screen>
    <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Heading style={{ fontSize: 22 }}>Memory Journal</Heading>

      {step === 'welcome' && (
        <View style={{ marginTop: 16 }}>
          <Text style={s.body}>Everything you say stays encrypted on this phone. The backup on Google Drive is encrypted too, with a key only you hold.</Text>
          <View style={{ marginTop: 24 }}>
            <HudButton title="Start a new journal" onPress={() => setStep('passphrase')} />
          </View>
          <View style={{ marginTop: 12 }}>
            <HudButton kind="line" title="Restore from Google Drive" onPress={onRestore} />
          </View>
        </View>
      )}

      {step === 'passphrase' && (
        <View style={{ marginTop: 16 }}>
          <Text style={s.h2}>Choose a passphrase</Text>
          <Text style={[s.mute, { marginVertical: 8 }]}>
            At least {MIN_PASSPHRASE_CHARS} characters; a few random words is best. You'll need it on the website and on a new phone. Nobody can reset it,
            not even the server.
          </Text>
          <HudInput value={p1} onChangeText={setP1} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Passphrase" />
          <HudInput style={{ marginTop: 8 }} value={p2} onChangeText={setP2} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Same passphrase again" />
          {err ? <Text style={[s.mute, { color: c.red, marginTop: 8 }]}>{err}</Text> : null}
          <View style={{ marginTop: 14 }}>
            <HudButton title="Create key" onPress={makeKey} />
          </View>
        </View>
      )}

      {step === 'working' && (
        <View style={{ marginTop: 40, alignItems: 'center' }}>
          <ActivityIndicator color={c.glow} />
          <Text style={[s.mute, { marginTop: 12, textAlign: 'center' }]}>Hardening your passphrase. This is slow on purpose and can take up to a minute.</Text>
        </View>
      )}

      {step === 'recovery' && key && (
        <View style={{ marginTop: 16 }}>
          <Text style={s.h2}>Your recovery code</Text>
          <Text style={[s.mute, { marginVertical: 8 }]}>
            Write it on paper and keep it somewhere safe. It opens the journal if you forget the passphrase. It is shown only this once.
          </Text>
          <Panel label="Recovery code" style={{ marginVertical: 8 }}>
            <Text selectable={false} style={{ color: c.text, fontSize: 20, fontFamily: font.regular, fontWeight: 'normal', letterSpacing: 1, lineHeight: 32, textAlign: 'center' }}>
              {key.recovery.code}
            </Text>
          </Panel>
          <Pressable style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }} onPress={() => setWrote(!wrote)}>
            <View style={{ width: 22, height: 22, borderRadius: 2, borderWidth: 2, borderColor: c.glow, backgroundColor: wrote ? c.glow : 'transparent', marginRight: 10 }} />
            <Text style={s.body}>I wrote it down</Text>
          </Pressable>
          <View style={{ marginTop: 16 }}>
            <HudButton title="Continue" onPress={() => setStep('pin')} disabled={!wrote} />
          </View>
        </View>
      )}

      {(step === 'pin' || step === 'saving') && (
        <View style={{ marginTop: 16 }}>
          <PinSetup onPin={finish} busy={step === 'saving'} />
          {err ? <Text style={[s.mute, { color: c.red, marginTop: 8 }]}>{err}</Text> : null}
          {step === 'saving' ? <Text style={[s.mute, { marginTop: 8 }]}>Then confirm with your fingerprint.</Text> : null}
        </View>
      )}
    </ScrollView>
    </Screen>
  );
}
