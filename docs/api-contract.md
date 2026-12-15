# API contract

Business routes are under `/api/v1`. Responses use `{ "data": ... }` on success and `{ "error": { "code": "...", "message": "..." } }` on failure. Requests receive an `X-Request-Id` header. Planned list responses include pagination metadata. Standard failures include 400 validation, 401 authentication, 403 authorization, 404 inaccessible or missing resource, 409 state conflict and 429 rate limit.

## Phase 1

| Method and path | Response |
| --- | --- |
| GET /health/live | 200 when the API process is serving |
| GET /health/ready | 200 when MongoDB responds and required indexes have initialized, otherwise 503 |

## Employee portal

For an active shift, checkout and both sign-out endpoints require a nonblank `reason` of up to 300 characters before eight net working hours. Breaks do not count. Missing reasons return 409 with `EARLY_EXIT_REQUIRED`. Confirming sign-out with a reason closes the shift and any open break. The attendance record stores `earlyExitReason` for early departures. Normal sign-out after eight hours leaves attendance unchanged.

Before check-in, signing out within eight hours of login requires a reason recorded in the audit log (409 with `LOGIN_REASON_REQUIRED` if omitted). Employees who already checked out for the business day or during the session can sign out without another reason. Super Admin is exempt.

| Method and path | Request and response |
| --- | --- |
| GET /api/v1/auth/csrf-token | Returns a CSRF token. Pass it in `X-CSRF-Token` for requests that change state. |
| POST /api/v1/auth/login | Accepts `identifier` and `password`. Returns the employee profile and a rotated CSRF token. |
| GET /api/v1/admin/status | Returns the authenticated Super Admin’s identity and verification requirement. Regular employees receive 403. |
| GET /api/v1/auth/session | Returns the signed-in profile or null when signed out. |
| POST /api/v1/admin/initial-password/:id | Super Admin only. Returns available=false when no initial password can be shown. Successful lookups return available=true with credentials and are audited. |
| GET /api/v1/auth/me | Returns the signed-in employee's profile and assigned shift. |
| PATCH /api/v1/profile/contact | Updates the signed-in employee's `personalEmail`, `mobile`, and `emergencyContact`. Each field accepts null to clear it. |
| PUT /api/v1/profile/photo | Accepts a JPEG, PNG, or WebP image up to 2 MB and returns the updated profile. |
| GET /api/v1/profile/photo | Serves the signed-in employee's private WebP photo. |
| DELETE /api/v1/profile/photo | Removes the signed-in employee's photo and returns the updated profile. |
| POST /api/v1/auth/logout | Ends the current session and returns 204. Early exit rules apply. |
| POST /api/v1/auth/logout-all | Revokes all sessions and returns 204. Early exit rules apply. |
| POST /api/v1/auth/change-password | Accepts `currentPassword` and `newPassword`, revokes existing sessions, and returns 204. |
| GET /api/v1/attendance/current | Returns the current shift record, business date and server time. |
| GET /api/v1/attendance/overview | Returns the current shift record and recent attendance history in a single response. |
| GET /api/v1/attendance/me | Returns up to 31 recent records, including breaks and elapsed, break, and net milliseconds. |
| POST /api/v1/attendance/check-in | Starts attendance and returns 201. Returns 409 for a duplicate or active record. |
| POST /api/v1/attendance/check-out | Ends attendance. Pass `closeBreak: true` to close an active break in the same operation. |
| POST /api/v1/breaks/start | Accepts a supported `category` and returns 201. |
| POST /api/v1/breaks/end | Ends the active break. |
| GET /api/v1/breaks/me | Returns recent attendance records with their break history. |
| GET /api/v1/management/attendance | Returns a scoped, paginated workforce attendance roster. Supports date, employee ID, department, team and status filters; requires `attendance.view`. |
| GET /api/v1/management/workforce | Returns a scoped employee roster; requires `employee.view`. |
| GET /api/v1/admin/roles | Returns built-in role templates and configured custom roles; requires `role.manage`. |
| GET /api/v1/admin/permissions | Returns the module/action permission catalog supported by the API; requires `role.manage`. |
| POST /api/v1/admin/roles | Creates a custom role with category, permissions and access scope. Custom role creation is Super Admin-only. |
| PUT /api/v1/admin/employees/{employeeId}/role | Assigns a role and revokes existing sessions for that employee. Assignments cannot grant access beyond the actor's permissions or scope. |
| POST /api/v1/admin/employees | Super Admin creates an active agent or management employee with an assigned role and shift. The response includes the initial password, which the API returns only at creation. |

## Employee and management expansion

| Resource | Operations |
| --- | --- |
| /auth/forgot-password, /auth/reset-password, /auth/activate-account | Password recovery and guided activation |
| /auth/sessions | Session lifetime and renewal metadata |
| /employees | Scoped directory and employee updates. Creation returns initial credentials. For older pending accounts, the activation endpoint issues a token for `/auth/activate-account`. Role changes use the dedicated role assignment endpoint. |
| /attendance/corrections | Request, list, approve and reject corrections |
| /leaves, /leave/policies, /leave/balances/me | Apply, list, approve, reject, cancel and balance access |
| /tickets | Create, list, message, resolve, reopen and close |
| /departments, /teams, /projects, /campaigns | Scoped resource CRUD |
| /shifts, /shifts/:shiftId/assignments, /holidays | Shift, assignment and holiday administration |
| /notifications, /announcements | Recipient notifications and organization announcements |
| /collections | Collection record entry and dashboard access |
| /live/attendance | Live active-attendance snapshot |
| /reports/summary, /reports/export | Workforce dashboard and CSV export |
| /audit-logs, /settings | Append-only audit history and system settings |

Authentication uses credentialed requests with a signed JWT in the HttpOnly `nest.auth` cookie. State-changing business operations require an allowed origin and a CSRF header.

API rate limits are shared across replicas. A request above its quota returns HTTP 429 with the `RATE_LIMITED` error code, `RateLimit` metadata, and `Retry-After` in seconds. The deployment guide lists the applicable quotas.

Super Admin login requires the configured identity and password. Super Admin password changes use the developer bootstrap command.
