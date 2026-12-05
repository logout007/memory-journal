import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import type { KeyBundle } from '@memory-journal/crypto';
import { config } from '../config';
import { idToken } from './google';

/**
 * The phone's use of apps/server: back up the key bundle to the key vault
 * (a second copy besides Drive). Sessions are short: sign in with a fresh
 * Google ID token, do the call, keep nothing.
 */
const DEVICE_ITEM = 'mj_device_id';

async function deviceId(): Promise<string> {
  let id = await SecureStore.getItemAsync(DEVICE_ITEM);
  if (!id) {
    id = `android-${Crypto.randomUUID()}`;
    await SecureStore.setItemAsync(DEVICE_ITEM, id);
  }
  return id;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call(path: string, init: { method: string; body?: unknown; token?: string }) {
  if (!config.apiUrl) throw new Error('EXPO_PUBLIC_API_URL is not set in this build');
  const res = await fetch(config.apiUrl + path, {
    method: init.method,
    headers: {
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`);
  return data;
}

async function session(): Promise<string> {
  const device = { id: await deviceId(), name: Device.modelName ?? 'Android phone', kind: 'android' };
  const r = await call('/api/auth/google', { method: 'POST', body: { idToken: await idToken(), device } });
  return r.access_token as string;
}

/** Store the key bundle in the server's key vault. A bundle for a different key is refused unless `replace`. */
export async function backupKeyBundle(bundle: KeyBundle, replace = false): Promise<void> {
  const token = await session();
  try {
    await call(`/api/keyvault${replace ? '?replace=yes' : ''}`, { method: 'PUT', body: { bundle }, token });
  } finally {
    await call('/api/auth/logout', { method: 'POST', body: {}, token }).catch(() => {});
  }
}

/** The key bundle from the vault, if any (used when Drive's copy is missing). */
export async function fetchKeyBundle(): Promise<unknown | null> {
  const token = await session();
  try {
    return (await call('/api/keyvault', { method: 'GET', token })).bundle;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  } finally {
    await call('/api/auth/logout', { method: 'POST', body: {}, token }).catch(() => {});
  }
}
