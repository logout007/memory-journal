import { describe, expect, it } from 'vitest';
import { CryptoError, checkPin, createPinSlot, deriveDbKey, deriveFileKey, generateDataKey, keyIdOf, unlockWithPin, type PinSlot } from '../src/index.ts';

const weak = { kdf: { m: 256, t: 2, p: 1 }, unsafeAllowWeakKdf: true } as const;
const code = async (fn: () => unknown) => {
  try {
    await fn();
  } catch (e) {
    return (e as CryptoError).code;
  }
  return 'no error';
};

describe('PIN slot', async () => {
  const dk = generateDataKey();
  const slot = await createPinSlot(dk, '482915', weak);

  it('unlocks with the PIN, also from stored JSON', async () => {
    expect(await unlockWithPin(slot, '482915')).toEqual(dk);
    expect(await unlockWithPin(JSON.stringify(slot), '482915')).toEqual(dk);
    expect(slot.key_id).toBe(keyIdOf(dk));
  });
  it('refuses a wrong PIN', async () => {
    expect(await code(() => unlockWithPin(slot, '482916'))).toBe('wrong-pin');
  });
  it('refuses weak PINs', async () => {
    for (const p of ['12345', '111111', '123456', '987654', '12ab56', '']) expect(await code(() => checkPin(p))).toBe('weak-pin');
    checkPin('482915');
  });
  it('uses at least the minimum Argon2 cost by default', async () => {
    expect(await code(() => createPinSlot(dk, '482915', { kdf: { m: 256, t: 2, p: 1 } }))).toBe('kdf-limits');
  });
  it('fails closed when tampered', async () => {
    const other: PinSlot = { ...slot, key_id: '0000000000000000' };
    expect(await code(() => unlockWithPin(other, '482915'))).toBe('wrong-pin');
    expect(await code(() => unlockWithPin('{"kind":"pin","v":2}', '482915'))).toBe('unsupported-version');
  });
});

describe('DB key', () => {
  it('is stable per DK and separate from the file key', () => {
    const dk = generateDataKey();
    expect(deriveDbKey(dk)).toEqual(deriveDbKey(dk));
    expect(deriveDbKey(dk)).toHaveLength(32);
    expect(deriveDbKey(dk)).not.toEqual(deriveFileKey(dk));
    expect(deriveDbKey(dk)).not.toEqual(deriveDbKey(generateDataKey()));
  });
});
