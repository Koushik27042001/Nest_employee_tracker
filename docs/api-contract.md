# API contract

Business routes are under `/api/v1`. Responses use `{ "data": ... }` on success and `{ "error": { "code": "...", "message": "..." } }` on failure. Requests receive an `X-Request-Id` header. Planned list responses include pagination metadata. Standard failures include 400 validation, 401 authentication, 403 authorization, 404 inaccessible or missing resource, 409 state conflict and 429 rate limit.

## Phase 1

| Method and path | Response |
| --- | --- |
| GET /health/live | 200 when the API process is serving |
| GET /health/ready | 200 when MongoDB responds and required indexes have initialized, otherwise 503 |

## HR reports and payroll

The built-in HR role and Super Admin can use the following routes under `/api/v1`. Employee activity and payroll CSV files are generated locally from the filtered report, including all pages. Times are in Asia/Kolkata. Sign-in history begins when the recording feature is deployed. Closing a tab and session expiry produce no explicit logout event.

| Route | Behavior |
| --- | --- |
| GET /hr/activity?kind=sessions&month=YYYY-MM | Returns explicit login and logout events, including sign-out everywhere and password changes. |
| GET /hr/activity?kind=attendance&month=YYYY-MM | Returns working time, breaks, check-in and checkout for the selected business month. |
| GET /hr/payroll?month=YYYY-MM | Returns employee choices and the draft and issued register. |
| PUT /hr/payroll | Saves a monthly draft for an employee object ID. Send revision 0 to create, or the last saved revision to edit. Input fields are basic, allowances, bonus and deductions in integer paise, plus an optional note. The API calculates gross and net. |
| POST /hr/payroll/:id/issue | Pass the reviewed revision. Publishes that exact draft to the employee. A stale revision or previously issued slip returns 409. |
| GET /payslips/me | Each authenticated employee can retrieve only their own issued payslips. |

HR enters amounts manually. Issuing a payslip publishes it in the portal and does not initiate a payment, send email, or calculate statutory deductions. Issued records are locked against edits. Employees can print or save an individual payslip as PDF.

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
| GET /api/v1/management/attendance | Returns a scoped, paginated workforce attendance roster with status, check-in/out, break records and elapsed/break/net durations. Supports date, employee ID, name/email search, department, team and status filters; requires `attendance.view`. |
| GET /api/v1/live/attendance | Returns active attendance records only for employees in the caller's permitted roster. Team Leaders and RMs are limited to their assigned agent reporting scope. |
| GET /api/v1/management/workforce | Returns a scoped employee roster; requires `employee.view`. |
| GET /api/v1/employees?page=&search=&department=&team=&status= | Returns a paginated employee directory filtered within the caller's access scope, including a `hasNext` pagination flag; requires `employee.view`. |
| GET /api/v1/employees/reporting-managers | Returns active management employees available as reporting-manager choices within the caller's scope; requires `employee.view`. |
| GET /api/v1/employees/{employeeId}/details | Returns the employee profile and attendance history within the caller's access scope. HR and Super Admin also receive payroll, support-ticket and account-activity records. Reads are audited. |
| GET /api/v1/admin/roles | Returns built-in role templates and configured custom roles; requires `role.manage`. |
| GET /api/v1/admin/permissions | Returns the module/action permission catalog supported by the API; requires `role.manage`. |
| POST /api/v1/admin/roles | Creates a custom role with category, permissions and access scope. Custom role creation is Super Admin-only. |
| PUT /api/v1/admin/employees/{employeeId}/role | Assigns a role and revokes existing sessions for that employee. Assignments cannot grant access beyond the actor's permissions or scope. |
| POST /api/v1/admin/employees | Creates an active employee with an assigned role, shift and optional `reportingManager` employee ID. The manager must be active, have a management role and be within the creator's scope. Super Admin also receives the initial password, which the API returns only at creation. |
| PUT /api/v1/employees/{employeeId} | Updates employee details, including setting or clearing `reportingManager`; the manager must be active, in scope and not the employee being updated. |

## Employee and management expansion

| Resource | Operations |
| --- | --- |
| /auth/forgot-password, /auth/reset-password, /auth/activate-account | Password recovery emails one-time, hashed, 60-minute links; reset invalidates existing sessions. Recovery requires Resend configuration. |
| /auth/sessions | Session lifetime and renewal metadata |
| /employees | Scoped searchable directory and employee details/updates. Creation returns initial credentials. For older pending accounts, the activation endpoint issues a token for `/auth/activate-account`. Role changes use the dedicated role assignment endpoint. |
| /attendance/corrections | Request, list, approve and reject corrections |
| /leaves, /leave/policies, /leave/balances/me | Apply, list, approve, reject, cancel and balance access. Agent requests require an assigned TL and RM, start in `pending-tl`, move to `pending-rm` after TL approval, and become `approved` or `rejected` after RM review. Management employee requests remain `pending` for HR review. |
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
