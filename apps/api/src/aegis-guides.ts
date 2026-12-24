// Public guidance only. Keep these excerpts in sync with the site and docs/features-guide.md.
export type Surface = "website" | "portal";
export type Guide = { id: string; title: string; keywords: string; text: string; href?: string };
function site(id: string, title: string, keywords: string, text: string, href = "services.html#" + id): Guide {
  return { id, title, keywords, text, href };
}
function portal(id: string, title: string, keywords: string, text: string): Guide {
  return { id, title, keywords, text };
}

const website = [
  site("services", "NEST India services", "offer offerings products company nest india overview solutions do provide", "NEST India is based in Kolkata. Explore outsourcing, staffing, compliance, software, telecom and research under Our Services. For a project discussion, use Contact Us.", "services.html"),
  site("business-support", "Business process outsourcing", "bpo outsourcing outsource operations", "NEST handles data management, document processing, AI annotation and customer support. Choose a service under Business support or send an enquiry describing your workflow."),
  site("data-entry", "Data entry and management", "database validation records spreadsheets digitize", "NEST can enter, validate and organize records into structured databases. Describe the input format and desired output in a business enquiry."),
  site("document-processing", "Document processing", "pdf excel ocr scans scanned conversion convert digitisation", "Use PDF to Excel, OCR & Document Processing for extracting structured data from scanned or digital documents, including invoice fields such as date, number and total. For an estimate, share the page volume and output format through Contact Us."),
  site("image-annotation", "Image annotation and data labelling", "labeling labels ai ml training datasets machine learning", "NEST prepares and reviews labelled training datasets. In your enquiry, describe the image types, label categories and review requirements."),
  site("customer-support", "Customer and web tech support", "helpdesk technical assistance calls bpo", "NEST provides customer assistance and web technical support. Tell the team which channels and types of enquiries you need covered."),
  site("workforce", "Staffing and recruitment", "staff hiring recruitment temporary permanent staffing agencies hr outsourcing", "NEST supports temporary staffing, permanent recruitment and payroll. For a hiring enquiry, include the roles, locations and approximate team size."),
  site("payroll-management", "Payroll management", "salaries salary deductions payroll benefits", "NEST supports payroll processing, benefits and deductions. For business support, describe your payroll needs through Contact Us."),
  site("compliance", "Industrial and labour compliance", "law legal factory labour labor compliance statutory hr mining", "Explore corporate, labour and industrial compliance services. Contact the team with your industry and location for case-specific guidance."),
  site("web", "Web development", "website websites development design build", "NEST builds responsive websites and web applications. Share your goals, target audience and required features in a project enquiry."),
  site("apps", "Mobile application development", "app apps android ios mobile", "NEST builds mobile applications for customers, employees and operational teams. Describe the users and main tasks in a project enquiry."),
  site("software", "Custom software", "hrms automation dashboard workflow systems", "NEST develops custom software including HR management systems, payroll and workflow automation. Describe the process you want to improve in an enquiry."),
  site("telecom", "Telecom implementation", "network tower infrastructure telecommunications installation", "NEST supports site planning, installation, equipment integration, testing, commissioning and telecom operations."),
  site("research", "Market research and data collection", "survey surveys cati capi telephone interviews field", "NEST supports computer-assisted telephone interviews (CATI) and in-person field interviews (CAPI) for structured data collection. For a quote, specify interview count, locations, languages and deadline."),
  site("contact", "Contact NEST India", "quote quotation contact cost pricing prices price enquiry inquiry email phone call sales address location office kolkata", "Use the enquiry form or email business@nestindia.net. You can call +91 90070 09361. The Kolkata office is at MRAJ Premier Building, 4th Floor, EN 37, Salt Lake Sector 5. No rate card is included in this guide. For a quote, describe your scope, volume and timeline.", "contact.html#enquiry"),
  site("careers", "Careers", "jobs openings vacancy vacancies resume cv internship apply career", "Open Careers to review opportunities and submit your application and resume using the application form.", "careers.html"),
  site("portal", "Employee portal", "login sign password workforce employee attendance payslip leave", "Open the staff portal to sign in with your employee ID or registered email. For password recovery use the sign-in screen.", "staff.html")
];

