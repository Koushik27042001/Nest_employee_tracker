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

export async function api<T>(path: string, body?: object, token?: string, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const binary = body instanceof Blob;
  const multipart = body instanceof FormData;
  const headers = new Headers();
  if (token) headers.set("X-CSRF-Token", token);
  if (body !== undefined && !multipart) headers.set("Content-Type", binary ? body.type : "application/json");
  const response = await fetch(apiUrl(path), {
    credentials: "include",
    method,
    headers,
    body: body === undefined || binary || multipart ? body : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  let result;
  try {
    result = await response.json();
  } catch {
    throw new ApiError("The workforce service returned an unexpected response.", response.status);
  }
  if (!response.ok) throw new ApiError(result.error?.message ?? "The request failed.", response.status, result.error?.code);
  return result.data as T;
}

export function message(error: unknown) {
  return error instanceof ApiError ? error.message : "Unable to reach the workforce service. Try again.";
}
