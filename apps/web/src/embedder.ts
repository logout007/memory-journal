import type { WorkerIn, WorkerOut } from './embed.worker';

export interface Embedder {
  ready(onProgress?: (loaded: number, total: number) => void): Promise<void>;
  embed(texts: string[]): Promise<Float32Array[]>;
  dispose(): void;
}

/** Talks to embed.worker.ts. */
export function createEmbedder(): Embedder {
  const worker = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' });
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }>();
  let readyWait: { resolve: () => void; reject: (e: Error) => void; progress?: (l: number, t: number) => void } | null = null;
  let readyPromise: Promise<void> | null = null;

  worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
    const m = ev.data;
    if (m.type === 'progress') readyWait?.progress?.(m.loaded, m.total);
    else if (m.type === 'ready') readyWait?.resolve();
    else if (m.type === 'vectors') {
      pending.get(m.id)?.resolve(m.vectors);
      pending.delete(m.id);
    } else if (m.type === 'error') {
      const err = new Error(m.message);
      if (m.id !== undefined) {
        pending.get(m.id)?.reject(err);
        pending.delete(m.id);
      } else readyWait?.reject(err);
    }
  };

  return {
    ready(onProgress) {
      readyPromise ??= new Promise<void>((resolve, reject) => {
        readyWait = { resolve, reject, progress: onProgress };
        worker.postMessage({ type: 'init' } satisfies WorkerIn);
      });
      return readyPromise;
    },
    embed(texts) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ type: 'embed', id, texts } satisfies WorkerIn);
      });
    },
    dispose() {
      worker.terminate();
      for (const p of pending.values()) p.reject(new Error('Locked'));
      pending.clear();
    },
  };
}
