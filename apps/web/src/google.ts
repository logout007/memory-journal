/**
 * Google sign-in by full-page redirect (OAuth 2.0 token + id_token response),
 * so no Google script runs on this page. The access token (drive.file) and the
 * ID token live only in memory; 2-step verification comes from the Google account.
 */

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const STATE_KEY = 'mj.oauth';

export interface GoogleTokens {
  accessToken: string;
  idToken: string;
  expiresAt: number;
  email: string;
}

const clientId = () => {
  const id = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
  if (!id) throw new Error('VITE_GOOGLE_CLIENT_ID is not set for this build.');
  return id;
};

const randomString = () => {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);
};

/** Leave for Google's sign-in page. */
export function startSignIn(loginHint?: string): void {
  const state = randomString();
  const nonce = randomString();
  sessionStorage.setItem(STATE_KEY, JSON.stringify({ state, nonce }));
  const p = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: `${location.origin}/`,
    response_type: 'token id_token',
    scope: `openid email ${DRIVE_SCOPE}`,
    include_granted_scopes: 'true',
    prompt: 'select_account',
    state,
    nonce,
  });
  if (loginHint) p.set('login_hint', loginHint);
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${p}`);
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1] ?? '';
  const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0))));
}

/**
 * Read the tokens Google put in the URL fragment after sign-in, check state and
 * nonce, and wipe the fragment from the address bar and history.
 * Returns null when this page load is not a sign-in return.
 */
export function takeRedirectResult(hash = location.hash): GoogleTokens | { error: string } | null {
  if (!hash || hash.length < 2) return null;
  const p = new URLSearchParams(hash.slice(1));
  if (!p.has('access_token') && !p.has('error')) return null;
  history.replaceState(null, '', location.pathname);
  const saved = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  if (p.get('error')) return { error: p.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : `Google said: ${p.get('error')}` };
  const { state, nonce } = saved ? (JSON.parse(saved) as { state: string; nonce: string }) : { state: '', nonce: '' };
  if (!state || p.get('state') !== state) return { error: 'Sign-in could not be verified (state mismatch). Try again.' };
  const accessToken = p.get('access_token') ?? '';
  const idToken = p.get('id_token') ?? '';
  const claims = idToken ? decodeJwtPayload(idToken) : {};
  if (claims.nonce !== nonce) return { error: 'Sign-in could not be verified (nonce mismatch). Try again.' };
  if (!(p.get('scope') ?? '').split(' ').includes(DRIVE_SCOPE)) {
    return { error: 'Drive access was not granted. Sign in again and allow access to the files this app created.' };
  }
  return {
    accessToken,
    idToken,
    expiresAt: Date.now() + Number(p.get('expires_in') ?? 3600) * 1000,
    email: String(claims.email ?? ''),
  };
}
