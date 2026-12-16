# Website Management deployment

NEST_INDIA is a static GitHub Pages site. The Tracker API writes to the existing MONGODB_URI database through WebsiteRecord (websiterecords). No browser has database credentials. The module is in apps/api/src/website. The workforce router provides the signed cookie session, revocation checks, CSRF, role resolver and shared rate limits. The public router uses an active employee lookup for feedback. Keep these dependencies behind adapters if extracting the module later.

The role-protected Website Management dashboard groups review moderation, private employee-linked feedback, enquiries, blogs, vacancies, site content, applications, and interviews. Admins can publish a public testimonial only by approving a submission with explicit `publishConsent`; employee-linked feedback remains private and appears only to the reviewed employee after approval. Published articles are served only when their status is approved.

## Production custom-domain deployment

The tracker portal at https://portal.nestindia.net uses the API at https://api.nestindia.net. Set Render `WEB_ORIGIN` to `https://portal.nestindia.net`, `WEBSITE_ORIGIN` to `https://nestindia.net`, and `CROSS_SITE_COOKIES` to `true`. Set the Tracker Pages variable `VITE_API_ORIGIN` to `https://api.nestindia.net` and rebuild Pages so the API address is included in the JavaScript bundle. The previous GitHub Pages origin is not authorized by this single-origin CORS configuration.

Verify both DNS records and TLS certificates and check the API readiness endpoint after deployment. Update the Render environment and redeploy the service when changing the portal or API domains.

## Deployment checklist

1. Back up Tracker MongoDB and the current production deployment settings. Keep both previous releases available. The removed local website backend sources are outside both repositories in website-legacy-backup. They contain no database export. If a Supabase project ever ran, export its records privately, reconcile employee identifiers and consent, and verify counts before decommissioning it. There is no automatic import or remote deletion.
2. Configure both repositories for GitHub Pages using Actions. Set the website custom domain to nestindia.net and the Tracker Pages custom domain to portal.nestindia.net. Set api.nestindia.net as the Render API custom domain. Apply the DNS records supplied by each host, remove conflicting records and wait for trusted certificates. Enforce HTTPS on both Pages sites. Redirect alternate website hosts to the canonical apex before displaying forms. Changing WEB_ORIGIN cuts off the old portal origin. Coordinate the portal and API deployment in one maintenance window.
3. Register a Cloudflare Turnstile widget for nestindia.net. Keep its secret on the API only. Ensure site policy and network filters allow the Cloudflare challenges script and frame and HTTPS requests to the API. Allow at least 3 MiB JSON requests at the proxy. Configure TRUST_PROXY_HOPS for the actual trusted ingress chain. The Render template assumes one hop.
4. Keep the existing JWT_SECRET, MONGODB_URI, Cloudinary and super-admin settings. Use Node 24 and the existing Tracker setup in README.md. The MongoDB user needs index creation and document read/write access. Never point staging at production.

## Environment

| Host | Variable | Value |
| --- | --- | --- |
| Tracker API | NODE_ENV | production |
| Tracker API | WEB_ORIGIN | https://portal.nestindia.net |
| Tracker API | WEBSITE_ORIGIN | https://nestindia.net |
| Tracker API | CROSS_SITE_COOKIES | true |
| Tracker API | TURNSTILE_SECRET | Matching private widget secret |
| Tracker API | WEBSITE_REVIEW_EMPLOYEES | Comma-separated public opt-in Tracker employee IDs with exact case |
| Tracker API | RESEND_API_KEY and EMAIL_FROM | Resend API key and verified sender required for password-reset email and optional website enquiry email |
| Tracker Pages variable | VITE_API_ORIGIN | https://api.nestindia.net |
| Website Pages variables | API_ORIGIN and PORTAL_ORIGIN | https://api.nestindia.net and https://portal.nestindia.net respectively |
| Website Pages variable | TURNSTILE_SITE_KEY | Public widget key |

