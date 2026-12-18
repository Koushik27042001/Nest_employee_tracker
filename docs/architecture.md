# NEST Workforce architecture

The npm workspace contains a React SPA in `apps/web`, an Express API in `apps/api`, and shared TypeScript contracts in `packages/shared`. In production, Vercel serves the SPA and proxies API requests to Render, and MongoDB Atlas persists workforce data and JWT revocations. Private object storage is planned for attachments. Use UTC for timestamps and Asia/Kolkata as the default display and business timezone.

API routes validate inputs, verify JWTs, and authorize the requested operation and resource before calling services. Services own business rules and transactions. Repositories construct explicit query filters. The planned Socket.IO service will verify the JWT and derive room membership server-side. Clients will refetch REST state after reconnection.

## Data model

| Collections | Relationships and invariants |
| --- | --- |
| users, employeeCategories, roles, permissions, counters | Users reference a category, roles, department, team and manager. Unique uppercase employee ID and normalized email. Atomic category counters generate IDs. Roles reference permissions and explicit access scopes. |
| departments, teams, projects, campaigns | Teams belong to departments and reference leaders and operations heads. Campaigns reference projects. Index user department and team IDs. |
| shifts, shiftAssignments, holidays, breakPolicies | Effective-dated assignments link shifts to employees. Shifts reference holiday calendars and break policies. |
| attendanceRecords, breakRecords, attendanceCorrections | Attendance references assigned shift and employee. Unique employee/business date and partial unique active employee index. Breaks reference attendance with a partial unique index for one active break. Close break and attendance in a transaction. Corrections reference the affected record and decision-maker. |
| leaveTypes, leavePolicies, leaveBalances, leaveRequests | Balance is unique by employee, type and allocation period. Requests contain approval history; agent requests retain assigned TL/RM references and proceed through `pending-tl` and `pending-rm` before final approval. Management employee requests remain HR-reviewed. Serialize overlap checks per employee and deduct balance on final approval. Index reviewer/status and date range. |
| supportTickets, ticketMessages | Tickets identify owner, assignee, department and confidentiality. Messages reference the ticket. Index owner, assignee and status. Attachments inherit access checks from their parent. |
| announcements, notifications | Announcements target explicit audiences. Notifications belong to recipients and have read timestamps. |
| collectionRecords | Separate operational records referencing project and assignee. |
| auditLogs, passwordResetTokens, accountActivationTokens, systemSettings, jwtrevocations | Append-only application audit records, indexed by timestamp. Reset and activation tokens store unique digests and expiration, and are consumed atomically. An indexed MongoDB revocation record blocks a JWT ID until the maximum lifetime of the affected sign-in. A TTL index cleans up old revocations. |

## Initial permission matrix

These are seed defaults. Custom roles use the same permissions and server-side scopes.

| Role | Default access |
| --- | --- |
| All active employees | Own attendance, breaks, leave, tickets, profile and notifications |
| Team Leader | Own-team agent profiles and attendance, own-team Calling Agent account creation, and first-stage review of assigned agent leave requests. HR handles management leave, employee-wide payroll and tickets. |
| RM | Scoped agent attendance and final review of agent leave requests approved by their assigned TL. |
| Operations Head | Assigned department workforce, shift and report visibility |
| HR | Organization employee onboarding, attendance review/correction, leave decisions and ticket assignment |
| Admin | Organization employee and resource administration, attendance visibility and support management |
| Collection | Assigned collection records with collection permissions |
| Super Admin | Organization-wide permissions, role administration and audit access |

The API publishes a module-specific action catalog for the permission matrix. Permission families include `employee.*`, `role.*`, `attendance.*`, `break.*`, `leave.*`, `team.*`, `department.*`, `project.*`, `campaign.*`, `shift.*`, `ticket.*`, `report.*`, `collection.*`, `settings.manage` and `audit.*`. Deny by default. Role assignment cannot grant permissions or scope beyond the actor's own access. Role changes revoke the affected employee's sessions. Project scope is limited to the employee's explicit project assignments.

## Security and concurrency

- Issue a new signed JWT on login in an HttpOnly cookie and protect mutations with CSRF tokens. Renew short-lived tokens within the absolute sign-in lifetime, and check revocation and account status on authenticated requests. MFA is currently disabled; do not rely on it as an additional authentication factor.
- Authorize individual records, attachments, exports and socket subscriptions. Minimize information exposed for leave and confidential tickets.
- Calculate attendance using server timestamps and the assigned shift's business date. Session expiry and network disconnect do not alter attendance. Make check-in, break transitions and leave approvals safe under concurrent requests.
- Validate upload content and size, use short-lived authorized downloads, escape spreadsheet formulas and keep credentials and personal data out of logs.
- Use a MongoDB replica set for transactional features. Set production retention and backup policies before deployment and exercise restoration.
