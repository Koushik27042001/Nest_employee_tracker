# Portal setup and verification

## Local use

Use the existing repository development commands. Keep the original workforce database in MONGODB_URI. For a company pilot use an isolated staging instance. Do not use production credentials in tests.

- Employee login uses the portal root or #login. Existing employee ID, email, password, password reset and sign-out routes remain in place.
- #signup starts company email verification. #company-login signs in a company owner. #company shows the current owner workspace. Company credentials cannot be used to obtain a legacy workforce session.
- The Terms link opens a way to request the applicable agreement. Replace this with the approved public terms when available. No unrelated third-party legal pages are used.

## Configuration

|Server setting|Build setting|Purpose|
|---|---|---|
|COMPANY_WORKSPACES=true|VITE_COMPANY_WORKSPACES=true|Initialize company databases and expose the Super Admin Companies menu. The API switch controls access.|
|RESEND_API_KEY and EMAIL_FROM|None|Send the registration code from a verified sender. Use separate staging credentials.|
|GOOGLE_CLIENT_ID and FIREBASE_WEB_API_KEY|None for Google|See [Firebase setup](FIREBASE_GOOGLE_SIGN_IN.md). The portal loads the public client ID from the API at runtime.|
|PORTAL_TURNSTILE_SECRET|VITE_PORTAL_TURNSTILE_SITE_KEY|Use a dedicated Cloudflare widget for the portal hostname. Configure both sides together.|

Configure public VITE values as repository variables for the Pages build, and server settings in the API hosting environment. Do not put secret keys into VITE variables. Restart the API and rebuild the frontend after changes. The public website has separate Turnstile configuration. For a staged rollout verify the widget and matching server secret together before enabling external signups. When the portal secret is missing the existing password flow remains unchallenged.

Google Identity Services renders the provider button when both Render values are configured. The API verifies signed credentials with Google's public keys, issuer, audience, age and email claims. Only eligible existing employees with verified Gmail or hosted Workspace addresses proceed to Firebase Authentication. Firebase can create an Authentication user on first sign-in. NEST does not create an employee or grant company owner or Super Admin access through this route. Review identity linking and address reassignment before production. See [Google token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) and [Turnstile validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).

## Database access

The platform is opt-in. The MongoDB user needs access to the dedicated nest_saas_platform database and the ability to create and index the intended nest_tenant_<ObjectId> databases. The application rejects a reserved name for the legacy database when starting the platform. Existing workforce operations still target the original database.

Server-side CompanySession records contain a token digest, owner ID, organization ID and 30-minute expiry. The browser receives an HTTP-only cookie. The company endpoints inherit origin and CSRF checks on writes. Access requires a current session, active user, active owner membership, active organization, registered database at schema version 1 and current trial or paid term. The company cookie is independent of the employee cookie. Sign out of both when using both identities.

## API under /api/v1

|Method and route|Behavior|
|---|---|
|POST /company/code|Send an eight-digit registration code. It expires after ten minutes or five incorrect attempts.|
|POST /company/signup|Consume the code and submit company details, owner and password. Provision the workspace and trial.|
|POST /company/login|Authenticate a registered owner. Retry incomplete provisioning where eligible.|
|GET /company/workspace|Read the name, subscription status, expiry and department names for the verified organization.|
|POST /company/departments|Create a department by name. Duplicate names are normalized within the company.|
|POST /company/logout|Delete the session and clear the owner cookie.|
|GET /admin/companies|Legacy Super Admin only. Read registration and subscription counts and the 25 most recent companies.|

Provisioning writes a durable job, claims it with a two-minute lease, creates indexes and workspace settings, then inserts owner membership and a seven-day trial. Retries reuse the registry and existing trial. Failed jobs retry on owner sign-in. This first implementation runs provisioning during a request. A separately deployed worker and automatic retries are outstanding.

## Verification

After installing dependencies, build the API and run the isolated test with a local mongod executable. The script creates a fresh temporary data directory, binds only to loopback and intercepts Resend requests in-process. It ignores the application MongoDB URI. The optional browser run needs Playwright Chromium, port 5193 and a local build configuration with no remote VITE_API_ORIGIN. The disposable database directory can be removed after the run.

```powershell
npm run build -w @nest/api
$env:MONGO_BINARY = "C:\path\to\mongod.exe"
node tests/company-smoke.mjs --browser
```

Run npm run lint, npm run typecheck, npm test and npm run build as normal. Confirm real Google, Turnstile, sender delivery, hostname, cross-site cookies, provider rejection and replay behavior in staging before opening registration. No payment provider is enabled by this setup.
