# NEST Workforce

The illustrated employee sign-in is at `/#login`. Company owners use `/#signup` and `/#company-login`. Company registration requires explicit configuration. See [setup and verification](docs/PORTAL_SETUP.md) and [SaaS implementation status](docs/SAAS_IMPLEMENTATION_STATUS.md) before enabling it.

Internal workforce management system for North Eastern Services for Technology India. The employee portal supports sign-in, assigned shift details, attendance, breaks, history, profile, password changes, and sign-out across devices. Signed JWTs authenticate requests, and MongoDB stores employee, attendance, and token revocation data.

## Development

For Google sign-in, configure [Firebase Authentication and Render](docs/FIREBASE_GOOGLE_SIGN_IN.md).

Requires Node.js 24 or later with npm and a reachable MongoDB database, such as MongoDB Atlas. Vite proxies browser API requests to Express during local development.

```powershell
Copy-Item .env.example .env
npm ci
```

Reuse your local `.env` if it already exists. Set `MONGODB_URI` to the Atlas URI with the intended database name. Set `JWT_SECRET` to a random signing secret and `SEED_EMPLOYEE_PASSWORD` to a unique temporary password of at least 14 characters. Generate a signing secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Set the seed employee ID, name, and email before running:

```powershell
npm run bootstrap:employee -w @nest/api
npm run dev
```

Open `http://localhost:5173` and sign in with the seed employee ID or email. Bootstrap creates a regular employee and is safe to rerun with the same ID. Remove the seed password from `.env` after provisioning. The API exposes `http://localhost:4000/health/live` and `http://localhost:4000/health/ready`. JWTs use an HttpOnly cookie, expire after 30 minutes, and can renew on authenticated reads for up to 12 hours after sign-in. `CLOUDINARY_URL` is optional backend configuration for the upcoming media workflow.

My Profile shows the employee's work details and assigned shift. Employees can update personal contact details, emergency contacts, and their photo. For new employees, bootstrap accepts optional `SEED_DESIGNATION`, `SEED_REPORTING_MANAGER`, `SEED_JOINING_DATE` (YYYY-MM-DD), `SEED_EMPLOYMENT_TYPE` (Full-time, Part-time, Contract, or Internship), and `SEED_WORK_MODE` (On-site, Hybrid, or Remote). Profile photos are resized and served privately from MongoDB.

## Super Admin

Fill the `SUPER_ADMIN_*` values in `.env` and set `SUPER_ADMIN_ENABLED=true`. The password must be at least 20 characters and no more than 72 UTF-8 bytes. Run:

```powershell
npm run bootstrap:super-admin -w @nest/api
```

Sign in with `SUPER_ADMIN_ID` or `SUPER_ADMIN_EMAIL` and the configured password. The password is hashed in MongoDB. The API matches the seeded admin against the enabled environment identity.

To rotate the password, edit `SUPER_ADMIN_PASSWORD` and rerun bootstrap. To rotate the ID or email, update the corresponding values, rerun bootstrap and restart the API. A successful credential change revokes earlier sign-ins. The bootstrap updates the single admin account, and an ID or email shared with a regular employee is rejected. Keep setup secrets in the developer's protected environment or secret manager. Only the bootstrap process needs the plaintext password.

Management accounts open the management workspace rather than the employee attendance check-in/out screen. Super Admins can create roles with a permission matrix and assign roles; HR and Admin have separate seeded permissions, and team, department, project and organization scopes are enforced by the API. Super Admin sees the employee directory and cannot access attendance or breaks. For other authorized managers, the management attendance view is read-only and supports date, employee, department, team and status filters. Other modules in the implementation checklist remain planned.

## Deployment

Deploy the frontend on Vercel, the API on two load-balanced Render instances, and use Atlas for MongoDB. Rate limits and JWT revocations are shared across the API instances. The root configuration and environment settings are described in the [deployment guide](docs/deployment.md).

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

CI runs a temporary MongoDB binary with disposable employees. The API smoke check runs with `node tests/workforce-smoke.mjs` and reads `SEED_EMPLOYEE_EMAIL` and `SEED_EMPLOYEE_PASSWORD` from the process environment. It changes the test employee's password, so use a fresh disposable account. Set `SMOKE_API_URL` and `SMOKE_WEB_ORIGIN` when using custom ports. Run `node tests/workforce-load.mjs` against a loopback MongoDB instance for the 50-employee load check.

To run the browser workflow against a running API, install the Playwright browser with `npx playwright install chromium`, set `E2E_EMPLOYEE_EMAIL` and `E2E_EMPLOYEE_PASSWORD` for a separate fresh employee, and run `npx playwright test`. The test starts the frontend if needed. Set `E2E_WEB_PORT` and the API's `WEB_ORIGIN` together when using a custom frontend port.

See the [architecture and schema design](docs/architecture.md), [API contract](docs/api-contract.md), [OpenAPI definition](docs/openapi.yaml), and [implementation checklist](docs/progress.md).
