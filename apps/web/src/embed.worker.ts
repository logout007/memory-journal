/// <reference lib="webworker" />
/**
 * Runs MiniLM in a worker with ONNX Runtime Web (WASM, single thread).
 * Same tokenizer and pooling as the phone (@memory-journal/core), so vectors match.
 * Model files are public; they're cached with the Cache API after the first load.
 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { MODEL, MODEL_URL, VOCAB_URL, WordPieceTokenizer, meanPool } from '@memory-journal/core';

ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which this site doesn't set

export type WorkerIn = { type: 'init' } | { type: 'embed'; id: number; texts: string[] };
export type WorkerOut =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'vectors'; id: number; vectors: Float32Array[] }
  | { type: 'error'; id?: number; message: string };

const post = (m: WorkerOut, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

async function cachedBytes(url: string, onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const cache = await caches.open('mj-model-v1');
  let res = await cache.match(url);
  if (!res) {
    const net = await fetch(url);
    if (!net.ok || !net.body) throw new Error(`Could not download the search model (${net.status}).`);
    const total = Number(net.headers.get('content-length') ?? 0);
    const reader = net.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onProgress?.(loaded, total);
    }
    const bytes = new Uint8Array(loaded);
    let o = 0;
    for (const p of parts) {
      bytes.set(p, o);
      o += p.length;
    }
    await cache.put(url, new Response(bytes));
    return bytes;
  }
  return new Uint8Array(await res.arrayBuffer());
}

let ready: Promise<{ tok: WordPieceTokenizer; session: ort.InferenceSession }> | null = null;

function init() {
  ready ??= (async () => {
    const vocab = new TextDecoder().decode(await cachedBytes(VOCAB_URL));
    const model = await cachedBytes(MODEL_URL, (loaded, total) => post({ type: 'progress', loaded, total }));
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { tok: new WordPieceTokenizer(vocab), session };
  })();
  return ready;
}

async function embed(texts: string[]): Promise<Float32Array[]> {
  const { tok, session } = await init();
  const out: Float32Array[] = [];
  for (const t of texts) {
    const enc = tok.encode(t);
    const n = enc.inputIds.length;
    const big = (xs: number[]) => new ort.Tensor('int64', BigInt64Array.from(xs, (x) => BigInt(x)), [1, n]);
    const r = await session.run({ input_ids: big(enc.inputIds), attention_mask: big(enc.attentionMask), token_type_ids: big(enc.inputIds.map(() => 0)) });
    out.push(meanPool(r.last_hidden_state!.data as Float32Array, n, MODEL.dims, enc.attentionMask));
  }
  return out;
}

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      await init();
      post({ type: 'ready' });
    } else {
      const vectors = await embed(m.texts);
      post({ type: 'vectors', id: m.id, vectors }, vectors.map((v) => v.buffer as ArrayBuffer));
    }
  } catch (e) {
    post({ type: 'error', id: m.type === 'embed' ? m.id : undefined, message: e instanceof Error ? e.message : String(e) });
  }
};
