import { useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/api/auth/")) window.dispatchEvent(new Event("ats:session-expired"));
    const body = await response.text();
    let message = "Unable to complete this request.";
    try { message = JSON.parse(body)?.message ?? message; }
    catch { if (response.status < 500 && body) message = body; }
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<T>;
}

export function send<T>(path: string, method: "POST" | "PUT" | "PATCH", data: unknown) {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function useAction() {
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setError("");
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to complete this request."); }
    finally { locked.current = false; setPending(false); }
  }
  return { run, pending, error };
}

type Result<T> = { key: string; data?: T; error?: string; status?: number };

export function useApi<T>(path: string | null) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = path + "#" + attempt;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    request<T>(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ key,
        status: error instanceof ApiError ? error.status : undefined,
        error: error instanceof ApiError ? error.message : "Could not reach the ATS service.",
      });
    });
    return () => controller.abort();
  }, [path, key]);

  return {
    data: result?.key === key ? result.data : undefined,
    error: result?.key === key ? result.error : undefined,
    status: result?.key === key ? result.status : undefined,
    loading: Boolean(path) && result?.key !== key,
    setData: (data: T) => setResult({ key, data }),
    retry: () => setAttempt((value) => value + 1),
  };
}
