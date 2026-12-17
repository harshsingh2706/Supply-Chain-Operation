"use client";

import { useCallback, useEffect, useState } from "react";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

/** Fetches JSON from `url` (skips when null), with abort-on-change, error extraction and reload(). */
export function useApi<T>(url: string | null) {
  const [state, setState] = useState<ApiState<T>>({ data: null, error: null, loading: url !== null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (url === null) return;
    const ac = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(url, { signal: ac.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
        setState({ data: body as T, error: null, loading: false });
      })
      .catch((e: Error) => {
        if (e.name === "AbortError") return;
        setState({ data: null, error: e.message || "Request failed", loading: false });
      });
    return () => ac.abort();
  }, [url, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
  return data as T;
}
