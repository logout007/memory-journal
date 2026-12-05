import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { config } from '../config';

/**
 * Google sign-in (no Firebase). The ID token's audience is the *web* client id,
 * which is what apps/server checks; the Android client (package + SHA-1) only
 * has to exist in the same Cloud project. `drive.file` lets the app see only
 * the files it created, never the rest of the Drive.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

let configured = false;
function setup() {
  if (configured) return;
  if (!config.googleWebClientId) throw new Error('Backup is not set up in this build (EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is empty).');
  GoogleSignin.configure({ webClientId: config.googleWebClientId, scopes: [DRIVE_SCOPE], offlineAccess: false });
  configured = true;
}

export interface GoogleUser {
  email: string;
  idToken: string;
}

/** Interactive sign-in. Returns null if the user backs out. */
export async function signIn(): Promise<GoogleUser | null> {
  setup();
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const r = await GoogleSignin.signIn();
  if (r.type !== 'success') return null;
  if (!r.data.scopes.includes(DRIVE_SCOPE)) {
    await GoogleSignin.signOut();
    throw new Error('Drive access was not granted. Sign in again and allow access to files the app creates.');
  }
  if (!r.data.idToken) throw new Error('Google did not return an ID token. Check the web client id.');
  return { email: r.data.user.email, idToken: r.data.idToken };
}

/** Silent sign-in from the saved account; works from the background task too. */
async function silent(): Promise<boolean> {
  setup();
  if (GoogleSignin.getCurrentUser()) return true;
  if (!GoogleSignin.hasPreviousSignIn()) return false;
  const r = await GoogleSignin.signInSilently();
  return r.type === 'success';
}

export function signedInEmail(): string | null {
  try {
    setup();
    return GoogleSignin.getCurrentUser()?.user.email ?? null;
  } catch {
    return null;
  }
}

export async function isSignedIn(): Promise<boolean> {
  try {
    return await silent();
  } catch {
    return false;
  }
}

/** A fresh Drive access token (the library refreshes it as needed). */
export async function accessToken(): Promise<string> {
  if (!(await silent())) throw new Error('Not signed in to Google');
  return (await GoogleSignin.getTokens()).accessToken;
}

/** A fresh ID token for the server. */
export async function idToken(): Promise<string> {
  if (!(await silent())) throw new Error('Not signed in to Google');
  return (await GoogleSignin.getTokens()).idToken;
}

export async function signOut(): Promise<void> {
  try {
    setup();
    await GoogleSignin.signOut();
  } catch {
    /* already out */
  }
}
