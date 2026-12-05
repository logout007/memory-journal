import { fromB64, fromUtf8, openBytes, sealBytes, toB64, utf8 } from '@memory-journal/crypto';
import { vectorFromBytes, vectorToBytes } from '@memory-journal/core';

/**
 * Embeddings cached in IndexedDB so the next visit doesn't re-embed everything.
 * Vectors can leak meaning, so each record is sealed with the file key
 * (an `index` envelope, SPEC §4) and only opens after unlock.
 */
export interface VectorCache {
  get(entryId: string, rev: number, chunkCount: number): Promise<Float32Array[] | null>;
  put(entryId: string, rev: number, vectors: Float32Array[]): Promise<void>;
  clear(): Promise<void>;
}

const STORE = 'vectors';

function idb<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function openVectorCache(fk: Uint8Array, keyId: string, factory: IDBFactory = indexedDB): Promise<VectorCache> {
  const open = factory.open(`mj-vectors-${keyId}`, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await idb(open);
  const tx = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);

  return {
    async get(entryId, rev, chunkCount) {
      const sealed = (await idb(tx('readonly').get(entryId))) as Uint8Array | undefined;
      if (!sealed) return null;
      try {
        const v = JSON.parse(fromUtf8(openBytes(fk, 'index', `v-${entryId}`, sealed))) as { rev: number; dims: number; data: string };
        if (v.rev !== rev) return null;
        const all = vectorFromBytes(fromB64(v.data));
        if (all.length !== v.dims * chunkCount) return null;
        return Array.from({ length: chunkCount }, (_, i) => all.slice(i * v.dims, (i + 1) * v.dims));
      } catch {
        return null; // stale or from another key: just re-embed
      }
    },
    async put(entryId, rev, vectors) {
      const dims = vectors[0]?.length ?? 0;
      const all = new Float32Array(dims * vectors.length);
      vectors.forEach((v, i) => all.set(v, i * dims));
      const sealed = sealBytes(fk, 'index', `v-${entryId}`, utf8(JSON.stringify({ rev, dims, data: toB64(vectorToBytes(all)) })));
      await idb(tx('readwrite').put(sealed, entryId));
    },
    async clear() {
      await idb(tx('readwrite').clear());
    },
  };
}
