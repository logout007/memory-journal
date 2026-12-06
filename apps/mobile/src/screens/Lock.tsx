import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { BlurMask, Canvas, Circle } from '@shopify/react-native-skia';
import { BIOMETRIC_TRIES_BEFORE_PIN, MAX_PIN_TRIES, deviceLooksRooted, hasPin, rearmBiometric, unlockWithBiometric, unlockWithPinCode } from '../services/vault';
import { c, s } from '../ui/theme';

const MESSAGES: Record<string, string> = {
  'no-biometric': 'No fingerprint or face unlock is set up on this phone. Use your PIN, or add a fingerprint in Android settings.',
  cancelled: 'Cancelled. Tap to try again.',
  'key-invalidated': 'A new fingerprint was added, so Android wiped the fingerprint key. Use your PIN or passphrase once to set it up again.',
  missing: 'The fingerprint key is missing. Use your PIN or passphrase.',
  error: 'Could not unlock.',
};

/**
 * Fingerprint first. After a few failures (or when Android has wiped the
 * fingerprint key) the PIN becomes available; the passphrase/recovery path
 * is always one tap away.
 */
export function Lock({ onUnlocked, onRestore }: { onUnlocked: (dk: Uint8Array) => void; onRestore: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [pinMode, setPinMode] = useState(false);
  const [pinAvailable, setPinAvailable] = useState(false);
  const [pin, setPin] = useState('');
  const [rooted, setRooted] = useState(false);
  const needRearm = useRef(false);

  const bio = async () => {
    setBusy(true);
    const r = await unlockWithBiometric();
    setBusy(false);
    if (r.ok) return onUnlocked(r.dk);
    const n = fails + 1;
    setFails(n);
    setMsg(MESSAGES[r.reason] + (r.reason === 'error' && r.message ? ` ${r.message}` : ''));
    if (r.reason === 'key-invalidated' || r.reason === 'missing' || r.reason === 'no-biometric') {
      needRearm.current = r.reason !== 'no-biometric';
      setPinMode(true);
    } else if (n >= BIOMETRIC_TRIES_BEFORE_PIN) setPinMode(true);
  };

  const tryPin = async () => {
    setBusy(true);
    setMsg('Checking…');
    const r = await unlockWithPinCode(pin);
    setBusy(false);
    setPin('');
    if (r.ok) {
      if (needRearm.current) await rearmBiometric(r.dk);
      return onUnlocked(r.dk);
    }
    if (r.reason === 'wrong') setMsg(`Wrong PIN. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left before the PIN is erased.`);
    else if (r.reason === 'weak') setMsg('A PIN is 6 to 12 digits.');
    else {
      setPinAvailable(false);
      setMsg(`The PIN was erased after ${MAX_PIN_TRIES} wrong tries. Use the fingerprint, or your passphrase or recovery code.`);
    }
  };

  useEffect(() => {
    hasPin().then(setPinAvailable);
    deviceLooksRooted().then(setRooted);
    bio();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={[s.screen, { justifyContent: 'center', alignItems: 'center' }]}>
      <View style={{ width: 84, height: 84, borderRadius: 42, borderWidth: 3, borderColor: c.red, marginBottom: 24 }} />
      {/* TEMP (Task 1): Skia build gate, removed in Task 4 */}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, position: 'absolute', top: 60 }}>
        <Canvas style={{ width: 40, height: 40 }}>
          <Circle cx={20} cy={20} r={10} color="#ff5a4a">
            <BlurMask blur={6} style="solid" />
          </Circle>
        </Canvas>
        <Text style={s.mute}>SKIA OK</Text>
      </View>
      <Text style={s.h1}>Unlock journal</Text>
      {rooted ? (
        <Text style={[s.mute, { color: c.red, textAlign: 'center', marginTop: 8, maxWidth: 300 }]}>
          This phone looks rooted. Other apps may be able to read memory or storage.
        </Text>
      ) : null}
      <Text style={[s.mute, { textAlign: 'center', marginTop: 8, maxWidth: 300 }]}>{msg ?? 'Your fingerprint opens the key that decrypts everything.'}</Text>

      {pinMode && pinAvailable ? (
        <View style={{ width: 240, marginTop: 20 }}>
          <TextInput
            style={[s.input, { textAlign: 'center', letterSpacing: 6 }]}
            value={pin}
            onChangeText={(t) => setPin(t.replace(/\D/g, '').slice(0, 12))}
            keyboardType="number-pad"
            secureTextEntry
            placeholder="PIN"
            placeholderTextColor={c.mute}
            onSubmitEditing={tryPin}
            editable={!busy}
          />
          <Pressable style={[s.btn, { marginTop: 10, opacity: busy || pin.length < 6 ? 0.5 : 1 }]} onPress={tryPin} disabled={busy || pin.length < 6}>
            <Text style={s.btnText}>{busy ? 'Checking…' : 'Unlock with PIN'}</Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable style={[pinMode ? s.ghost : s.btn, { marginTop: 14, minWidth: 240, opacity: busy ? 0.5 : 1 }]} onPress={bio} disabled={busy}>
        <Text style={pinMode ? s.ghostText : s.btnText}>{busy && !pinMode ? 'Waiting…' : 'Use fingerprint'}</Text>
      </Pressable>
      {pinMode ? (
        <Pressable style={{ marginTop: 18 }} onPress={onRestore}>
          <Text style={[s.mute, { textDecorationLine: 'underline' }]}>Use passphrase or recovery code</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
