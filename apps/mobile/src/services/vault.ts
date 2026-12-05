import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Device from 'expo-device';
import { File, Paths } from 'expo-file-system';
import {
  createKeyBundle,
  createPinSlot,
  dataKeyFromHex,
  dataKeyToHex,
  deriveDbKey,
  generateDataKey,
  generateRecoveryCode,
  isCryptoError,
  keyIdOf,
  parseKeyBundle,
  toHex,
  unlockWithPassphrase,
  unlockWithPin,
  unlockWithRecoveryCode,
  type KeyBundle,
  type RecoveryCode,
} from '@memory-journal/crypto';

/**
 * Where the journal's data key (DK) lives on the phone:
 *
 * - `DK_ITEM`: DK in the Android Keystore, readable only after a strong biometric.
 *   Enrolling a new fingerprint invalidates it (Keystore behaviour).
 * - `PIN_ITEM`: a PIN slot (DK wrapped with Argon2id(PIN)), stored in the Keystore
 *   without the biometric gate. Wiped after MAX_PIN_TRIES wrong PINs.
 * - `key.json`: the key bundle (passphrase + recovery slots). Same file as on Drive;
 *   it lets a phone whose biometric key was invalidated recover offline.
 *
 * The SQLCipher key is derived from DK (SPEC §2), so any of these reopens the database.
 */
const DK_ITEM = 'mj_dk_v2';
const PIN_ITEM = 'mj_pin_slot_v1';
const PIN_FAILS = 'mj_pin_fails';
const KEY_ID = 'mj_key_id';

export const MAX_PIN_TRIES = 10;
/** Show "Use PIN" after this many failed or cancelled fingerprint prompts. */
export const BIOMETRIC_TRIES_BEFORE_PIN = 3;

const bio: SecureStore.SecureStoreOptions = {
  requireAuthentication: true,
  authenticationPrompt: 'Unlock your journal',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const plain: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const bundleFile = () => new File(Paths.document, 'key.json');

export const dbKeyHex = (dk: Uint8Array) => toHex(deriveDbKey(dk));

export async function biometricReady(): Promise<boolean> {
  const [hw, enrolled, levels] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
    LocalAuthentication.supportedAuthenticationTypesAsync(),
  ]);
  return hw && enrolled && levels.length > 0;
}

/** True once a journal key has been created or restored on this phone. */
export async function hasJournalKey(): Promise<boolean> {
  return !!(await SecureStore.getItemAsync(KEY_ID, plain)) && bundleFile().exists;
}

export function localBundle(): KeyBundle | null {
  const f = bundleFile();
  if (!f.exists) return null;
  try {
    return parseKeyBundle(f.textSync());
  } catch {
    return null;
  }
}

