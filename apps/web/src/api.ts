export type Employee = {
  employeeId: string;
  name: string;
  email: string;
  department: string;
  team: string;
  role: "employee" | "super-admin";
  roleKey?: string;
  roleName?: string;
  roleCategory?: "management" | "agent";
  permissions?: string[];
  scope?: "self" | "team" | "department" | "project" | "organization";
  shift: { name: string; start: string; end: string };
  designation?: string;
  reportingManager?: string;
  joiningDate?: string;
  employmentType?: string;
  workMode?: string;
  status: "Active" | "Inactive";
  personalEmail: string | null;
  mobile: string | null;
  emergencyContact: { name: string; phone: string } | null;
  photoUpdatedAt: string | null;
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

export function apiUrl(path: string) {
  return `${import.meta.env.VITE_API_ORIGIN ?? ""}/api/v1${path}`;
}

const services: Record<string, string> = {
  holidays: "Holiday calendar",
  "auth/session": "Session verification", "auth/login": "Sign-in", "auth/csrf-token": "Account security",
  "auth/forgot-password": "Password reset", "auth/reset-password": "Password reset",
  auth: "Account access", attendance: "Attendance", breaks: "Break tracking",
  leaves: "Leave requests", tickets: "Support tickets", profile: "Employee profile",
  employees: "Employee directory", management: "Workforce", "management/dashboard": "Attendance dashboard", "management/attendance": "Attendance",
  "admin/initial-password": "Initial passwords", "admin/employees": "Employee accounts",
  admin: "Role management", hr: "Employee activity", payroll: "Payroll", payslips: "Payslips",
  website: "Website management", "website/my-reviews": "My reviews",
};

function unavailable(path: string, status: number, method: string) {
  const [, group, action] = path.split(/[/?]/u);
  const name = services[`${group}/${action}`] ?? services[group] ?? "Requested";
  const advice = method === "GET" || path === "/auth/forgot-password" ? "Try again in a moment." : "Check whether your change was saved before trying again.";
  return new ApiError(`${name} service is temporarily unavailable. ${advice}`, status, "NOT_READY");
}

export async function api<T>(path: string, body?: object, token?: string, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const binary = body instanceof Blob;
  const multipart = body instanceof FormData;
  const headers = new Headers();
  if (token) headers.set("X-CSRF-Token", token);
  if (body !== undefined && !multipart) headers.set("Content-Type", binary ? body.type : "application/json");
  const options: RequestInit = {
    credentials: "include",
    signal: AbortSignal.timeout(method === "GET" ? 15000 : 60000),
    method,
    headers,
    body: body === undefined || binary || multipart ? body : JSON.stringify(body),
  };
  let response;
  try {
    response = await fetch(apiUrl(path), options);
  } catch {
    throw unavailable(path, 0, method);
  }
  if (response.status === 204) return undefined as T;
  let result;
  try {
    result = await response.json();
  } catch {
    throw unavailable(path, response.status, method);
  }
  const code = result?.error?.code;
  if (response.status >= 500 && (!code || code === "NOT_READY" || code === "INTERNAL_ERROR")) {
    throw unavailable(path, response.status, method);
  }
  if (!response.ok) throw new ApiError(result?.error?.message ?? "The request failed.", response.status, code);
  if (!result || typeof result !== "object" || !("data" in result)) throw unavailable(path, response.status, method);
  return result.data as T;
}

export function message(error: unknown) {
  return error instanceof ApiError ? error.message : "Unable to reach the workforce service. Try again.";
}
