# Feature inventory at phase zero

Working means an implementation and an existing exercise path were located. It does not certify a live deployment.

|Area|Classification|Evidence and boundary|
|---|---|---|
|Password login, recovery, logout, activation, change password|Working, preserve|workforce/routes.ts, jwt.ts, password-reset-email.ts, personal and browser tests|
|Super Admin bootstrap, roles and permissions|Working, requires tenant integration|super-admin.ts, management.ts, module scope queries, management.test.ts|
|Employee directory, creation, supervisor assignments, suspension and archival|Working, requires tenant integration|modules.ts, management.ts, account-access.spec.ts|
|HR records, birthdays, holidays, shifts, team setup|Working, requires tenant integration|management.ts, modules.ts, holiday-calendar.spec.ts|
|Check-in, breaks, early exit, attendance, activity and history|Working, requires tenant integration|routes.ts, hr.ts, time.ts, workforce smoke and dashboard tests|
|Leave, attachments, balances and tickets|Working, requires tenant integration|modules.ts, requests.tsx and attachments tests|
|Payroll rules, approvals, salary reports and payslips|Working, requires tenant integration|payroll.ts, payroll-calculation.ts, payroll-ui.tsx and index/calculation tests|
|Profile, personal workspace, departmental reports, charts and exports|Working, requires tenant integration|profile.ts, employee-profile.tsx, dashboard.tsx and activity.tsx|
|Notifications, announcements and organization setup|Incomplete|API resources in modules.ts, no complete new-company onboarding flow|
|Website publishing, reviews, contact, guides and Aegis|Working, preserve|website routes and controllers, aegis.ts and website tests. Keep NEST-owned content separate|
|Full CRM and performance reviews|Missing|Campaigns, collection records and attendance analytics do not constitute these modules|
|Company registration, separate tenant databases, owner sessions, subscription administration|Missing|Default database and employee identity only|
|Google login, portal Turnstile and enforced MFA|Missing or incomplete|Website CAPTCHA and MFA fields do not protect portal sign-in|
|Billing, recurring payments, verified webhooks, invoices and reconciliation|Missing|No subscription or payment processor in this baseline|

No existing route or collection is designated for deletion. The current API contract and OpenAPI documents should be checked against mounted routes before each conversion.
