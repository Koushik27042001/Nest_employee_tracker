# NEST Enterprise progress

## Phase zero

- [x] Create feature/saas-commercialization and inspect the repository.
- [x] [Architecture](SAAS_CURRENT_ARCHITECTURE.md), [feature inventory](EXISTING_FEATURE_AUDIT.md), [gaps](SAAS_GAP_ANALYSIS.md), [migration strategy](SAAS_MIGRATION_PLAN.md) and [sequence](SAAS_IMPLEMENTATION_ROADMAP.md).
- [ ] Operator-approved backup, isolated restoration and rehearsal before migration.

## Phase one and portal work

- [x] Opt-in platform connection and 13 control-plane schemas, plus verification and session records.
- [x] Separate database per new organization with an immutable generated name, shared driver pool, bounded handles and idle eviction on access.
- [x] Registered database, active organization, membership, subscription and owner checks on new workspace routes.
- [x] Illustrated sign-in and company sign-up. Preserve existing employee login, recovery, dashboard and personal workflows.
- [x] Code verification, registration and retriable provisioning with a seven-day trial.
- [x] Company owner introduction and department setup. Super Admin company totals and recent registrations.
- [x] Local isolation exercises using two companies. Browser checks with sample identities and a fresh employee.
- [x] Optional Google employee login and server-validated Turnstile integration.
- [ ] Configure and test external providers against the staging domain. Publish approved terms.
- [ ] Automate retry processing, welcome mail, owner recovery, organization switching, invitations, MFA and broader role grants.
- [ ] Add a full provisioning console, tenant health monitoring, subscription management and support workflows.
- [ ] Migrate each workforce module to explicit tenant repositories and validate cross-company isolation for every operation. The default NEST India installation is still independent.
- [ ] Implement tenant CRM, performance, exports, payroll and document lifecycle. Do not reuse unscoped workforce routes for new companies.
- [ ] Finalize hybrid pricing and entitlements, seat limits, purchase flow, Razorpay, reconciliation and invoices. Schema definitions alone do not process payments.
- [ ] Complete security, migration and operational reviews before external pilots or commercial deployment.

See [portal setup](PORTAL_SETUP.md). No production migration, live transactions, live support emails or deployment were performed.
