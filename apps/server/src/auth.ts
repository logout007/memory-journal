import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { SignJWT, jwtVerify } from 'jose';
import type { Config } from './config.ts';
import type { Session, Store } from './store.ts';

export const ACCESS_TTL_S = 15 * 60;
export const REFRESH_TTL_MS = 30 * 86_400_000;
const ISSUER = 'memory-journal';
const AUDIENCE = 'memory-journal-api';

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
}

/** Checks a Google ID token's signature, expiry and audience. Swappable in tests. */
export type VerifyGoogle = (idToken: string) => Promise<GoogleIdentity>;

export function googleVerifier(clientIds: string[]): VerifyGoogle {
  const client = new OAuth2Client();
  return async (idToken) => {
    const ticket = await client.verifyIdToken({ idToken, audience: clientIds });
    const p = ticket.getPayload();
    if (!p?.email || !p.sub) throw new Error('ID token has no email');
    return { sub: p.sub, email: p.email.toLowerCase(), emailVerified: p.email_verified === true };
  };
}

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const newRefreshToken = () => randomBytes(32).toString('base64url');

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: 'Bearer';
}

export interface AccessClaims {
  email: string;
  sid: string;
}

export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(reason);
  }
}

export class Auth {
  constructor(
    private cfg: Pick<Config, 'allowedEmail' | 'jwtSecret'>,
    private store: Store,
    private verify: VerifyGoogle,
    private now: () => number = Date.now,
  ) {}

  private async access(s: Pick<Session, 'id' | 'email'>): Promise<string> {
    return new SignJWT({ email: s.email, sid: s.id })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(Math.floor(this.now() / 1000))
      .setExpirationTime(Math.floor(this.now() / 1000) + ACCESS_TTL_S)
      .sign(this.cfg.jwtSecret);
  }

  /** Google ID token in, session out. Only the allow-listed, verified account gets in. */
  async signIn(idToken: string, device: { id: string; name: string; kind: Session['kind'] }): Promise<TokenPair & { email: string; session_id: string }> {
    let who: GoogleIdentity;
    try {
      who = await this.verify(idToken);
    } catch {
      throw new AuthError(401, 'bad-google-token');
    }
    if (!who.emailVerified || who.email !== this.cfg.allowedEmail) throw new AuthError(403, 'not-allowed');
    const refresh = newRefreshToken();
    const now = this.now();
    const s: Session = {
      id: randomUUID(),
      email: who.email,
      device_id: device.id,
      device_name: device.name,
      kind: device.kind,
      refresh_hash: hashToken(refresh),
      prev_hash: null,
      created_at: now,
      last_used_at: now,
      expires_at: now + REFRESH_TTL_MS,
      revoked_at: null,
    };
    await this.store.createSession(s);
    return { access_token: await this.access(s), refresh_token: refresh, expires_in: ACCESS_TTL_S, token_type: 'Bearer', email: s.email, session_id: s.id };
  }

  /**
   * Rotate a refresh token. Presenting an already-rotated token means it leaked:
   * the whole session is revoked, so the thief and the owner both have to sign in again.
   */
  async refresh(token: string): Promise<TokenPair & { session_id: string }> {
    const h = hashToken(token);
    const now = this.now();
    const s = await this.store.findByRefreshHash(h);
    if (!s) {
      const stolen = await this.store.findByPrevHash(h);
      if (stolen && !stolen.revoked_at) {
        await this.store.revoke(stolen.id, now);
        await this.store.audit({ at: now, type: 'refresh-reuse', email: stolen.email, session_id: stolen.id });
      }
      throw new AuthError(401, 'bad-refresh-token');
    }
    if (s.revoked_at || s.expires_at < now || s.email !== this.cfg.allowedEmail) throw new AuthError(401, 'session-ended');
    const next = newRefreshToken();
    if (!(await this.store.rotate(s.id, h, hashToken(next), now, now + REFRESH_TTL_MS))) throw new AuthError(401, 'bad-refresh-token');
    return { access_token: await this.access(s), refresh_token: next, expires_in: ACCESS_TTL_S, token_type: 'Bearer', session_id: s.id };
  }

  /** Verify an access token and that its session is still live (so revoking a device takes effect at once). */
  async check(accessToken: string): Promise<AccessClaims> {
    let claims: AccessClaims;
    try {
      const { payload } = await jwtVerify(accessToken, this.cfg.jwtSecret, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
        currentDate: new Date(this.now()),
      });
      if (typeof payload.email !== 'string' || typeof payload.sid !== 'string') throw new Error('claims');
      claims = { email: payload.email, sid: payload.sid };
    } catch {
      throw new AuthError(401, 'bad-access-token');
    }
    const s = await this.store.getSession(claims.sid);
    if (!s || s.revoked_at || claims.email !== this.cfg.allowedEmail) throw new AuthError(401, 'session-ended');
    return claims;
  }
}
