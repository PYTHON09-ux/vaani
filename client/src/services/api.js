export class ApiClientError extends Error {
  constructor(status, error) {
    super(error?.message || 'Request failed');
    this.status = status;
    this.code = error?.code || 'UNKNOWN';
    this.details = error?.details;
  }
}

// Relative path: Vercel (or the Vite dev server) proxies it to the backend
const API_BASE = 'https://vaani-production-cbf7d672.up.railway.app/api';

let csrfToken = null;
async function getCsrf(force = false) {
  if (!csrfToken || force) {
    const res = await fetch(`${API_BASE}/auth/csrf`, { credentials: 'include' });
    csrfToken = (await res.json()).data.csrfToken;
  }
  return csrfToken;
}

export async function api(path, { method = 'GET', body, _retry = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = await getCsrf();

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, credentials: 'include', body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiClientError(0, { code: 'NETWORK', message: "You're offline or the server is unreachable." });
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 403 && json?.error?.code === 'CSRF_INVALID' && !_retry) {
      await getCsrf(true);
      return api(path, { method, body, _retry: true });
    }
    throw new ApiClientError(res.status, json?.error);
  }
  return json.data;
}

export const toPlainError = (e) => ({ status: e.status, code: e.code, message: e.message, details: e.details });