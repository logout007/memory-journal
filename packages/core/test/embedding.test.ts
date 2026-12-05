/**
 * Checks our tokenizer + mean pooling against Transformers.js on the real
 * pinned MiniLM model. Downloads ~23 MB once (cached). Set OFFLINE=1 to skip.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { AutoTokenizer, env, pipeline } from '@huggingface/transformers';
import * as ort from 'onnxruntime-node';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODEL, MODEL_URL, VOCAB_URL, WordPieceTokenizer, dot, meanPool } from '../src/index.ts';

const offline = !!process.env.OFFLINE;
const cache = join(import.meta.dirname, '..', 'node_modules', '.cache', 'minilm');
env.cacheDir = cache;

async function cached(url: string, name: string): Promise<Uint8Array> {
  const p = join(cache, name);
  if (!existsSync(p)) {
    mkdirSync(cache, { recursive: true });
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    writeFileSync(p, new Uint8Array(await r.arrayBuffer()));
  }
  return new Uint8Array(readFileSync(p));
}

const TEXTS = [
  'When did I last eat biryani?',
  'Luchi, alur dom and some mishti doi. Café au lait — naïve résumé!',
  'Met Ammu & Sid at the café; shipped the auth-fix (v2.3) at 10:30pm.',
  'মিষ্টি দই খেয়েছি 今天很好 😀 emoji',
  "don't   tabs\tand\nnewlines... ok?!",
  'x'.repeat(150) + ' supercalifragilisticexpialidocious',
  Array.from({ length: 400 }, (_, i) => `word${i}`).join(' '), // longer than 256 tokens
];

describe.skipIf(offline)('MiniLM embedding matches Transformers.js', () => {
  let ours: WordPieceTokenizer;
  let session: ort.InferenceSession;

  beforeAll(async () => {
    ours = new WordPieceTokenizer(new TextDecoder().decode(await cached(VOCAB_URL, 'vocab.txt')));
    session = await ort.InferenceSession.create(await cached(MODEL_URL, 'model_quantized.onnx'));
  }, 180_000);

  it('tokenizes like the reference tokenizer', async () => {
    const ref = await AutoTokenizer.from_pretrained(MODEL.id, { revision: MODEL.revision });
    for (const t of TEXTS) {
      // Full reference tokenization, truncated the sentence-transformers way: 255 tokens then [SEP].
      // (Transformers.js's own truncation drops [SEP], which sentence-transformers does not.)
      const full = Array.from(ref(t).input_ids.data as BigInt64Array, Number);
      const want = full.length > MODEL.maxTokens ? [...full.slice(0, MODEL.maxTokens - 1), ours.sep] : full;
      expect(ours.encode(t).inputIds, t.slice(0, 40)).toEqual(want);
    }
  }, 180_000);

  it('produces the same sentence vectors', async () => {
    const extract = await pipeline('feature-extraction', MODEL.id, { revision: MODEL.revision, dtype: 'q8' });
    // The pipeline truncates at 512 tokens, the model at 256, so only texts under 256 tokens compare.
    for (const t of TEXTS.filter((x) => ours.encode(x).inputIds.length < MODEL.maxTokens)) {
      const want = (await extract(t, { pooling: 'mean', normalize: true })).data as Float32Array;
      const enc = ours.encode(t);
      const n = enc.inputIds.length;
      const big = (xs: number[]) => new ort.Tensor('int64', BigInt64Array.from(xs.map(BigInt)), [1, n]);
      const out = await session.run({ input_ids: big(enc.inputIds), attention_mask: big(enc.attentionMask), token_type_ids: big(enc.inputIds.map(() => 0)) });
      const hidden = out.last_hidden_state!.data as Float32Array;
      const got = meanPool(hidden, n, MODEL.dims, enc.attentionMask);
      expect(got).toHaveLength(MODEL.dims);
      expect(dot(got, want), t.slice(0, 40)).toBeGreaterThan(0.9999);
    }
  }, 180_000);

  it('ranks related sentences above unrelated ones', async () => {
    const embed = async (t: string) => {
      const enc = ours.encode(t);
      const n = enc.inputIds.length;
      const big = (xs: number[]) => new ort.Tensor('int64', BigInt64Array.from(xs.map(BigInt)), [1, n]);
      const out = await session.run({ input_ids: big(enc.inputIds), attention_mask: big(enc.attentionMask), token_type_ids: big(enc.inputIds.map(() => 0)) });
      return meanPool(out.last_hidden_state!.data as Float32Array, n, MODEL.dims, enc.attentionMask);
    };
    const q = await embed('what rice dishes did I have');
    expect(dot(q, await embed('chicken biryani and raita'))).toBeGreaterThan(dot(q, await embed('shipped the auth fix at work')));
  }, 60_000);
});