/** Root/jailbreak heuristics. A stand-in until Play Integrity is wired up (needs a Play Console app). */
export async function deviceLooksRooted(): Promise<boolean> {
  try {
    return await Device.isRootedExperimentalAsync();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ setup

export interface NewKey {
  dk: Uint8Array;
  bundle: KeyBundle;
  recovery: RecoveryCode;
}

/** New DK, wrapped with the passphrase (Argon2id, default cost) and a fresh recovery code. Slow on purpose. */
export async function createJournalKey(passphrase: string): Promise<NewKey> {
  const dk = generateDataKey();
  const recovery = generateRecoveryCode();
  const bundle = await createKeyBundle(dk, passphrase, { recovery });
  return { dk, bundle, recovery };
}

/** Store DK behind the biometric, plus the key bundle. Prompts for the fingerprint. */
export async function storeJournalKey(dk: Uint8Array, bundle: KeyBundle): Promise<void> {
  if (bundle.key_id !== keyIdOf(dk)) throw new Error('Key bundle does not match the key');
  await SecureStore.setItemAsync(DK_ITEM, dataKeyToHex(dk), bio);
  saveBundle(bundle);
  await SecureStore.setItemAsync(KEY_ID, bundle.key_id, plain);
}

export function saveBundle(bundle: KeyBundle) {
  const f = bundleFile();
  if (!f.exists) f.create();
  f.writeSync(JSON.stringify(bundle));
}

export async function setPin(dk: Uint8Array, pin: string): Promise<void> {
  const slot = await createPinSlot(dk, pin);
  await SecureStore.setItemAsync(PIN_ITEM, JSON.stringify(slot), plain);
  await SecureStore.setItemAsync(PIN_FAILS, '0', plain);
}

export async function hasPin(): Promise<boolean> {
  return !!(await SecureStore.getItemAsync(PIN_ITEM, plain));
}

// ------------------------------------------------------------------ unlock

export type UnlockResult =
  | { ok: true; dk: Uint8Array }
  | { ok: false; reason: 'no-biometric' | 'cancelled' | 'key-invalidated' | 'missing' | 'error'; message?: string };

/** Read DK behind the biometric prompt. */
export async function unlockWithBiometric(): Promise<UnlockResult> {
  if (!(await biometricReady())) return { ok: false, reason: 'no-biometric' };
  try {
    const hex = await SecureStore.getItemAsync(DK_ITEM, bio);
    if (!hex) return { ok: false, reason: 'missing' };
    return { ok: true, dk: dataKeyFromHex(hex) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/cancel/i.test(msg)) return { ok: false, reason: 'cancelled', message: msg };
    if (/invalidat|permanently|KeyPermanentlyInvalidated/i.test(msg)) return { ok: false, reason: 'key-invalidated', message: msg };
    return { ok: false, reason: 'error', message: msg };
  }
}

export type PinResult = { ok: true; dk: Uint8Array } | { ok: false; reason: 'wrong'; left: number } | { ok: false; reason: 'wiped' | 'no-pin' | 'weak' };

/**
 * Unwrap DK with the PIN. The try counter is written *before* the slow Argon2id
 * runs, so killing the app mid-check still spends a try. At MAX_PIN_TRIES the slot
 * is deleted and only the fingerprint, passphrase or recovery code can unlock.
 */
export async function unlockWithPinCode(pin: string): Promise<PinResult> {
  const slot = await SecureStore.getItemAsync(PIN_ITEM, plain);
  if (!slot) return { ok: false, reason: 'no-pin' };
  const fails = Number((await SecureStore.getItemAsync(PIN_FAILS, plain)) ?? 0) || 0;
  if (fails >= MAX_PIN_TRIES) {
    await wipePin();
    return { ok: false, reason: 'wiped' };
  }
  await SecureStore.setItemAsync(PIN_FAILS, String(fails + 1), plain);
  try {
    const dk = await unlockWithPin(slot, pin);
    await SecureStore.setItemAsync(PIN_FAILS, '0', plain);
    return { ok: true, dk };
  } catch (e) {
    if (isCryptoError(e, 'weak-pin')) {
      await SecureStore.setItemAsync(PIN_FAILS, String(fails), plain); // malformed input, not a guess
      return { ok: false, reason: 'weak' };
    }
    if (fails + 1 >= MAX_PIN_TRIES) {
      await wipePin();
      return { ok: false, reason: 'wiped' };
    }
    return { ok: false, reason: 'wrong', left: MAX_PIN_TRIES - fails - 1 };
  }
}

export async function wipePin(): Promise<void> {
  await SecureStore.deleteItemAsync(PIN_ITEM, plain);
  await SecureStore.deleteItemAsync(PIN_FAILS, plain);
}

/** Passphrase or recovery code → DK. Throws CryptoError ('wrong-passphrase', 'bad-recovery-code', ...). */
export async function unlockWithSecret(bundle: KeyBundle, secret: string, mode: 'passphrase' | 'recovery'): Promise<Uint8Array> {
  return mode === 'passphrase' ? unlockWithPassphrase(bundle, secret) : unlockWithRecoveryCode(bundle, secret);
}

/** After a passphrase/recovery/PIN unlock: put DK back behind the (possibly new) fingerprint. */
export async function rearmBiometric(dk: Uint8Array): Promise<boolean> {
  try {
    await SecureStore.deleteItemAsync(DK_ITEM, bio).catch(() => {});
    await SecureStore.setItemAsync(DK_ITEM, dataKeyToHex(dk), bio);
    return true;
  } catch {
    return false;
  }
}
