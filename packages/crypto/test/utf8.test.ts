import { describe, expect, it } from 'vitest';
import { decodeUtf8 } from '../src/encoding.ts';
import { CryptoError } from '../src/errors.ts';

// The fallback decoder (used on Hermes without TextDecoder) must agree with TextDecoder({ fatal: true }).
const ref = new TextDecoder('utf-8', { fatal: true });
const same = (b: Uint8Array) => {
  let want: string | Error;
  try { want = ref.decode(b); } catch (e) { want = e as Error; }
  if (typeof want === 'string') expect(decodeUtf8(b)).toBe(want);
  else expect(() => decodeUtf8(b)).toThrow(CryptoError);
};

describe('fallback UTF-8 decoder', () => {
  it('decodes text the same as TextDecoder', () => {
    for (const s of ['', 'hello', 'Café', 'মিষ্টি দই', '😀 emoji', '\u0000x']) same(new TextEncoder().encode(s));
  });
  it('rejects what TextDecoder rejects', () => {
    for (const b of [[0x80], [0xc0, 0x80], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xe2, 0x82], [0xff]]) same(new Uint8Array(b));
  });
  it('agrees on 2000 random byte strings', () => {
    let x = 12345;
    for (let n = 0; n < 2000; n++) {
      const b = new Uint8Array(1 + (n % 9));
      for (let i = 0; i < b.length; i++) b[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 24;
      same(b);
    }
  });
});