const workforce = [
  portal("login", "Sign in", "login log password reset forgot forgotten recover access account", "Sign in with your employee ID or registered email and password. If you forgot your password, use the recovery link on the sign-in screen. For account access issues, contact your administrator."),
  portal("overview", "Overview", "dashboard shift team department time today hours", "Open Overview for your assigned shift, team, attendance status, net working time and breaks. Times are shown in IST."),
  portal("attendance", "My attendance", "check clock checkin checkout punch history early working hours", "Use the attendance controls in your workspace to check in or out. An early check-out requires a reason. Checking out during a break closes that break. Open My attendance to review dates, status and net time, which excludes breaks."),
  portal("breaks", "My breaks", "break pause lunch resume timer", "Start a break from the attendance controls by choosing a category. End it when you return. Open My breaks for dates, categories and durations."),
  portal("payslips", "My payslips", "payslip salary slip pdf print download payslips", "Open My payslips, choose the pay month and open the published payslip. Use Print and choose Save as PDF to download it. If it is missing, ask HR whether it has been published."),
  portal("payroll", "Payroll", "guide updates updated changes summary generate generation prepare manage access permissions hr admin register structure structures batch", "HR, Admin and Super Admin can prepare payroll. Open Payroll, choose the salary period and check Salary structures. In Payroll register, select one employee to review daily codes (FD, HD, WO or A), leave balances, gross salary, deductions and net pay. Choose Generate selected (1) to create a draft. For a batch, select multiple employees or leave the selection empty for all active employees in scope. Batch generation uses automatic attendance. Review each draft and resolve blockers before submitting. Approval, payment recording and publication require separate permissions."),
  portal("payroll-days", "Payroll attendance codes", "fd hd wo ph pl ul half full weekly off absent missing auto code", "In Payroll register, select one employee or open Edit details on a draft. FD means full day, HD means half day, WO means weekly off and A confirms an absence. Auto uses attendance, public holidays (PH), weekly offs and approved paid (PL) or unpaid (UL) leave. Missing means a scheduled day has no attendance or approved leave. Check the date before choosing a code. Reset to automatic attendance clears all manual entries. Payroll edits leave attendance logs and leave records unchanged."),
  portal("payroll-leave", "Payroll balances", "leave balance remaining consumed accrued unpaid paid deduction", "Select one employee in Payroll register to see paid, unpaid and pending leave for the month. Each paid leave balance includes opening days, accrual and carry-forward, less approved days used and expired days, with a minimum of zero. Pending requests are shown separately. Paid leave counts toward payable days. Unpaid leave reduces them. Correct leave records through the leave process, then recalculate the draft."),
  portal("payroll-totals", "Salary and deductions", "payroll gross total pay payable net deduction calculate calculation calculated lop proration prorated overtime", "Select one employee in Payroll register to preview the totals. Payable days start with calendar or working days, depending on company settings. Subtract one day per absence or unpaid leave day and half a day per HD. Gross salary includes configured earnings and applicable approved overtime. Prorated earnings already account for lost days, so the loss-of-pay rule skips those earnings. Net payable equals gross salary minus total deductions."),
  portal("payroll-draft", "Payroll drafts and corrections", "draft edit save recalculate blocker blockers submit approve approval publish correction revision", "In Payroll register, choose Edit details on a draft, adjust the dates, review the preview and select Save draft changes. Recalculate refreshes the draft while keeping manual codes. Resolve blockers such as missing attendance or a missing salary structure before Submit. Authorized reviewers approve the draft, then payment is recorded and the payslip is published. For an approved, paid or published record, use Request correction to start a reviewed revision."),
  portal("leave", "Leave requests", "apply request vacation holiday sick approval status pending submit timeoff", "Open Leave requests, select the type and dates, enter a reason, attach a file if needed and submit. Track status there. Avoid overlap with pending or approved requests. Calling Agents need Team Leader approval first, then reporting manager approval. Management requests go to HR. If the option is missing, check your permissions with HR."),
  portal("tickets", "Support tickets", "ticket issue problem report raise support complaint helpdesk", "Open Support tickets, enter a title, category and description, then submit. Add an attachment or mark it confidential if needed. Return to Support tickets to track progress."),
  portal("profile", "My profile", "photo mobile email update change details emergency manager contact", "Open My profile to update your personal email, mobile number, emergency contact or profile photo. Use JPEG, PNG or WebP up to 2 MB for photos. Your reporting manager and assigned shift are also shown here."),
  portal("management", "Management dashboard", "permissions management roles admin dashboard directory hr roster", "Authorized managers can open the Management dashboard for employee and team tools. Available sections depend on your role and scope. Contact your administrator about missing permissions.")
];

export function collection(surface: Surface) {
  return surface === "portal" ? workforce : website;
}

const stop = new Set("i me my we our your you a an the this it to in of for what where who is are can do how with and or on please help need get want about from show tell does that could would should".split(" "));
const aliases: Record<string, string> = {
  pdfs: "pdf", invoices: "scanned", invoice: "scanned", digitise: "digitize",
  quotation: "quote", estimate: "quote", rates: "pricing", charges: "pricing",
  vacancies: "jobs", employment: "jobs", cv: "resume",
  leaves: "leave", holiday: "leave", vacations: "vacation", wages: "salary",
  payslips: "payslip", tickets: "ticket", breaks: "break", signin: "login",
};
function words(text: string) {
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [...new Set(tokens.map(w => Object.hasOwn(aliases, w) ? aliases[w] : w))]
    .filter(w => w.length > 1 && !stop.has(w));
}

export function retrieve(surface: Surface, question: string, previous?: string) {
  const docs = collection(surface);
  const query = words(question);
  const followUp = /\b(it|that|these|those|this|more|next|also|details|them|how much|how long|what else|why|when)\b/i.test(question);
  if (/\bhow much\b/i.test(question)) query.push("pricing");
  return docs.map(doc => {
    const title = words(doc.title);
    const tags = words(doc.keywords);
    const body = words(doc.text);
    let score = query.reduce((sum, w) => sum + (title.includes(w) ? 5 : tags.includes(w) ? 4 : body.includes(w) ? 1 : 0), 0);
    if (followUp && doc.id === previous) score += 5;
    if (doc.id === "document-processing" && /\b(pdf[s]?|ocr|scanned|invoices?)\b/i.test(question)) score += 5;
    if (doc.id === "careers" && /\b(are you hiring|apply for a job)\b/i.test(question)) score += 8;
    if (doc.id === "contact" && /\b(price|pricing|quote|cost|contact|how much|quotation|estimate)\b/i.test(question)) score += 5;
    return { doc, score };
  }).filter(row => row.score >= 4).sort((a,b) => b.score - a.score).slice(0, 2).map(row => row.doc);
}
