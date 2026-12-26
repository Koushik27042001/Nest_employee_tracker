# Google sign-in with Firebase Authentication

The portal uses Google's browser button. The API verifies the Google credential, looks up the employee, exchanges the credential directly with [Firebase Authentication](https://firebase.google.com/docs/reference/rest/auth#section-sign-in-with-oauth-credential) and checks the response before issuing a NEST cookie. The API discards Firebase tokens. There is no service account, client secret, Firebase database or private key to upload.

## 1. Firebase

1. In the [Firebase console](https://console.firebase.google.com/), select the project. In Project settings → General → Your apps, register a Web app if you do not have one. Firebase Hosting is optional.
2. In Authentication → Sign-in method, enable Google, choose the project support email and save. See [Google provider setup](https://firebase.google.com/docs/auth/web/google-signin).
3. Under Authentication → Settings → Authorized domains, add `portal.nestindia.net`. Add `localhost` for local tests in a development project.
4. In Project settings → General → Your apps → Web app → SDK configuration, copy `apiKey` as FIREBASE_WEB_API_KEY. For Render use a key from the same project authorized for the Identity Toolkit API. A browser-referrer-only restriction will block server requests. Prefer a separate API-restricted key for the backend if your browser key already has referrer restrictions. Review [Firebase API keys](https://firebase.google.com/docs/projects/api-keys).

## 2. Google Cloud

Open [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) in that same project. Select the web OAuth client associated with the Firebase Google provider. Match its client ID to the Firebase provider’s Web SDK configuration. Copy the full ID ending in `.apps.googleusercontent.com` as GOOGLE_CLIENT_ID.

Add `https://portal.nestindia.net` to Authorized JavaScript origins. Use the exact address where the sign-in form runs, without a path or fragment. For development add `http://localhost` and `http://localhost:5173` if needed. Keep existing Firebase redirect URIs. The NEST button uses a JavaScript callback. Check branding, consent audience and test-user eligibility. See [Google client settings](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid).

## 3. Render and Pages

Open the Render workforce API service → Environment. Add the two values below, replacing the examples. Keep the existing database, JWT, origin, email and Turnstile settings. Do not paste a service account JSON or OAuth secret.

```dotenv
GOOGLE_CLIENT_ID=REPLACE_WITH_WEB_CLIENT_ID.apps.googleusercontent.com
FIREBASE_WEB_API_KEY=REPLACE_WITH_PROJECT_API_KEY
```

Confirm WEB_ORIGIN is `https://portal.nestindia.net`. Save and deploy the API revision that includes this change. Existing Blueprint services may need the values entered manually. See [Render environment settings](https://render.com/docs/configure-environment-variables).

Deploy the matching web revision through the existing Pages workflow after review. Confirm VITE_API_ORIGIN points to the deployed API. Previously deployed frontend builds that read VITE_GOOGLE_CLIENT_ID must be replaced once. Future Google settings changes take effect on API restart and portal reload.

## 4. Verification

The live portal requests [the public provider settings](https://api.nestindia.net/api/v1/auth/providers) before a session exists. An HTTP 401 here means the request is being blocked before the public settings can load. Check the deployed API revision, custom domain and proxy rules. The current endpoint returns HTTP 200 even with no Google configuration.

Company signup and owner sign-in require `COMPANY_WORKSPACES=true` on the API and MongoDB permissions for the company platform and tenant databases. See [portal setup](PORTAL_SETUP.md). Google signup verifies the address through Google and Firebase, then gives the owner ten minutes to complete the profile and choose a backup password. Existing owners use the company sign-in page. Employee sign-in still requires an eligible employee record.

1. Check the API's `/health/ready` and `/api/v1/auth/providers`. The second endpoint returns only a public Google client ID or null. It reports configuration presence, not a successful provider login.
2. Open the portal in a private browser window, complete Turnstile if enabled, and use Continue with Google with an active employee's official Gmail or Workspace mailbox. Confirm the employee dashboard loads, then reload and sign out.
3. Check Firebase Authentication → Users for that account. Verify that an unregistered user, suspended user and Super Admin cannot use this flow. Company owners keep their separate sign-in. Password sign-in stays available if Firebase fails.
4. A missing button usually indicates an old build, a null provider response, an API origin mismatch or a blocked Google script. For an origin error check Google Cloud's JavaScript origins. For a Firebase outage message check the API key, Google provider, domain and client project match. Never log login credentials, tokens or keys.
5. To disable Google login remove the two Render values and redeploy the API. This does not revoke previously issued NEST sessions.
