import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createKeyBundle, deriveFileKey, generateDataKey, generateRecoveryCode, keyIdOf } from '@memory-journal/crypto';
import { chunkEntry, emptyEntry, normalize } from '@memory-journal/core';
import { openVectorCache } from '../src/vecCache';
import { ask, unlock, type Journal } from '../src/journal';
import type { Embedder } from '../src/embedder';

describe('sealed vector cache', () => {
  const dk = generateDataKey();
  const fk = deriveFileKey(dk);
  const vecs = [normalize(new Float32Array([1, 2, 3])), normalize(new Float32Array([3, 2, 1]))];

  it('returns vectors for the same rev, nothing for another rev or key', async () => {
    const c = await openVectorCache(fk, keyIdOf(dk));
    await c.put('e1', 2, vecs);
    expect(await c.get('e1', 2, 2)).toEqual(vecs);
    expect(await c.get('e1', 3, 2)).toBeNull();
    expect(await c.get('e1', 2, 3)).toBeNull();
    const other = await openVectorCache(deriveFileKey(generateDataKey()), keyIdOf(dk)); // same DB, wrong key
    expect(await other.get('e1', 2, 2)).toBeNull();
  });

  it('stores only ciphertext', async () => {
    const c = await openVectorCache(fk, `${keyIdOf(dk)}x`);
    await c.put('e2', 1, vecs);
    const raw = await new Promise<Uint8Array>((resolve) => {
      const req = indexedDB.open(`mj-vectors-${keyIdOf(dk)}x`);
      req.onsuccess = () => {
        const g = req.result.transaction('vectors').objectStore('vectors').get('e2');
        g.onsuccess = () => resolve(g.result);
      };
    });
    expect([...raw.subarray(0, 4)]).toEqual([0x4d, 0x4a, 1, 3]); // MJ v1, kind=index
  });
});

describe('unlock', () => {
  it('opens with the passphrase (WASM Argon2id) and the recovery code', async () => {
    const dk = generateDataKey();
    const recovery = generateRecoveryCode();
    const bundle = await createKeyBundle(dk, 'a long passphrase here', { kdf: { m: 256, t: 2, p: 1 }, unsafeAllowWeakKdf: true, recovery });
    expect(await unlock(bundle, 'a long passphrase here', 'passphrase')).toEqual(dk);
    expect(await unlock(bundle, recovery.code, 'recovery')).toEqual(dk);
    await expect(unlock(bundle, 'nope nope nope', 'passphrase')).rejects.toMatchObject({ code: 'wrong-passphrase' });
  });
});

describe('ask', () => {
  const today = new Date(2026, 11, 4, 20, 0);
  const e1 = { ...emptyEntry('a', new Date(2026, 10, 29, 20)), food: ['mutton biryani'], people: ['Ammu'] };
  const e2 = { ...emptyEntry('b', new Date(2026, 11, 3, 20)), food: ['luchi'] };
  const journal: Journal = { entries: [e1, e2], chunks: [...chunkEntry(e1), ...chunkEntry(e2)].map((c) => ({ ...c, vector: null })), failed: 0 };
  const embedder: Embedder = { ready: async () => {}, embed: async (t) => t.map(() => new Float32Array(384)), dispose: () => {} };

  type Recall = (r: { question: string; today: string; snippets: { date: string; field: string; text: string }[] }) => Promise<string>;
  let recall: ReturnType<typeof vi.fn<Recall>>;
  beforeEach(() => {
    recall = vi.fn<Recall>(async () => 'On 29 Nov you had mutton biryani.');
  });

  it('sends only the question and matching snippets', async () => {
    const r = await ask('when did I last eat biryani?', journal, embedder, recall, today);
    expect(r.answer).toMatch(/biryani/);
    const sent = recall.mock.calls[0]![0];
    expect(sent).toMatchObject({ question: 'when did I last eat biryani?', today: '2026-12-04' });
    expect(sent.snippets[0]).toMatchObject({ date: '2026-11-29', field: 'food', text: 'mutton biryani' });
    expect(JSON.stringify(sent)).not.toContain('luchi');
  });

  it('does not call the model when nothing matches', async () => {
    const r = await ask('when did I go skydiving?', journal, embedder, recall, today);
    expect(r.hits).toEqual([]);
    expect(recall).not.toHaveBeenCalled();
  });

  it('keeps the snippets when the model fails', async () => {
    recall.mockRejectedValueOnce(new Error('LLM rate limit reached'));
    const r = await ask('biryani', journal, embedder, recall, today);
    expect(r.error).toMatch(/rate limit/);
    expect(r.hits.length).toBeGreaterThan(0);
  });
});

describe('google redirect', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    vi.stubGlobal('history', { replaceState: vi.fn() });
    vi.stubGlobal('location', { pathname: '/', origin: 'https://journal.example', assign: vi.fn() });
  });
  const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

  it('accepts a matching state and nonce, rejects others', async () => {
    const { takeRedirectResult } = await import('../src/google');
    sessionStorage.setItem('mj.oauth', JSON.stringify({ state: 'S', nonce: 'N' }));
    const scope = encodeURIComponent('openid email https://www.googleapis.com/auth/drive.file');
    const ok = takeRedirectResult(`#access_token=at&id_token=${jwt({ nonce: 'N', email: 'me@x.com' })}&state=S&expires_in=3600&scope=${scope}`);
    expect(ok).toMatchObject({ accessToken: 'at', email: 'me@x.com' });
    expect(history.replaceState).toHaveBeenCalled(); // tokens wiped from the address bar

    sessionStorage.setItem('mj.oauth', JSON.stringify({ state: 'S', nonce: 'N' }));
    expect(takeRedirectResult(`#access_token=at&id_token=${jwt({ nonce: 'N' })}&state=EVIL&scope=${scope}`)).toMatchObject({ error: /state/ });
    sessionStorage.setItem('mj.oauth', JSON.stringify({ state: 'S', nonce: 'N' }));
    expect(takeRedirectResult(`#access_token=at&id_token=${jwt({ nonce: 'X' })}&state=S&scope=${scope}`)).toMatchObject({ error: /nonce/ });
    sessionStorage.setItem('mj.oauth', JSON.stringify({ state: 'S', nonce: 'N' }));
    expect(takeRedirectResult(`#access_token=at&id_token=${jwt({ nonce: 'N' })}&state=S&scope=openid`)).toMatchObject({ error: /Drive access/ });
    expect(takeRedirectResult('')).toBeNull();
  });
});

describe('journal entry parsing', () => {
  it('turns decrypted JSON without mood_score into an entry with mood_score null', async () => {
    const { parseEntries } = await import('../src/journal');
    const raw = { id: 'a', date: '2026-12-01', created_at: 1, raw_transcript: 'hi' };
    const [e] = parseEntries([raw]);
    expect(e!.mood_score).toBeNull();
    expect(e!.id).toBe('a');
  });
});

describe('heatmap label', () => {
  it('joins date, mood and check-in count with a middle dot', async () => {
    const { heatLabel, fmtDate } = await import('../src/Heatmap');
    expect(heatLabel('2026-12-01', 7, 3)).toBe(`${fmtDate('2026-12-01')} · mood 7/10 · 3 check-ins`);
    expect(heatLabel('2026-12-01', null, 1)).toBe(fmtDate('2026-12-01'));
    expect(heatLabel('2026-12-01')).toBe(fmtDate('2026-12-01'));
  });
});
