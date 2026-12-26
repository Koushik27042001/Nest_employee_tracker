# Implementation sequence

1. Add an opt-in platform database and bounded tenant handles. Test server-derived names, active memberships, isolation and expiry before writing tenant routes.
2. Keep existing workforce login, recovery and dashboards. Add the requested centered login and company registration, email verification and a separate company session. Add optional Google and Turnstile with server verification. Keep registration gated until its dependencies are configured.
3. Validate provisioning restart, owner access and company setup in staging. Verify two companies with identical business identifiers. Complete invitations, MFA and role switching.
4. Convert existing modules to tenant-bound repositories one vertical slice at a time. Start with directory and attendance, then requests and documents, payroll, reports, CRM and performance. Test every read, write and export in two databases.
5. Approve hybrid package terms. Add seat enforcement, Razorpay test mode, verified idempotent webhooks, reconciliation and invoices. Keep paid status unavailable until verified server events exist.
6. Rehearse the NEST India migration, prove rollback, review privacy and retention, pilot with explicit approval and monitor before commercial release.
