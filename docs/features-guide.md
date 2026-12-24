# NEST Workforce Feature Guide

This guide describes the NEST Workforce portal and API as implemented in this repository. Screens and data are permission- and scope-controlled, so a user may not see every feature listed here. The guide distinguishes features available in the web interface from API capabilities that do not yet have a complete portal workflow.

For local setup and deployment steps, see the [README](../README.md) and [deployment guide](./deployment.md). The [architecture guide](./architecture.md), [API contract](./api-contract.md), and [website management guide](./website-management.md) contain implementation and endpoint details.

## 1. Application at a glance

NEST Workforce is an employee portal and management system for:

- Employee accounts, roles, reporting lines, departments, teams, and shifts.
- Attendance and break recording, with history and scoped manager visibility.
- Employee leave requests and support tickets.
- Payroll preparation by HR and Admin, payslip publication by authorized staff, and activity reports.
- Website submissions, review moderation, and approved website content.

The application has a React/Vite web client, an Express API, and MongoDB storage. The production deployment described by the repository uses Render for the API, MongoDB Atlas for data, and a web frontend host. The Render settings are in [`render.yaml`](../render.yaml).

## 2. Sign-in, accounts, and security

### Employee sign-in

- Sign in with an employee ID or registered email and password.
- The browser session uses a signed, HttpOnly authentication cookie. Authenticated changes also use CSRF protection.
- Sessions have a 30-minute idle period and a 12-hour maximum lifetime. Signing out of all devices revokes other active sessions.
- Employees can change their password from **My profile**. Passwords must be at least 14 characters; changing a password signs the user out.
- The sign-in flow includes password recovery. A reset link is single-use and expires after one hour. Recovery requires `RESEND_API_KEY` and `EMAIL_FROM` to be configured on the API. The response does not disclose whether an account exists.
- Employee accounts can be provisioned by authorized managers. The account-creation form captures the employee ID, name, official email, role, department, team, reporting manager, and shift. New credentials are displayed after creation and should be shared privately.
- Super Admin setup and credential rotation are performed with the API bootstrap command described in the [README](../README.md#super-admin).

### Security and privacy controls

- API permission checks and employee scope checks apply server-side; hiding a page is not the only access control.
- Manager access can be limited to self, assigned team, department, project, or organization.
- Website public forms are origin-checked, rate-limited, and protected by Cloudflare Turnstile.
- Sensitive uploaded files are private and require an authorized API request to retrieve. Treat submitted files as untrusted.
- Production secrets belong in the hosting provider's secret/environment settings, not in source control or this document.

## 3. Employee portal

The employee portal navigation includes the following pages, subject to permissions:

### Overview

- Shows the employee's local time in IST, assigned shift, department, team, and today's attendance status.
- Shows elapsed attendance time, net working time, total breaks, and the current break timer.
- Provides quick links to attendance history, break history, and profile.

### My attendance

- Check in and check out for the current workday.
- Review attendance history, including business date, status, check-in/check-out times, and net duration.
- Attendance business dates and displayed times use Asia/Kolkata (IST).
- The net-work timer excludes recorded breaks. An early check-out requires a reason; checking out during a break closes the active break.

### My breaks

- Start a break by selecting a category and end the active break when returning to work.
- Review recorded break dates, categories, start times, and durations.

### My payslips

- View an issued payslip for a selected pay month.
- Print or save an issued payslip as a PDF from the browser.
- Employees can see payslips once an authorized user publishes them.

### Leave requests

- Where permitted, submit a leave type, date range, reason, and optional supporting file.
- Review the employee's own leave-request status and details.
- Calling Agents must have an assigned Team Leader, and that Team Leader must report to an active RM. The assigned TL reviews first; approval moves the request to that RM for final approval. Either reviewer may reject it.
- Management employees' leave requests continue to go to HR. HR can review requests but cannot bypass agent TL→RM approval stages.
- Overlapping pending or approved leave requests are rejected by the API.

### Support tickets

- Where permitted, open a ticket with a title, category, description, optional confidentiality flag, and optional supporting file.
- Review tickets visible to the signed-in employee and download authorized attachments.

### My profile

- View employment details including role, department, team, reporting manager, joining date, employment type, work mode, and assigned shift.
- Update personal email, mobile number, and emergency contact information.
- Upload or remove a profile photo (JPEG, PNG, or WebP; up to 2 MB).
- Change password or sign out of all devices.
- View approved private customer feedback associated with that employee. This feedback is not public.

## 4. Management dashboard

The management dashboard navigation is assembled from the signed-in user's permissions and role. Pages can include:

### Employee directory and individual details

- Search by employee ID, name, email, or designation.
- Filter by department, team, and active/inactive status; results are paginated.
- Open an employee record to see the personal and employment details allowed by the viewer's role.
- Authorized HR/Super Admin viewers can see additional sections such as recent attendance, payslips, support tickets and ticket messages, and account activity. The API omits sections the current viewer is not allowed to see.
- Employee access is restricted to the viewer's assigned scope. Team Leaders are limited to their assigned team and cannot use the directory to inspect employees outside it.

### Live dashboard and navigation

- Users with attendance-view permission, including Team Leaders and RMs, can open the dashboard. Dashboard data is limited to the same reporting roster used by the attendance view.
- The dashboard refreshes live attendance and workforce status every 30 seconds. It includes attendance trends, department and team analytics, an employee activity timeline, attendance records, and a Kanban roster.
- Date, department, team, and employee filters scope dashboard data; employee-type and live-status filters refine the activity table, and chart grouping controls trend granularity. Report tables keep their headers visible while scrolling.
- Collapse or expand the management sidebar. Use **Ctrl+K** (or **Command+K** on macOS) to open the command palette and navigate to available pages.
- Employee search in the palette is limited to the viewer's employee scope and is debounced while typing.

### Reporting manager

- Authorized account creators can select a reporting manager while creating an employee account.
- Authorized users can change or clear the reporting manager from **Employees → View details**.
- The API validates the selected manager as an active management employee within the actor's permitted scope and records the change in the audit log.
- A manager change does not change the employee's role or access scope.

### Workforce attendance roster

- Authorized managers can view a read-only roster for a selected business date.
- Filters include attendance status, department, team, employee ID, and employee search; roster results are paginated.
- Team Leaders see their assigned agents; RMs see agents in their team and agents reporting through their assigned Team Leaders, including when a Team Leader account is inactive or archived. RMs can filter by an in-scope Team Leader and see each leader's assignment total and attendance-status counts. Both can see shifts, current status, check-in/out, net time, break duration, and break activity. Today's roster refreshes automatically every 30 seconds; managers can also refresh manually. Other managers see only the rows allowed by their scope.
- The employee's own attendance check-in/out controls are separate from the management roster.

### Employee accounts

- Authorized users can create employee accounts within their delegated authority. Team Leaders create Calling Agent accounts for their own team.
- Account creation includes a reporting-manager choice and shift assignment.
- Super Admin can assign roles and create custom roles using a permission matrix.

### Employee activity

- HR and Super Admin can view monthly login/logout activity or attendance reports.
- Search results can be filtered by employee ID/name, department, or team.
- Reports can be downloaded as CSV. Times are displayed in IST.

### Payroll

- HR, Admin and Super Admin can open **Payroll**, choose a salary period and check **Salary structures**. For help in the portal, choose **Payroll guide** in Aegis.
- In **Payroll register**, select one employee to preview daily attendance, leave and salary. For automatic batch generation, select multiple employees or leave the selection empty for all active employees in scope.
- **Auto** uses attendance, weekly offs, public holidays (PH) and approved paid (PL) or unpaid (UL) leave. Use FD for a full day, HD for a half day, WO for a weekly off and A for a confirmed absence. Verify missing dates before assigning codes. Changes apply only to payroll.
- Paid leave balances include opening days, accrual and carry-forward, less approved days used and expired days, with a minimum of zero. Pending leave appears separately.
- Payable days start from calendar or working days according to company settings. Unpaid leave and absences reduce them by a day each and HD by half a day. Prorated earnings are excluded from the loss-of-pay deduction base. Gross earnings including applicable approved overtime minus deductions give net payable.
- Choose **Generate selected (1)** to create an individual draft. Use **Edit details** and **Save draft changes** to correct dates. **Recalculate** preserves manual entries. Resolve blockers before **Submit**.
- Approval, payment recording, publication and CSV export require separate permissions. Employees see published slips under **My payslips**. Use **Request correction** for an approved, paid or published record.

### Roles

- Super Admin can create custom management or agent roles, select an access scope, choose permissions, and assign roles to existing employees.
- Deactivating a custom role removes its granted permissions when the API evaluates the account.
- Role changes and other sensitive management actions are protected by API authorization and audit logging.

### Website Management

- Super Admin and organization-scoped management roles with `website.manage` can open the Website Studio.
- See [Website Management](#6-website-management) below for its moderation and publishing workflow.

## 5. Built-in roles and access scope

Built-in role permissions are defined in the API. The table summarizes the intended areas; individual records remain subject to scope checks.

| Built-in role | Typical access |
| --- | --- |
| Super Admin | Organization-wide employee, role, website, HR, and administration features. The employee check-in/out and break controls are not part of the Super Admin attendance workspace. |
| HR | Employee management, attendance review, leave review, ticket access, monthly activity reports, and payroll. |
| Admin | Employee and organizational resource management, read-only attendance access, ticket management, payroll preparation and reports. |
| Operations Head | Scoped employee and attendance visibility, plus permitted shift, team, project, and report access. |
| Floor Admin | Scoped employee and attendance visibility. |
| AM (Assistant Manager) | Scoped employee, attendance, leave, and ticket visibility. |
| Team Leader | Team-scoped agent attendance and profile visibility, account creation for agents in the assigned team, and first-stage review of assigned agents' leave requests. |
| RM (Reporting Manager) | Scoped agent attendance and profile visibility, including existing and new agents created by or reporting through assigned Team Leaders; final review of agent leave requests after TL approval. |
| Collection Department | Collection records and associated reports, within department scope. |
| Tech | Built-in management role, available for authorized account creation. |
| Calling Agent | Personal attendance and breaks, own leave requests, and support tickets. |

Custom roles use one of the defined scopes:

- **Self** — the account itself.
- **Team** — the assigned team.
- **Department** — the assigned department.
- **Project** — assigned project membership.
- **Organization** — organization-wide data, where the permission allows it.

The effective access of a custom role depends on both its permissions and scope. Role assignment and account creation are limited by the acting user's authority.

## 6. Website Management

Website Management is a protected dashboard for submissions and content used by the public NEST India website. The dashboard includes an overview and these work areas:

- **Review moderation** — audit public testimonials and approve, reject, or leave pending. A testimonial is published only when it has been approved and explicit publishing consent was recorded.
- **Private feedback** — audit employee-linked feedback. Approved feedback appears only to the employee it concerns and is never included in the public testimonials feed.
- **Enquiries** — review incoming contact requests and keep internal audit/follow-up notes. Notes do not send a reply.
- **Blogs, Vacancies, Site content** — create drafts, edit title/body, review, approve, reject, and publish approved records.
- **Applications and Interviews** — review candidate submissions and interview availability. Resume downloads are private and recorded in the audit history; interview registration does not book a calendar event.
- **Overview** — counts submissions, pending reviews, open enquiries, and approved website content.

The public website can submit testimonials, employee feedback, enquiries, job applications, and interview registrations. Candidate resume uploads are optional PDF files up to 2 MiB. Published content feeds return approved records only; public testimonials additionally require publishing consent.

The website's public frontend is deployed separately from the workforce portal. For custom-domain deployment, origin settings and Pages variables must match the [website management deployment guide](./website-management.md). Do not expose API credentials or the Turnstile secret in the public website.

## 7. Other API capabilities and current UI limits

The API also has permission-guarded endpoints and data models for the following:

- Department, team, project, and campaign records.
- Shift definitions and employee shift assignments; holiday calendars.
- Leave policies, balances, requests, attachments, and approve/reject decisions.
- Ticket messages, attachments, and resolve/reopen/close actions.
- Attendance correction requests and HR approval/rejection.
- Live attendance, report summaries and exports, audit logs, notifications, announcements, collections, and system settings.

These are API capabilities, not a promise that every item has a dedicated, complete dashboard screen. The leave request screens expose the Calling Agent→TL→RM approval flow and HR review for management employees. Ticket-response/closure controls and some resource, announcement, audit, and settings operations remain API-only. Check the [API contract](./api-contract.md) before relying on an endpoint as a user-facing workflow.

## 8. Attachments and external services

| Configuration | Purpose |
| --- | --- |
| MongoDB Atlas / `MONGODB_URI` | Stores workforce, attendance, HR, and website records. The API creates required indexes during startup. |
| Cloudinary / `CLOUDINARY_URL` | Private profile-photo and attachment storage. Profile photos can use the API's internal storage fallback, but leave and ticket attachment storage requires Cloudinary. |
| Resend / `RESEND_API_KEY`, `EMAIL_FROM` | Sends password-reset emails; also supports website enquiry notification email. `EMAIL_FROM` must be a sender verified with Resend. |
| Cloudflare Turnstile / `TURNSTILE_SECRET` | Validates public website form submissions. The public website also needs its public widget key in its own deployment configuration. |
| `WEBSITE_REVIEW_EMPLOYEES` | Comma-separated employee IDs eligible for the public employee-feedback selector. An empty value makes no employee eligible for that public form. |

## 9. Production deployment overview

The repository's Render Blueprint (`render.yaml`) configures a Node.js 24 API service in Singapore, two instances, `/health/ready` checks, and a 20-connection MongoDB pool per instance. It declares private values such as `MONGODB_URI`, `CLOUDINARY_URL`, Turnstile, Resend, and employee-review configuration as service environment variables; the actual values are intentionally not in the repository.

The [deployment guide](./deployment.md) describes the Render API and Vercel frontend setup. Production operation requires:

- A reachable MongoDB database and an Atlas user allowed to read/write data and create indexes.
- Matching HTTPS origins for the portal, API, and public website.
- `TRUST_PROXY_HOPS` set for the real trusted proxy chain (the Render Blueprint sets one hop).
- `RESEND_API_KEY` and `EMAIL_FROM` for password recovery.
- `CLOUDINARY_URL` when using leave or ticket attachments.
- A valid Turnstile secret and matching public widget configuration for public website submissions.
- Private, independently managed production and staging secrets. Do not copy production credentials into local files, previews, or documentation.

The Render message that `../../.env` is not found is expected in production: Render environment settings supply configuration. Check `/health/ready` after deployment; the API is ready only after MongoDB connects and indexes initialize.

## 10. Known limitations and operational notes

- Access is determined by the current role/permissions and scope, so a user may not see the same navigation or employee details as another user.
- Payroll uses configured earnings and deduction rules. Recording a payment does not transfer money.
- The portal does not provide multi-factor authentication.
- A few API-backed workflows do not yet have complete dashboard controls, as listed above.
- Public content and private employee-linked feedback are different data flows; approval of private feedback does not publish it.
- Changing production domains requires coordinated updates to frontend/API origins, cookies, DNS, and hosting settings. Follow the deployment guides instead of changing only one environment variable.
- Rotate any credential that has been exposed outside the intended secret store.
