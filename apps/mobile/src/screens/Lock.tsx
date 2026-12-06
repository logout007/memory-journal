import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { BIOMETRIC_TRIES_BEFORE_PIN, MAX_PIN_TRIES, deviceLooksRooted, hasPin, rearmBiometric, unlockWithBiometric, unlockWithPinCode } from '../services/vault';
import { backupOn } from '../services/sync';
import { c, s } from '../ui/theme';
import { Heading, HudButton, HudInput, Label, Panel, Screen } from '../ui/hud';
import { Fingerprint } from '../ui/Fingerprint';
import { PinSquares } from '../ui/PinSquares';

const MESSAGES: Record<string, string> = {
  'no-biometric': 'No fingerprint or face unlock is set up on this phone. Use your PIN, or add a fingerprint in Android settings.',
  cancelled: 'Cancelled. Tap to try again.',
  'key-invalidated': 'A new fingerprint was added, so Android wiped the fingerprint key. Use your PIN or passphrase once to set it up again.',
  missing: 'The fingerprint key is missing. Use your PIN or passphrase.',
  error: 'Could not unlock.',
};

/**
 * Biometric is tried first. The PIN link is offered whenever a PIN is set, the passphrase link always; the real
 * limits are the vault's try counter and the wipe after 10 wrong PINs, not this screen.
 */
export function Lock({ onUnlocked, onRestore }: { onUnlocked: (dk: Uint8Array) => void; onRestore: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [pinMode, setPinMode] = useState(false);
  const [pinAvailable, setPinAvailable] = useState(false);
  const [pin, setPin] = useState('');
  const [rooted, setRooted] = useState(false);
  const [backup, setBackup] = useState<boolean | null>(null);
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
    // Only a non-secret on/off flag is knowable while locked (the DB is closed).
    backupOn().then(setBackup).catch(() => {});
    bio();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen style={{ justifyContent: 'center', alignItems: 'center' }}>
      <Heading>Vault locked</Heading>
      <Label style={{ marginTop: 6 }}>AES-256 · KEY SEALED</Label>
      {rooted ? (
        <Text style={[s.mute, { color: c.red, textAlign: 'center', marginTop: 10, maxWidth: 300 }]}>
          This phone looks rooted. Other apps may be able to read memory or storage.
        </Text>
      ) : null}

      <Pressable onPress={bio} disabled={busy} style={{ marginTop: 28, marginBottom: 12 }} accessibilityRole="button" accessibilityLabel="Use fingerprint">
        <Fingerprint scanning={busy && !pinMode} />
      </Pressable>
      <Text style={[s.mute, { textAlign: 'center', maxWidth: 300, minHeight: 36, color: msg ? c.text : c.mute }]}>
        {msg ?? 'Your fingerprint opens the key that decrypts everything.'}
      </Text>

      {pinAvailable ? (
        <View style={{ width: 280, marginTop: 20 }}>
          <PinSquares length={pin.length} filled={pin.length} />
          {pinMode ? (
            <>
              <HudInput
                style={{ textAlign: 'center', letterSpacing: 6, marginTop: 14 }}
                value={pin}
                onChangeText={(t) => setPin(t.replace(/\D/g, '').slice(0, 12))}
                keyboardType="number-pad"
                secureTextEntry
                placeholder="PIN"
                onSubmitEditing={tryPin}
                editable={!busy}
              />
              <View style={{ marginTop: 10 }}>
                <HudButton title={busy ? 'Checking…' : 'Unlock with PIN'} onPress={tryPin} disabled={busy || pin.length < 6} />
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', marginTop: 22, opacity: busy ? 0.5 : 1 }}>
        {pinMode ? (
          <>
            <Pressable onPress={bio} disabled={busy} hitSlop={10}>
              <Label style={{ color: c.glow }}>Fingerprint</Label>
            </Pressable>
            <Label style={{ marginHorizontal: 8 }}>·</Label>
          </>
        ) : null}
        {pinAvailable && !pinMode ? (
          <Pressable onPress={() => setPinMode(true)} hitSlop={10}>
            <Label style={{ color: c.glow }}>Use PIN</Label>
          </Pressable>
        ) : null}
        {pinAvailable && !pinMode ? <Label style={{ marginHorizontal: 8 }}>·</Label> : null}
        <Pressable onPress={onRestore} hitSlop={10}>
          <Label style={{ color: c.glow }}>Use passphrase</Label>
        </Pressable>
      </View>

      {backup !== null ? (
        <Panel label="Status" style={{ marginTop: 28, width: 280 }}>
          <Label style={{ color: backup ? c.glow : c.mute }}>Backup · {backup ? 'on' : 'off'}</Label>
        </Panel>
      ) : null}
    </Screen>
  );
}
