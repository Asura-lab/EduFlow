// API client: fetch wrapper with JWT access token + refresh cookie handling.
const BASE = "/api/v1";
const TOKEN_KEY = "eduflow_access_token";

let accessToken: string | null = null;

// Full page navigations lose the in-memory token; persist it so guards survive reloads.
if (typeof window !== "undefined") {
  accessToken = window.sessionStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token: string | null) {
  accessToken = token;
  if (typeof window !== "undefined") {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
  }
}

async function refreshAccessToken(): Promise<boolean> {
  const res = await fetch(`${BASE}/auth/refresh`, { method: "POST", credentials: "include" });
  if (!res.ok) return false;
  const body = await res.json();
  accessToken = body.data.accessToken;
  return true;
}

export async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; retry?: boolean } = {},
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: "include",
  });

  if (res.status === 401 && !options.retry) {
    const ok = await refreshAccessToken();
    if (ok) return api<T>(path, { ...options, retry: true });
    // Refresh failed: the session is over. Drop the stale token so page guards route to /login.
    setAccessToken(null);
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = body.error ?? {};
    throw new ApiError(err.code ?? "UNKNOWN", err.message ?? "Алдаа гарлаа", res.status, err.details);
  }
  return body.data ?? body;
}
