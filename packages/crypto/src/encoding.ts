import { fail } from './errors.ts';

// Hermes has TextEncoder but some versions lack TextDecoder, so decoding has a fallback.
const enc = new TextEncoder();
const dec = typeof TextDecoder === 'function' ? new TextDecoder('utf-8', { fatal: true }) : null;

export const utf8 = (s: string): Uint8Array => enc.encode(s);

export function fromUtf8(b: Uint8Array): string {
  if (!dec) return decodeUtf8(b);
  try {
    return dec.decode(b);
  } catch {
    return fail('bad-format', 'Not valid UTF-8');
  }
}

/** Strict UTF-8 decoder: rejects overlong forms, surrogates and truncation, like TextDecoder({fatal}). */
export function decodeUtf8(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const x = b[i++]!;
    let cp: number;
    let need: number;
    let min: number;
    if (x < 0x80) {
      s += String.fromCharCode(x);
      continue;
    } else if (x >= 0xc2 && x <= 0xdf) [cp, need, min] = [x & 0x1f, 1, 0x80];
    else if (x >= 0xe0 && x <= 0xef) [cp, need, min] = [x & 0x0f, 2, 0x800];
    else if (x >= 0xf0 && x <= 0xf4) [cp, need, min] = [x & 0x07, 3, 0x10000];
    else return fail('bad-format', 'Not valid UTF-8');
    for (let k = 0; k < need; k++) {
      const y = b[i++];
      if (y === undefined || (y & 0xc0) !== 0x80) return fail('bad-format', 'Not valid UTF-8');
      cp = (cp << 6) | (y & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return fail('bad-format', 'Not valid UTF-8');
    s += String.fromCodePoint(cp);
  }
  return s;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function toHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function fromHex(s: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(s)) fail('bad-format', 'Not hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_REV = new Map([...B64].map((ch, i) => [ch, i]));

/** base64url, no padding (SPEC §1). */
export function toB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((b.length - i) * 8) / 6));
    for (let j = 0; j < chars; j++) s += B64[(n >> (18 - 6 * j)) & 63];
  }
  return s;
}

export function fromB64(s: string): Uint8Array {
  if (typeof s !== 'string' || s.length % 4 === 1) fail('bad-format', 'Not base64url');
  const out = new Uint8Array(Math.floor((s.length * 6) / 8));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (const ch of s) {
    const v = B64_REV.get(ch);
    if (v === undefined) fail('bad-format', 'Not base64url');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  // Leftover bits must be zero, so each byte string has exactly one encoding.
  if (acc & ((1 << bits) - 1)) fail('bad-format', 'Not canonical base64url');
  return out;
}

/** Crockford base32 (no I, L, O, U). */
export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Encode exactly `bitCount` bits (a multiple of 5) from the start of `b`. */
export function toBase32(b: Uint8Array, bitCount: number): string {
  let s = '';
  for (let i = 0; i < bitCount; i += 5) {
    let v = 0;
    for (let j = 0; j < 5; j++) {
      const bit = i + j;
      v = (v << 1) | ((b[bit >> 3]! >> (7 - (bit & 7))) & 1);
    }
    s += CROCKFORD[v];
  }
  return s;
}

/** Decode Crockford base32 into ceil(chars*5/8) bytes. Returns null on a bad character. */
export function fromBase32(s: string): Uint8Array | null {
  const out = new Uint8Array(Math.ceil((s.length * 5) / 8));
  let bit = 0;
  for (const ch of s) {
    const v = CROCKFORD.indexOf(ch);
    if (v < 0) return null;
    for (let j = 4; j >= 0; j--, bit++) if ((v >> j) & 1) out[bit >> 3]! |= 0x80 >> (bit & 7);
  }
  return out;
}
