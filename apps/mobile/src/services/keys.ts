import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';

const DB_KEY = 'journal_db_key_v1';

/**
 * The journal key lives in the Android Keystore and needs a strong biometric
 * to read. Enrolling a new fingerprint invalidates it (Keystore behaviour),
 * after which the key must be restored with the passphrase (Drive slice).
 */
const opts: SecureStore.SecureStoreOptions = {
  requireAuthentication: true,
  authenticationPrompt: 'Unlock your journal',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export type UnlockResult =
  | { ok: true; key: string; created: boolean }
  | { ok: false; reason: 'no-biometric' | 'cancelled' | 'key-invalidated' | 'error'; message?: string };

export async function biometricReady(): Promise<boolean> {
  const [hw, enrolled, levels] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
    LocalAuthentication.supportedAuthenticationTypesAsync(),
  ]);
  return hw && enrolled && levels.length > 0;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Read the key behind a biometric prompt, creating it on first run. */
export async function unlock(): Promise<UnlockResult> {
  if (!(await biometricReady())) return { ok: false, reason: 'no-biometric' };
  try {
    const existing = await SecureStore.getItemAsync(DB_KEY, opts);
    if (existing) return { ok: true, key: existing, created: false };
    const key = hex(Crypto.getRandomBytes(32));
    await SecureStore.setItemAsync(DB_KEY, key, opts);
    return { ok: true, key, created: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/cancel/i.test(msg)) return { ok: false, reason: 'cancelled', message: msg };
    if (/invalidat|permanently/i.test(msg)) return { ok: false, reason: 'key-invalidated', message: msg };
    return { ok: false, reason: 'error', message: msg };
  }
}
