# Implementation checklist

- [x] Phase 1. Architecture, API and schema design, workspace, dependency health checks, development infrastructure and CI.
- [x] Phase 2. JWT authentication, activation and reset, bootstrap administrator, dynamic RBAC and audit. MFA is not enabled.
- [x] Phase 3. Employees, departments, teams, projects, campaigns, shifts and holidays.
- [x] Phase 4. Attendance, breaks, corrections and live workforce board.
- [x] Phase 5. Leave policies, balances, approvals and helpdesk.
- [x] Phase 6. Notifications, announcements, collections, dashboards, analytics and exports.
- [ ] Phase 7. End-to-end verification, deployment configuration, restoration tests and operational documentation.

## Foundation and employee portal

The workspace adds `apps/api`, `apps/web`, `packages/shared`, CI, a lockfile, and an environment template. Vercel serves the frontend and rewrites API requests to the native Render service. The API serves `GET /health/live` and `GET /health/ready` with request IDs, security headers, a configured credentialed CORS origin and sanitized errors.

The employee portal adds a regular employee bootstrap, ID/email sign-in, JWT cookie authentication, CSRF checks, self-service password change and revocation, and a responsive React dashboard. MongoDB stores employees and attendance records. Partial unique indexes prevent duplicate active attendance records, and single-document state transitions guard breaks and attendance. Attendance history, profile, assigned shift and live timers use the authenticated API.

The deployment uses MongoDB for token revocation and an indexed attendance workflow. Local and CI checks cover lint, TypeScript, unit and integration tests, the production build, an HTTP smoke suite, a Playwright employee workflow, and a 50-employee concurrent load check. Hosted Vercel, Render, and Atlas verification remains pending.

The management foundation routes management roles away from employee check-in/out, exposes scoped attendance monitoring, and supports a Super Admin permission matrix with server-enforced role scopes and safe role assignment. MFA is intentionally disabled. Verify password recovery delivery, deployment credentials, database restoration, and browser/load checks in the target environment before production use.