Use origins without trailing slashes. Set Pages variables under repository Actions variables. The website workflow writes public config into the artifact and updates the staff redirect. The checked-in key is empty so copying the directory directly leaves submissions disabled. An empty review list hides every employee. Missing email settings leave a saved enquiry and manual email fallback. Add optional email settings directly on Render. Existing services need their environment updated even if the blueprint has changed.

## Release and verify

1. Run npm ci, npm run lint, npm run typecheck, npm test and npm run build in Tracker. Run node tests/website-smoke.mjs with Chrome and both project folders side by side. This last check intercepts requests locally. The website API tests mock MongoDB, rate limiting and CAPTCHA.
2. Deploy Tracker API using render.yaml. Build with npm ci --include=dev and npm run build -w @nest/api. Start with npm run start -w @nest/api. Check https://api.nestindia.net/health/ready for HTTP 200 after indexes initialize. Verify the proxy preserves Origin and forwards the client IP correctly.
3. Deploy Tracker Pages. Sign in as Super Admin. Under Roles, create an organization-scoped management role with website.manage for trusted editors. Assign it through the existing account workflow. Reauthenticate after role changes. Verify a regular employee cannot access Website Management. All editors can see private submissions and download resumes.
4. Deploy website Pages. Test on real staging domains with corresponding origins and a separate widget first. Check the staff redirect and confirm the network panel shows no cookies on website requests. Submit one enquiry, review, application with a small PDF, and interview registration. Verify exactly one pending record each. Confirm delivery to the business inbox when configured. Never test with real applicant data.
5. In Website Management open each record, save an internal response and change status. Notes do not send messages. Confirm the intended employee alone sees approved feedback in My profile outside the management group. Reject it to remove it. Verify resume download and audit history. PDF checks cover size and structure only. Treat uploads as untrusted and scan before opening. Set an organizational retention and backup policy for private records.
6. Create, edit, approve and reject a vacancy, blog and content item. Check careers and home after each refresh. Only the latest 50 approved entries per feed appear. Content entries are plain text company updates. Existing static sections remain in HTML. Interview registration captures availability and does not book a calendar slot.
7. Confirm missing or invalid CAPTCHA fails, incorrect origins cannot submit, missing CSRF fails on admin writes, and competing edits return 409. Public submissions are limited to 15 attempts per source per 15 minutes. Monitor 429, 503, mail failures and readiness. Do not log form bodies, cookies or tokens.

## REST contract

All paths below start with /api/v1/website. Successful JSON responses wrap results in data.

- GET /public/employees returns allowed names and opaque record IDs. GET /public/{vacancies,blogs,content} returns approved titles and bodies.
- POST /public/{reviews,enquiries,applications,interviews} uses JSON containing fields, captcha and an optional empty website honeypot. The strict field schemas are in models.ts. Resumes use base64 PDF up to 2 MiB. Public writes have no ambient authority and require the exact website Origin. They reject cookies.
- GET /my-reviews uses the employee session and returns up to 50 approved reviews for that account.
- GET /admin?kind=enquiries&page=1 lists 20 records per page. GET /admin/{id}/resume downloads the private file. POST /admin creates a pending publication from kind and fields containing title and body. PATCH /admin/{id} takes revision, status, note and optional publication fields. Submission originals are immutable. Status values are pending, approved and rejected. Edits and status changes append actor and time to embedded history. Download events are recorded too.
- Admin requests use credentials include. For writes fetch /api/v1/auth/csrf-token first and send data.token in X-CSRF-Token with the portal Origin. Existing session idle and absolute limits apply.

## Rollback

Disable new submissions by removing the Turnstile secret and restarting the API. Restore the previous static and portal artifacts, then the compatible API release and origin settings. Recheck login, attendance, health and contact fallback. Retain the website collection and backups for reconciliation. Do not restore an old workforce database over new attendance records. Revoke old backend credentials after migration verification.
