/**
 * Fetch wrapper for the KAIST Events backend.
 * - Sessions use an HttpOnly cookie (sent automatically, never readable by scripts).
 * - Every request carries `X-Requested-With: KAISTEvents` (CSRF guard on the server).
 * - Errors are thrown as ApiError with the server's code and field errors.
 */
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

export class ApiError extends Error {
  status: number;
  code: string;
  fieldErrors: Record<string, string>;
  details: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.message === 'string' ? body.message : `Request failed (${status})`);
    this.status = status;
    this.code = typeof body.code === 'string' ? body.code : 'ERROR';
    this.fieldErrors = (body.fieldErrors as Record<string, string>) ?? {};
    this.details = body;
  }
}

type Query = Record<string, string | number | boolean | undefined | null | string[]>;

export function toQuery(query: Query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Called when any request reports that the session ended (401). */
let onUnauthenticated: (() => void) | null = null;
export function setUnauthenticatedHandler(handler: (() => void) | null) {
  onUnauthenticated = handler;
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        'X-Requested-With': 'KAISTEvents',
        ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    // network failure: nothing was confirmed; the caller can retry and re-fetch state (REQ-COM-06)
    throw new ApiError(0, { message: 'Network error. Check your connection and try again.', code: 'NETWORK' });
  }
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }
  if (!response.ok) {
    if (response.status === 401 && onUnauthenticated && !path.startsWith('/auth/login')) onUnauthenticated();
    throw new ApiError(response.status, (data as Record<string, unknown>) ?? {});
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', `${path}${toQuery(query)}`),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};

export const errorMessage = (error: unknown, fallback = 'Something went wrong.') =>
  error instanceof Error ? error.message : fallback;
