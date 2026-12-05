"use client";

import { useCallback, useEffect, useState } from "react";

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: {
      ...(init.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiClientError(response.status, error?.code ?? "http_error", error?.message ?? `Request failed (${response.status})`);
  }
  return data as T;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface SessionState {
  user: SessionUser | null;
  csrfToken: string | null;
  demoAuthEnabled: boolean;
  githubConfigured: boolean;
  loading: boolean;
}

export function useSession(): SessionState & {
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
} {
  const [state, setState] = useState<SessionState>({
    user: null,
    csrfToken: null,
    demoAuthEnabled: false,
    githubConfigured: false,
    loading: true,
  });

  const refresh = useCallback(async () => {
    try {
      const data = await apiFetch<Omit<SessionState, "loading">>("/api/auth/session");
      setState({ ...data, loading: false });
    } catch {
      setState((current) => ({ ...current, loading: false }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    const csrf = state.csrfToken;
    if (!csrf) return;
    try {
      await apiFetch("/api/auth/logout", { method: "POST", headers: { "x-csrf-token": csrf } });
    } finally {
      await refresh();
    }
  }, [refresh, state.csrfToken]);

  return { ...state, refresh, logout };
}

export function csrfHeaders(token: string | null): Record<string, string> {
  return token ? { "x-csrf-token": token } : {};
}
