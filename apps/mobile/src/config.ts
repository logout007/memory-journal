/**
 * Build-time settings (EXPO_PUBLIC_* are inlined by Expo at build time; set them
 * in apps/mobile/.env or as EAS environment variables). None of these are secrets.
 */
export const config = {
  /** The *Web* OAuth client id: Google issues the phone's ID token for this audience. */
  googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '',
  /** The Cloud Run / Cloudflare URL of apps/server, e.g. https://journal.example.com */
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, ''),
};

export const backupConfigured = () => !!config.googleWebClientId;
