import * as Crypto from 'expo-crypto';

/**
 * @noble (used by @memory-journal/crypto) draws randomness from
 * globalThis.crypto.getRandomValues. Hermes doesn't ship it, so route it to
 * expo-crypto, which uses the OS secure random source.
 */
const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (typeof g.crypto?.getRandomValues !== 'function') {
  g.crypto = {
    ...(g.crypto ?? {}),
    getRandomValues: <T extends ArrayBufferView | null>(arr: T): T => {
      if (arr) Crypto.getRandomValues(arr as unknown as Uint8Array);
      return arr;
    },
  };
}
