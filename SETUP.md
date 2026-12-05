# Setup: accounts, keys and deploy

Do all of this signed in as the **new Google account** made for this project.
It owns the Cloud project, the Drive backup, Groq and Atlas, and it is the
only account the server lets in. GitHub stays on your usual account.

Keys and passwords never go in chat or in git. They go in Secret Manager
(for the server) or a local `.env` file (gitignored).

Placeholders used below:

| Placeholder | Meaning |
| --- | --- |
| `PROJECT_ID` | your Google Cloud project id |
| `you@gmail.com` | the new project account |
| `SITE` | where the website will live, e.g. `https://memory-journal-xxxx.a.run.app` (known after step 7) |
| `WEB_CLIENT_ID` | the Web OAuth client id from step 3 |

Commands are PowerShell, run from the repo root unless noted.

---

## 1. Google Cloud project

1. Go to <https://console.cloud.google.com>, create a project (e.g. `memory-journal`), and note its **project id**.
2. **Billing**: link a billing account. Cloud Run needs one, even though one person's use stays in the free tier.
   Set a budget alert (Billing → Budgets) at something like ₹200 so a surprise can't grow.
3. Install the gcloud CLI (<https://cloud.google.com/sdk/docs/install>), then:

```powershell
gcloud auth login
gcloud config set project PROJECT_ID
gcloud services enable drive.googleapis.com run.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com
```

## 2. OAuth consent screen

Console → **Google Auth Platform** (APIs & Services → OAuth consent screen).

1. **Branding**: app name `Memory Journal`, support email = the project account.
2. **Audience**: External. Add `you@gmail.com` as a **test user**.
3. **Data access** → Add scopes: `openid`, `.../auth/userinfo.email`, and `.../auth/drive.file`.
   `drive.file` only lets the app see files it created itself, not the rest of your Drive.

While the app is in **Testing**, Google may make you sign in again every 7 days.
Because `drive.file` is a non-sensitive scope, you can press **Publish app** to move it to
production without Google's review. Nobody else can use it anyway: the server only
accepts `ALLOWED_EMAIL`.

## 3. OAuth clients

Console → Google Auth Platform → **Clients** → Create client.

**Web application** (used by the website *and* as the audience of the phone's ID token):

- Authorized JavaScript origins: `SITE` and `http://localhost:5173`
- Authorized redirect URIs: `SITE/` and `http://localhost:5173/` (note the trailing slash)

Copy its client id. That is `WEB_CLIENT_ID`. It is a public identifier, not a secret.
You will come back to add `SITE` once step 7 gives you the URL.

**Android** (after the first EAS build in step 9 creates the signing key):

- Package name: `dev.pinaki.memoryjournal`
- SHA-1: from `eas credentials` → Android → the keystore's SHA1 fingerprint

The Android client has no secret, and the app never uses its id directly. It only
has to exist so that Google lets this signed app sign in.

## 4. Groq (the LLM for the website's answers)

1. Sign in at <https://console.groq.com> with the project account.
2. **API Keys** → create a key. Copy it straight into step 6; don't save it anywhere else.
3. **Settings → Data controls**: turn on **Zero Data Retention** if your plan offers it.
   Either way, only the question and up to 8 short snippets are ever sent.

## 5. MongoDB Atlas (you already have the cluster)

1. **Database Access** → add a user with a generated password, and give it
   *readWrite* on the database `memory_journal` only (not admin).
2. **Network Access**: Cloud Run has no fixed outgoing IP, so allow `0.0.0.0/0`.
   The long random password is what protects it. A static IP needs Cloud NAT, which costs money.
3. **Connect → Drivers** gives a URI like
   `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`.

The server creates its collections and indexes itself: `sessions`, `key_bundles`,
and `audit` (entries are deleted automatically after 365 days).

## 6. Secrets → Secret Manager

```powershell
# A random 48-byte JWT signing key, written straight into Secret Manager (never shown)
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
[Convert]::ToBase64String($b) | gcloud secrets create jwt-secret --data-file=-

# Paste the Atlas URI and Groq key when prompted. Read-Host -AsSecureString keeps them off screen and out of history.
$s = Read-Host "Atlas URI" -AsSecureString;  [Net.NetworkCredential]::new('', $s).Password | gcloud secrets create mongodb-uri --data-file=-
$s = Read-Host "Groq API key" -AsSecureString; [Net.NetworkCredential]::new('', $s).Password | gcloud secrets create groq-api-key --data-file=-
```

Let Cloud Run's service account read them:

```powershell
$sa = "$(gcloud projects describe PROJECT_ID --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
foreach ($n in 'jwt-secret','mongodb-uri','groq-api-key') { gcloud secrets add-iam-policy-binding $n --member="serviceAccount:$sa" --role=roles/secretmanager.secretAccessor }
```

## 7. Build and deploy to Cloud Run

`asia-south1` (Mumbai) is used here. Any region works.

```powershell
gcloud artifacts repositories create memory-journal --repository-format=docker --location=asia-south1
gcloud builds submit --config cloudbuild.yaml --substitutions=_VITE_GOOGLE_CLIENT_ID=WEB_CLIENT_ID,_REGION=asia-south1
gcloud run deploy memory-journal `
  --image asia-south1-docker.pkg.dev/PROJECT_ID/memory-journal/app:latest `
  --region asia-south1 --allow-unauthenticated `
  --min-instances 0 --max-instances 2 --memory 512Mi `
  --set-env-vars "ALLOWED_EMAIL=you@gmail.com,GOOGLE_CLIENT_IDS=WEB_CLIENT_ID" `
  --set-secrets "JWT_SECRET=jwt-secret:latest,MONGODB_URI=mongodb-uri:latest,GROQ_API_KEY=groq-api-key:latest"
```

`--allow-unauthenticated` only means Cloud Run doesn't add its own IAM check. The app
does its own: a Google ID token for `ALLOWED_EMAIL`, then short-lived session tokens.

The command prints the service URL. That is `SITE`. Now:

- add `SITE` and `SITE/` to the Web OAuth client (step 3)
- open `SITE/healthz` and check it returns `{"ok":true}`

To redeploy after code changes, run the `gcloud builds submit` and `gcloud run deploy` lines again.
Optional settings: `GROQ_MODEL` (default `llama-3.3-70b-versatile`) and `ALLOWED_ORIGINS`
(only needed if a site on *another* origin calls the API).

## 8. Cloudflare (optional, for your own domain)

The `*.run.app` URL already has HTTPS. To use your own domain through Cloudflare:

1. Cloud Run → **Manage custom domains** (or a global load balancer, in regions without domain mapping) → map `journal.yourdomain`.
2. In Cloudflare DNS, add the record Cloud Run shows, proxied (orange cloud), with SSL/TLS mode **Full (strict)**.
3. Redeploy with `TRUST_PROXY=2` added to `--set-env-vars`, so rate limits see the real client IP behind Cloudflare and Google's front end.
4. Add the new origin to the Web OAuth client, and use it as `EXPO_PUBLIC_API_URL`.

## 9. Phone app (EAS)

```powershell
npm install -g eas-cli
eas login
```

Then, in `apps/mobile`:

```powershell
eas init
```

`eas init` writes the project id into `app.json`. Commit that change.

```powershell
eas env:create --name EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID --value WEB_CLIENT_ID --environment development --environment preview --environment production --visibility plaintext
eas env:create --name EXPO_PUBLIC_API_URL --value SITE --environment development --environment preview --environment production --visibility plaintext
eas build --platform android --profile preview
```

The first build asks to generate an Android keystore: say yes. After that:

```powershell
eas credentials
```

Choose Android → `preview` (or `production`) → copy the **SHA1** into the Android OAuth client (step 3).

Install the APK from the link EAS prints. On the phone:

1. Enrol a fingerprint first (Settings → Security).
2. Open the app → **Start a new journal**:
   - Choose a passphrase.
   - Write down the recovery code. It is shown only once.
   - Choose a 6–12 digit PIN.
   - Confirm with your fingerprint.
3. **Settings → Google Drive backup → Sign in and turn on.** This uploads the encrypted
   journal and the key bundle (to Drive, and to the server's key vault).
4. On Wi-Fi, the app downloads the 23 MB search model by itself (or use **Settings → Smart search**).
5. **Settings → Nudges** to get reminders.

Use the `development` profile (`--profile development`) only if you want a dev client
for `npx expo start`. It needs its own Android OAuth client if EAS gives it a different keystore.

## 10. Use the website

Open `SITE`:

1. **Sign in with Google** using the project account.
2. Enter your passphrase, or the recovery code. It never leaves the browser.
3. Ask a question.

The first visit downloads the search model (23 MB, cached after that). The site locks
itself after 15 minutes idle. **Devices** lists every signed-in phone and browser; revoke
a lost one there.

---

## Running locally

These steps need no Google Cloud deploy.

Build the shared packages first:

```powershell
npm install
```

This also builds `packages/crypto` and `packages/core`.

Run the server, in-memory, with a throwaway secret:

```powershell
$env:ALLOWED_EMAIL='you@gmail.com'; $env:GOOGLE_CLIENT_IDS='WEB_CLIENT_ID'; $env:JWT_SECRET='local-only-0123456789abcdef0123456789abcdef'; npm run dev -w memory-journal-server
```

Run the website at http://localhost:5173. It proxies `/api` to :8080:

```powershell
Set-Content apps/web/.env "VITE_GOOGLE_CLIENT_ID=WEB_CLIENT_ID"; npm run dev -w memory-journal-web
```

Run the tests for every workspace:

```powershell
npm test
```

## What's verified, and what still needs a real phone

Verified here:

- Crypto test vectors, and tests for core, server, web and phone (`npm test`).
- The Android JS bundle compiles to Hermes bytecode.
- `expo-doctor` passes.
- The website runs under its CSP in a browser.
- Browser and Node produce identical MiniLM vectors.

Needs the first EAS build and a real phone:

- Google sign-in, which needs the OAuth clients above.
- Drive upload from the background task.
- ONNX Runtime on Hermes.
- How long Argon2id takes on the phone. It is pure JS: expect roughly 10–60 s for the
  passphrase and a few seconds for the PIN. If it's too slow, a native Argon2 module is the fix.
- The root-detection warning.

The Docker image has not been built locally, because Docker isn't installed on this PC.
Cloud Build (step 7) builds it.
