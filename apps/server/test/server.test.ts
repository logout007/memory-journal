import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKeyBundle, generateDataKey } from '@memory-journal/crypto';
import { createApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { groq, type AskLlm } from '../src/llm.ts';
import { MemoryStore } from '../src/store.ts';
import type { GoogleIdentity } from '../src/auth.ts';

const ME = 'journal.owner@gmail.com';
const tokens: Record<string, GoogleIdentity> = {
  'good-token': { sub: '1', email: ME, emailVerified: true },
  'stranger-token': { sub: '2', email: 'someone@gmail.com', emailVerified: true },
  'unverified-token': { sub: '1', email: ME, emailVerified: false },
};
const verifyGoogle = async (t: string) => {
  const who = tokens[t];
  if (!who) throw new Error('bad');
  return who;
};

const cfg = (over: Partial<Config> = {}): Config => ({
  ...loadConfig({ ALLOWED_EMAIL: ME, GOOGLE_CLIENT_IDS: 'web.apps.googleusercontent.com', JWT_SECRET: 'x'.repeat(48) }),
  trustProxy: 0,
  ...over,
});

let clock = 1_800_000_000_000;
let store: MemoryStore;
let asked: unknown[];
const ask: AskLlm = async (r) => {
  asked.push(r);
  return { answer: 'You had mutton biryani on 29 Nov.', model: 'test' };
};
const make = (over: Partial<Config> = {}, llm: AskLlm | null = ask) => createApp({ cfg: cfg(over), store, verifyGoogle, ask: llm, now: () => clock });

const device = { id: 'phone-abcdef12', name: 'Nothing Phone (2a)', kind: 'android' };
async function signIn(app = make(), d = device) {
  const r = await request(app).post('/api/auth/google').send({ idToken: 'good-token', device: d });
  expect(r.status).toBe(200);
  return r.body as { access_token: string; refresh_token: string; session_id: string };
}

beforeEach(() => {
  store = new MemoryStore();
  asked = [];
  clock = 1_800_000_000_000;
});

describe('config', () => {
  it('needs the allow-listed email, client ids and a long JWT secret', () => {
    expect(() => loadConfig({})).toThrow(/ALLOWED_EMAIL, GOOGLE_CLIENT_IDS, JWT_SECRET/);
    expect(() => loadConfig({ ALLOWED_EMAIL: ME, GOOGLE_CLIENT_IDS: 'a', JWT_SECRET: 'short' })).toThrow(/32 bytes/);
  });
});

describe('sign-in', () => {
  it('lets the allow-listed, verified account in', async () => {
    const s = await signIn();
    expect(s.access_token).toBeTruthy();
    expect(store.events.at(-1)).toMatchObject({ type: 'login', email: ME });
    expect(JSON.stringify([...store.sessions.values()])).not.toContain(s.refresh_token); // only the hash is stored
  });
  it('refuses other accounts, unverified email and bad tokens', async () => {
    const app = make();
    const post = (idToken: string) => request(app).post('/api/auth/google').send({ idToken, device });
    expect((await post('stranger-token')).status).toBe(403);
    expect((await post('unverified-token')).status).toBe(403);
    expect((await post('forged')).status).toBe(401);
    expect(store.events.filter((e) => e.type === 'login-refused')).toHaveLength(3);
  });
  it('validates the device', async () => {
    const r = await request(make()).post('/api/auth/google').send({ idToken: 'good-token', device: { id: '../x', kind: 'tv' } });
    expect(r.status).toBe(400);
  });
});

describe('sessions', () => {
  it('rejects calls without a valid access token', async () => {
    const app = make();
    expect((await request(app).get('/api/keyvault')).status).toBe(401);
    expect((await request(app).get('/api/keyvault').set('authorization', 'Bearer nope')).status).toBe(401);
  });
  it('expires access tokens after 15 minutes', async () => {
    const app = make();
    const s = await signIn(app);
    clock += 16 * 60_000;
    expect((await request(app).get('/api/devices').set('authorization', `Bearer ${s.access_token}`)).status).toBe(401);
  });
  it('rotates refresh tokens, and revokes the session when an old one is replayed', async () => {
    const app = make();
    const s = await signIn(app);
    const r1 = await request(app).post('/api/auth/refresh').send({ refresh_token: s.refresh_token });
    expect(r1.status).toBe(200);
    expect(r1.body.refresh_token).not.toBe(s.refresh_token);
    // A thief replays the first token: the session dies for everyone.
    expect((await request(app).post('/api/auth/refresh').send({ refresh_token: s.refresh_token })).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').send({ refresh_token: r1.body.refresh_token })).status).toBe(401);
    expect(store.events.some((e) => e.type === 'refresh-reuse')).toBe(true);
  });
  it('can revoke a lost phone from the website, effective immediately', async () => {
    const app = make();
    const phone = await signIn(app);
    const web = await signIn(app, { id: 'browser-123456', name: 'Chrome', kind: 'web' });
    const list = await request(app).get('/api/devices').set('authorization', `Bearer ${web.access_token}`);
    expect(list.body.devices).toHaveLength(2);
    expect((await request(app).delete(`/api/devices/${phone.session_id}`).set('authorization', `Bearer ${web.access_token}`)).status).toBe(204);
    expect((await request(app).get('/api/devices').set('authorization', `Bearer ${phone.access_token}`)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').send({ refresh_token: phone.refresh_token })).status).toBe(401);
  });
  it('logs out', async () => {
    const app = make();
    const s = await signIn(app);
    expect((await request(app).post('/api/auth/logout').set('authorization', `Bearer ${s.access_token}`)).status).toBe(204);
    expect((await request(app).get('/api/devices').set('authorization', `Bearer ${s.access_token}`)).status).toBe(401);
  });
});

describe('key vault', () => {
  const weak = { kdf: { m: 256, t: 2, p: 1 }, unsafeAllowWeakKdf: true } as const;
  it('stores and returns a valid wrapped bundle', async () => {
    const app = make();
    const s = await signIn(app);
    const auth = `Bearer ${s.access_token}`;
    expect((await request(app).get('/api/keyvault').set('authorization', auth)).status).toBe(404);
    const bundle = await createKeyBundle(generateDataKey(), 'a long test passphrase', weak);
    expect((await request(app).put('/api/keyvault').set('authorization', auth).send({ bundle })).status).toBe(204);
    expect((await request(app).get('/api/keyvault').set('authorization', auth)).body.bundle).toEqual(bundle);
  });
  it('refuses junk and a bundle for a different key unless asked', async () => {
    const app = make();
    const auth = `Bearer ${(await signIn(app)).access_token}`;
    expect((await request(app).put('/api/keyvault').set('authorization', auth).send({ bundle: { hello: 1 } })).status).toBe(400);
    await request(app).put('/api/keyvault').set('authorization', auth).send({ bundle: await createKeyBundle(generateDataKey(), 'a long test passphrase', weak) });
    const other = await createKeyBundle(generateDataKey(), 'a long test passphrase', weak);
    expect((await request(app).put('/api/keyvault').set('authorization', auth).send({ bundle: other })).status).toBe(409);
    expect((await request(app).put('/api/keyvault?replace=yes').set('authorization', auth).send({ bundle: other })).status).toBe(204);
  });
});

describe('recall', () => {
  const body = { question: 'when did I last eat biryani?', today: '2026-12-04', snippets: [{ date: '2026-11-29', field: 'food', text: 'mutton biryani' }] };
  it('answers and audits metadata only', async () => {
    const app = make();
    const auth = `Bearer ${(await signIn(app)).access_token}`;
    const r = await request(app).post('/api/recall').set('authorization', auth).send(body);
    expect(r.status).toBe(200);
    expect(r.body.answer).toMatch(/biryani/);
    const ev = store.events.find((e) => e.type === 'recall')!;
    expect(ev.meta).toMatchObject({ snippets: 1 });
    expect(JSON.stringify(store.events)).not.toMatch(/biryani/);
  });
  it('validates input and size', async () => {
    const app = make();
    const auth = `Bearer ${(await signIn(app)).access_token}`;
    expect((await request(app).post('/api/recall').set('authorization', auth).send({ ...body, question: '' })).status).toBe(400);
    const huge = { ...body, question: 'x'.repeat(70_000) };
    expect((await request(app).post('/api/recall').set('authorization', auth).send(huge)).status).toBe(413);
    expect(asked).toHaveLength(0);
  });
  it('rate-limits to 20 a minute per session', async () => {
    const app = make();
    const auth = `Bearer ${(await signIn(app)).access_token}`;
    const codes = [];
    for (let i = 0; i < 21; i++) codes.push((await request(app).post('/api/recall').set('authorization', auth).send(body)).status);
    expect(codes.slice(0, 20).every((c) => c === 200)).toBe(true);
    expect(codes[20]).toBe(429);
  });
  it('says so when no LLM is configured', async () => {
    const app = make({}, null);
    const auth = `Bearer ${(await signIn(app)).access_token}`;
    expect((await request(app).post('/api/recall').set('authorization', auth).send(body)).status).toBe(503);
  });
  it('calls Groq with the server key and fenced snippets', async () => {
    let sent: { url: string; init: RequestInit } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, init };
      return new Response(JSON.stringify({ model: 'm', choices: [{ message: { content: ' On 29 Nov. ' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const out = await groq('gsk_test', 'm', fakeFetch)(body);
    expect(out.answer).toBe('On 29 Nov.');
    expect(sent!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((sent!.init.headers as Record<string, string>).authorization).toBe('Bearer gsk_test');
    expect(JSON.parse(String(sent!.init.body)).messages[1].content).toContain('mutton biryani');
  });
});

describe('http hardening', () => {
  it('sets a strict CSP and security headers', async () => {
    const r = await request(make()).get('/healthz');
    const csp = r.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(r.headers['strict-transport-security']).toContain('max-age=63072000');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
  it('allows the phone (no Origin) and listed origins, not others', async () => {
    const app = make({ allowedOrigins: ['https://journal.example'] });
    const ok = await request(app).options('/api/auth/refresh').set('origin', 'https://journal.example').set('access-control-request-method', 'POST');
    expect(ok.headers['access-control-allow-origin']).toBe('https://journal.example');
    const bad = await request(app).options('/api/auth/refresh').set('origin', 'https://evil.example').set('access-control-request-method', 'POST');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('does not leak errors', async () => {
    const r = await request(make()).post('/api/auth/refresh').set('content-type', 'application/json').send('{bad json');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'Bad request' });
  });
  it('serves the website with an SPA fallback, but not for /api', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mj-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Recall</title>');
    writeFileSync(join(dir, 'assets', 'app-abc.js'), 'console.log(1)');
    const app = make({ webDir: dir });
    expect((await request(app).get('/')).text).toContain('Recall');
    expect((await request(app).get('/chat')).text).toContain('Recall');
    expect((await request(app).get('/assets/app-abc.js')).headers['cache-control']).toContain('immutable');
    expect((await request(app).get('/api/nope')).status).toBe(404);
  });
});
