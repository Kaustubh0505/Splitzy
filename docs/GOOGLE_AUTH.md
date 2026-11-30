# Google sign-in setup

Google sign-in uses the existing MongoDB users and Splitzy session cookies. Email/password sign-in remains available. Existing password accounts are never merged automatically by email.

## 1. Create the Google client

In [Google Cloud Console](https://console.cloud.google.com/auth/clients), configure the consent screen for Splitzy and create an OAuth client with application type **Web application**. Request only `openid`, `email` and `profile`. If the app is in testing mode, add the Google accounts you will use to the consent screen's test-user list.

Register both exact **Authorized redirect URIs**:

```text
http://localhost:3100/api/v1/auth/google/callback
http://127.0.0.1:3100/api/v1/auth/google/callback
```

These are frontend URLs, not the API's port 4100. This server authorization-code flow does not require an Authorized JavaScript origin. Do not create a service account or provide a Google password.

## 2. Enter credentials locally

The ignored root `.env` has placeholders for these keys:

```dotenv
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI=http://localhost:3100/api/v1/auth/google/callback
```

Replace the ID and secret with the Web application's credentials. Enter the secret locally; never paste it into chat or commit `.env`. Keep your existing MongoDB URI and JWT secret. The callback setting must match `APP_ORIGIN` plus `/api/v1/auth/google/callback`.

Restart `npm run dev` after saving. Google sign-in is disabled when both credential values are blank, even if the default callback is present. A partial credential pair or invalid configured callback produces a startup error. Public `/api/v1/config` exposes only `demoMode` and `googleAuthEnabled`, never credentials.

Open the app using `http://localhost:3100` or `http://127.0.0.1:3100`. Splitzy selects the registered callback matching the initiating browser origin and keeps host-specific cookies. Stay on the same address during a round trip. Other local origins, including IPv6 loopback, cannot start Google sign-in. Both listed callbacks must be registered in Google.

## 3. Test in regular Chrome

Use a regular Chrome window with cookies enabled, not an embedded preview browser.

1. Choose **Continue with Google** on login or registration with an unused Google email. Confirm that you return to Splitzy signed in. Sign out and repeat: the same user and groups must remain.
2. For an existing password account, sign in using its password. Open **Account settings** from your name in the navigation, enter your Splitzy password, then choose **Connect Google**. Select a Google account with the same email. Confirm that Google shows as connected and the existing groups remain. Sign out and verify Google sign-in.
3. Repeat from `127.0.0.1:3100`. Check cancellation and an invitation or group-detail return destination.

When Continue with Google matches an unlinked password account, Splitzy asks for the existing password on the Sign in or Sign up screen. The browser-bound confirmation expires after ten minutes. Successful confirmation connects Google to the existing user and opens the original destination. Linking from Account settings requires the same active session at the callback. Refresh rotation within that session remains supported. Google-only accounts have no password. Provider unlinking and password reset are outside this implementation.

A `redirect_uri_mismatch` means the exact callback used is missing from Google Cloud. An unavailable button means configuration is incomplete or the app has not restarted. Access-denied screens may require adding your Google account as a test user. Expired or browser-mismatched attempts require starting again in the original browser; attempts expire after ten minutes and cannot be replayed.

## Implementation and storage

- `POST /api/v1/auth/google/start`: origin-checked authorization URL.
- `POST /api/v1/auth/google/link`: authenticated, password-confirmed linking URL.
- `POST /api/v1/auth/google/confirm-existing`: verifies the existing password, links Google, and signs in.
- `POST /api/v1/auth/google/cancel-existing`: invalidates the pending browser confirmation.
- `GET /api/v1/auth/google/callback`: consumes the browser-bound attempt and redirects safely.
- `GET /api/v1/auth/providers`: authenticated password/Google booleans.

Authorization uses PKCE S256, random state and nonce. Google's official library verifies ID-token signature, audience, issuer and time claims; Splitzy also requires a matching nonce and verified email. Google access/refresh tokens are not stored, returned to the browser or used for API access. Existing Splitzy access/refresh cookies, rotation, logout and rate limiting remain in use.

Startup initializes an additive unique partial index on the private Google subject and a TTL index on OAuth attempts. Existing users, IDs, expenses and groups are preserved. Attempts hold a verifier and hashed state/browser binding/nonce for at most ten minutes; expiry is checked before use even if MongoDB has not removed the TTL document yet. A provider subject never appears in public user responses.

Callbacks and raw provider failures are excluded from application logs. Future reverse proxies or hosting request logs must also omit callback query strings. No production deployment or Google Cloud account changes are performed by this implementation.

## Automated verification

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
PLAYWRIGHT_CHANNEL=chrome pnpm exec playwright test tests/e2e/google.spec.ts
```

API tests use disposable local MongoDB and mocked Google exchanges. ID-token tests verify locally signed RSA fixtures with the actual Google library. Google UI tests mock every API and Google authorization request, so they can run without Google credentials or Atlas writes. Other existing browser tests create accounts and groups: run those only against the local demo, not your personal Atlas app.

Live Google sign-in and linking remain pending until real credentials are configured and a regular Chrome round trip is completed.

References: [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect).
