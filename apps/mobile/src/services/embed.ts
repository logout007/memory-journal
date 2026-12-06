import type { InferenceSession } from 'onnxruntime-react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Network from 'expo-network';
import { fileHash } from '@memory-journal/crypto';
import { MODEL, MODEL_URL, VOCAB_URL, WordPieceTokenizer, meanPool } from '@memory-journal/core';
import { chunksWithoutVectors, setVectors } from './db';

/**
 * On-device MiniLM (all-MiniLM-L6-v2, int8 ONNX, ~23 MB) with ONNX Runtime.
 * Same pinned model, tokenizer and pooling as the website, so phone and site
 * vectors match. Files are hash-checked after download.
 */
const FILES = {
  model: { url: MODEL_URL, name: 'model_quantized.onnx', sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1' },
  vocab: { url: VOCAB_URL, name: 'vocab.txt', sha256: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3' },
};
export const SEARCH_MODEL_MB = 23;

const dir = () => new Directory(Paths.document, 'models', 'minilm');
const file = (name: string) => new File(dir(), name);

export const searchModelInstalled = () => file(FILES.model.name).exists && file(FILES.vocab.name).exists;

let downloading: Promise<void> | null = null;

export function downloadSearchModel(): Promise<void> {
  downloading ??= (async () => {
    const d = dir();
    if (!d.exists) d.create({ intermediates: true });
    for (const f of [FILES.vocab, FILES.model]) {
      const dest = file(f.name);
      if (dest.exists) continue;
      const tmp = file(`${f.name}.part`);
      if (tmp.exists) tmp.delete();
      await File.downloadFileAsync(f.url, tmp);
      if (fileHash(await tmp.bytes()) !== f.sha256) {
        tmp.delete();
        throw new Error(`Search model file ${f.name} failed its integrity check`);
      }
      await tmp.move(dest);
    }
  })().finally(() => {
    downloading = null;
  });
  return downloading;
}

/** Fetch the model on Wi-Fi only, quietly. */
export async function downloadSearchModelOnWifi(): Promise<boolean> {
  if (searchModelInstalled()) return true;
  try {
    const n = await Network.getNetworkStateAsync();
    if (n.type !== Network.NetworkStateType.WIFI || !n.isInternetReachable) return false;
    await downloadSearchModel();
    return true;
  } catch {
    return false;
  }
}

type Ort = typeof import('onnxruntime-react-native');
let ort: Ort | null = null;
/**
 * Load ONNX Runtime only when search first needs it: its module installs a native
 * binding on import, and a failure there must never stop the app from opening.
 */
function runtime(): Ort {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ort ??= require('onnxruntime-react-native') as Ort;
  return ort;
}

let loaded: Promise<{ tok: WordPieceTokenizer; session: InferenceSession }> | null = null;

function load() {
  loaded ??= (async () => {
    if (!searchModelInstalled()) throw new Error('Search model not downloaded');
    const tok = new WordPieceTokenizer(await file(FILES.vocab.name).text());
    const session = await runtime().InferenceSession.create(file(FILES.model.name).uri.replace(/^file:\/\//, ''));
    return { tok, session };
  })().catch((e) => {
    loaded = null;
    throw e;
  });
  return loaded;
}

export async function releaseEmbedder(): Promise<void> {
  const l = loaded;
  loaded = null;
  await l?.then((x) => x.session.release()).catch(() => {});
}

export async function embed(texts: string[]): Promise<Float32Array[]> {
  const { tok, session } = await load();
  const out: Float32Array[] = [];
  for (const t of texts) {
    const enc = tok.encode(t);
    const n = enc.inputIds.length;
    const big = (xs: number[]) => new (runtime().Tensor)('int64', BigInt64Array.from(xs, (x) => BigInt(x)), [1, n]);
    const r = await session.run({ input_ids: big(enc.inputIds), attention_mask: big(enc.attentionMask), token_type_ids: big(enc.inputIds.map(() => 0)) });
    out.push(meanPool(r.last_hidden_state!.data as Float32Array, n, MODEL.dims, enc.attentionMask));
  }
  return out;
}

let indexing: Promise<number> | null = null;

/** Embed every chunk that has no vector yet. Safe to call often; runs once at a time. */
export function indexPending(): Promise<number> {
  if (!searchModelInstalled()) return Promise.resolve(0);
  indexing ??= (async () => {
    let total = 0;
    for (let batch = await chunksWithoutVectors(); batch.length; batch = await chunksWithoutVectors()) {
      const vecs = await embed(batch.map((c) => c.text));
      await setVectors(batch.map((c, i) => ({ id: c.id, vector: vecs[i]! })));
      total += batch.length;
    }
    return total;
  })().finally(() => {
    indexing = null;
  });
  return indexing;
}
