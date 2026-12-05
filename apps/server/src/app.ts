import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkRecallRequest } from '@memory-journal/core';
import { isCryptoError, parseKeyBundle } from '@memory-journal/crypto';
import { Auth, AuthError, type AccessClaims, type VerifyGoogle } from './auth.ts';
import type { Config } from './config.ts';
import { LlmError, type AskLlm } from './llm.ts';
import type { Store } from './store.ts';

export interface Deps {
  cfg: Config;
  store: Store;
  verifyGoogle: VerifyGoogle;
  ask: AskLlm | null;
  now?: () => number;
}

type Authed = Request & { auth: AccessClaims };

/** Content-Security-Policy for the recall site: no third-party scripts, no inline code. */
export const SITE_CSP = {
  'default-src': ["'self'"],
  // WASM for Argon2id and ONNX Runtime; nothing else executes.
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  // Drive API, and the embedding model files on Hugging Face (and its CDN).
  'connect-src': ["'self'", 'https://www.googleapis.com', 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co'],
  'worker-src': ["'self'", 'blob:'],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'upgrade-insecure-requests': [],
};

const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function createApp(d: Deps) {
  const now = d.now ?? Date.now;
  const auth = new Auth(d.cfg, d.store, d.verifyGoogle, now);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', d.cfg.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: SITE_CSP },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'no-referrer' },
      strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true, preload: true },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });

  const api = express.Router();
  // The phone sends no Origin; browsers must be on the allow-list (the site itself is same-origin).
  api.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || d.cfg.allowedOrigins.includes(origin)),
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: ['authorization', 'content-type'],
      maxAge: 600,
    }),
  );
  api.use(rateLimit({ windowMs: 15 * 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
  api.use(express.json({ limit: '64kb', strict: true, type: 'application/json' }));
  api.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
  const recallLimit = rateLimit({
    windowMs: 60_000,
    limit: 20,
    keyGenerator: (req) => (req as Authed).auth.sid,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  const audit = (type: string, email?: string, session_id?: string, meta?: Record<string, string | number | boolean | null>) =>
    d.store.audit({ at: now(), type, email, session_id, meta }).catch(() => {});

  const requireAuth = async (req: Request, _res: Response, next: NextFunction) => {
    const h = req.headers.authorization ?? '';
    if (!h.startsWith('Bearer ')) return next(new AuthError(401, 'no-token'));
    try {
      (req as Authed).auth = await auth.check(h.slice(7));
      next();
    } catch (e) {
      next(e);
    }
  };

  // ------------------------------------------------------------ auth
  api.post('/auth/google', authLimit, async (req, res) => {
    const { idToken, device } = req.body ?? {};
    const kind = device?.kind;
    if (typeof idToken !== 'string' || idToken.length > 4096 || typeof device?.id !== 'string' || !DEVICE_ID.test(device.id) || (kind !== 'android' && kind !== 'web')) {
      res.status(400).json({ error: 'idToken and device {id, name, kind} are required' });
      return;
    }
    const name = typeof device.name === 'string' ? device.name.slice(0, 60) : kind;
    try {
      const out = await auth.signIn(idToken, { id: device.id, name, kind });
      await audit('login', out.email, out.session_id, { kind, device: name });
      res.json(out);
    } catch (e) {
      if (e instanceof AuthError) await audit('login-refused', undefined, undefined, { reason: e.reason, kind, ip: req.ip ?? null });
      throw e;
    }
  });

  api.post('/auth/refresh', authLimit, async (req, res) => {
    const token = req.body?.refresh_token;
    if (typeof token !== 'string' || token.length > 200) {
      res.status(400).json({ error: 'refresh_token is required' });
      return;
    }
    res.json(await auth.refresh(token));
  });

  api.post('/auth/logout', requireAuth, async (req, res) => {
    const { sid, email } = (req as Authed).auth;
    await d.store.revoke(sid, now());
    await audit('logout', email, sid);
    res.status(204).end();
  });

  // ------------------------------------------------------------ devices ("lost phone")
  api.get('/devices', requireAuth, async (req, res) => {
    const { email, sid } = (req as Authed).auth;
    const list = await d.store.listSessions(email);
    res.json({
      devices: list
        .filter((s) => !s.revoked_at && s.expires_at > now())
        .map((s) => ({ id: s.id, name: s.device_name, kind: s.kind, created_at: s.created_at, last_used_at: s.last_used_at, current: s.id === sid })),
    });
  });

  api.delete('/devices/:id', requireAuth, async (req, res) => {
    const { email, sid } = (req as Authed).auth;
    const target = await d.store.getSession(String(req.params.id));
    if (!target || target.email !== email) {
      res.status(404).json({ error: 'No such device' });
      return;
    }
    await d.store.revoke(target.id, now());
    await audit('device-revoked', email, sid, { target: target.id, kind: target.kind });
    res.status(204).end();
  });

  // ------------------------------------------------------------ key vault (wrapped key only)
  api.get('/keyvault', requireAuth, async (req, res) => {
    const bundle = await d.store.getKeyBundle((req as Authed).auth.email);
    if (!bundle) {
      res.status(404).json({ error: 'No key bundle stored' });
      return;
    }
    res.json({ bundle });
  });

  api.put('/keyvault', requireAuth, async (req, res) => {
    const { email, sid } = (req as Authed).auth;
    let bundle;
    try {
      bundle = parseKeyBundle(req.body?.bundle);
    } catch (e) {
      res.status(400).json({ error: isCryptoError(e) ? e.message : 'Bad key bundle' });
      return;
    }
    // A new passphrase is fine; a different data key is not (it would orphan the journal on Drive).
    const existing = (await d.store.getKeyBundle(email)) as { key_id?: string } | null;
    if (existing?.key_id && existing.key_id !== bundle.key_id && req.query.replace !== 'yes') {
      res.status(409).json({ error: 'A bundle for a different key is already stored. Send ?replace=yes to overwrite.' });
      return;
    }
    await d.store.putKeyBundle(email, bundle, now());
    await audit('keyvault-put', email, sid, { key_id: bundle.key_id, replaced_other_key: !!existing && existing.key_id !== bundle.key_id });
    res.status(204).end();
  });

  // ------------------------------------------------------------ recall (LLM proxy)
  api.post('/recall', requireAuth, recallLimit, async (req, res) => {
    const { email, sid } = (req as Authed).auth;
    const problem = checkRecallRequest(req.body);
    if (problem) {
      res.status(400).json({ error: problem });
      return;
    }
    if (!d.ask) {
      res.status(503).json({ error: 'The recall model is not configured on the server (GROQ_API_KEY).' });
      return;
    }
    const t0 = now();
    try {
      const { answer, model } = await d.ask(req.body);
      await audit('recall', email, sid, { snippets: req.body.snippets.length, question_chars: req.body.question.length, ms: now() - t0, model });
      res.json({ answer });
    } catch (e) {
      await audit('recall-failed', email, sid, { status: e instanceof LlmError ? e.status : 500 });
      throw e;
    }
  });

  api.get('/audit', requireAuth, async (req, res) => {
    res.json({ events: await d.store.recentAudit((req as Authed).auth.email, 100) });
  });

  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use('/api', api);

  // ------------------------------------------------------------ the recall website
  if (d.cfg.webDir && existsSync(join(d.cfg.webDir, 'index.html'))) {
    const dir = d.cfg.webDir;
    app.use(
      express.static(dir, {
        index: 'index.html',
        setHeaders: (res, path) => {
          // Hashed assets are immutable; the page itself must always be fresh.
          res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(dir, 'index.html'));
    });
  }

  // ------------------------------------------------------------ errors (never leak internals)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AuthError) {
      res.status(err.status).json({ error: err.reason });
      return;
    }
    if (err instanceof LlmError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const status = (err as { status?: number; type?: string }).status;
    if (status === 400 || status === 413 || status === 415) {
      res.status(status).json({ error: status === 413 ? 'Request too large' : 'Bad request' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}
