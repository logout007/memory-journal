/** Vector helpers shared by the phone and the website. Vectors are unit-length Float32Array. */

/**
 * Mean-pool the model's last hidden state over real tokens, then L2-normalise
 * (what sentence-transformers does for all-MiniLM-L6-v2).
 * `hidden` is [seqLen × dims] row-major for one input.
 */
export function meanPool(hidden: ArrayLike<number>, seqLen: number, dims: number, mask: ArrayLike<number>): Float32Array {
  const out = new Float32Array(dims);
  let n = 0;
  for (let t = 0; t < seqLen; t++) {
    if (!mask[t]) continue;
    n++;
    const row = t * dims;
    for (let d = 0; d < dims; d++) out[d]! += hidden[row + d]!;
  }
  if (n > 0) for (let d = 0; d < dims; d++) out[d]! /= n;
  return normalize(out);
}

export function normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const len = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) v[i]! /= len;
  return v;
}

/** Dot product; equals cosine similarity for unit vectors. */
export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}

/** Little-endian float32 bytes, for SQLite blobs and the encrypted browser cache. */
export function vectorToBytes(v: Float32Array): Uint8Array {
  const out = new Uint8Array(v.length * 4);
  const dv = new DataView(out.buffer);
  v.forEach((x, i) => dv.setFloat32(i * 4, x, true));
  return out;
}

export function vectorFromBytes(b: Uint8Array): Float32Array {
  if (b.length % 4) throw new Error('Vector bytes must be a multiple of 4');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = new Float32Array(b.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(i * 4, true);
  return out;
}
