/** Server settings, all from the environment (Cloud Run env vars / Secret Manager). */
export interface Config {
  port: number;
  /** The one Google account allowed in (lowercase). */
  allowedEmail: string;
  /** OAuth client IDs whose ID tokens we accept (web client; Android tokens use the web client as audience). */
  googleClientIds: string[];
  /** HMAC key for access tokens, at least 32 bytes. */
  jwtSecret: Uint8Array;
  mongoUri: string | null;
  mongoDb: string;
  groqApiKey: string | null;
  groqModel: string;
  /** Browser origins allowed to call the API cross-origin. The site served by this server is same-origin. */
  allowedOrigins: string[];
  /** Built website to serve, or null for API only. */
  webDir: string | null;
  /** Hops of trusted proxies in front (Cloudflare + Google front end). */
  trustProxy: number;
}

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const missing: string[] = [];
  const need = (k: string) => {
    const v = env[k]?.trim();
    if (!v) missing.push(k);
    return v ?? '';
  };
  const allowedEmail = need('ALLOWED_EMAIL').toLowerCase();
  const googleClientIds = list(need('GOOGLE_CLIENT_IDS'));
  const secret = need('JWT_SECRET');
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  const jwtSecret = new TextEncoder().encode(secret);
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 bytes (use `openssl rand -base64 48`)');
  return {
    port: Number(env.PORT ?? 8080),
    allowedEmail,
    googleClientIds,
    jwtSecret,
    mongoUri: env.MONGODB_URI?.trim() || null,
    mongoDb: env.MONGODB_DB?.trim() || 'memory_journal',
    groqApiKey: env.GROQ_API_KEY?.trim() || null,
    groqModel: env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b', // llama-3.3-70b-versatile was retired by Groq on 2026-08-16
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    webDir: env.WEB_DIR?.trim() || null,
    trustProxy: Number(env.TRUST_PROXY ?? 1),
  };
}
