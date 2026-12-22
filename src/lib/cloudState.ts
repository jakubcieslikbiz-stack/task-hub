// Authenticated cloud state client (/api/state) + scoped public portal client (/api/public-portal)
// Enables full Supabase RLS lockdown (anon = DENY ALL) while keeping zero-downtime fallback for local Vite dev.

import { getAuthToken } from './auth';
import { supabase } from './supabase';

export function getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getAuthToken();
  const headers: Record<string, string> = { ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export interface CloudStateRow {
  key: string;
  data: any;
  updated_at?: string;
}

/**
 * Loads all private TaskHub panel rows via authenticated /api/state?all=1.
 * Falls back to direct Supabase only if /api/state is unreachable (e.g. local Vite dev without Vercel functions).
 */
export async function fetchAllPrivateState(): Promise<{ rows: CloudStateRow[]; error?: string; unauthorized?: boolean }> {
  const token = getAuthToken();
  if (token) {
    try {
      const res = await fetch('/api/state?all=1', {
        method: 'GET',
        headers: getAuthHeaders(),
      });
      if (res.status === 401) {
        return { rows: [], unauthorized: true, error: 'Sesja wygasła.' };
      }
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && Array.isArray(json.rows)) {
          return { rows: json.rows };
        }
      }
    } catch {
      // Fallback below for local dev
    }
  }

  if (!supabase) return { rows: [] };
  const { data, error } = await supabase
    .from('taskhub_state')
    .select('key, data')
    .neq('key', 'auth')
    .not('key', 'like', 'client_review_img:%')
    .not('key', 'like', 'client_review:%')
    .not('key', 'like', 'client_upload:%');

  if (error) return { rows: [], error: error.message };
  return { rows: Array.isArray(data) ? data : [] };
}

export async function fetchPrivateStateKeys(keys: string[]): Promise<Map<string, any>> {
  const result = new Map<string, any>();
  if (keys.length === 0) return result;

  const token = getAuthToken();
  if (token) {
    try {
      const qs = encodeURIComponent(keys.join(','));
      const res = await fetch(`/api/state?keys=${qs}`, {
        method: 'GET',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && Array.isArray(json.rows)) {
          for (const row of json.rows) {
            result.set(row.key, row.data);
          }
          return result;
        }
      }
    } catch {
      // Fallback below for local dev
    }
  }

  if (!supabase) return result;
  const { data, error } = await supabase
    .from('taskhub_state')
    .select('key, data')
    .in('key', keys);

  if (!error && Array.isArray(data)) {
    for (const row of data) {
      result.set(row.key, row.data);
    }
  }
  return result;
}

export async function upsertPrivateState(key: string, data: any): Promise<{ ok: boolean; error?: string }> {
  return upsertPrivateStateBatch([{ key, data }]);
}

export async function upsertPrivateStateBatch(
  rows: Array<{ key: string; data: any }>
): Promise<{ ok: boolean; error?: string }> {
  if (rows.length === 0) return { ok: true };

  const token = getAuthToken();
  if (token) {
    try {
      const res = await fetch('/api/state', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'upsert', rows }),
      });
      if (res.ok) {
        return { ok: true };
      }
      if (res.status === 401) {
        return { ok: false, error: 'Sesja wygasła. Zaloguj się ponownie.' };
      }
    } catch {
      // Fallback below for local dev
    }
  }

  if (!supabase) return { ok: false, error: 'Brak połączenia z bazą.' };
  const nowIso = new Date().toISOString();
  const { error } = await supabase.from('taskhub_state').upsert(
    rows.map((r) => ({ key: r.key, data: r.data, updated_at: nowIso })),
    { onConflict: 'key' }
  );
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deletePrivateStateKeys(keys: string[]): Promise<{ ok: boolean; error?: string }> {
  if (keys.length === 0) return { ok: true };

  const token = getAuthToken();
  if (token) {
    try {
      const res = await fetch('/api/state', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'delete', keys }),
      });
      if (res.ok) return { ok: true };
    } catch {
      // Fallback below
    }
  }

  if (!supabase) return { ok: false };
  const { error } = await supabase.from('taskhub_state').delete().in('key', keys);
  return error ? { ok: false, error: error.message } : { ok: true };
}

// --- Public Portal Scoped Clients (/api/public-portal) ---

export async function fetchPublicPortalResource<T = any>(
  resource: 'portfolio' | 'review' | 'review_image' | 'upload',
  params: Record<string, string> = {}
): Promise<T | null> {
  const qs = new URLSearchParams({ resource, ...params }).toString();
  try {
    const res = await fetch(`/api/public-portal?${qs}`, { method: 'GET' });
    if (res.ok) {
      const json = await res.json();
      if (json?.ok) return json.data as T;
    }
    if (res.status === 404) return null;
  } catch {
    // Fallback below only if running Vite dev without API server
  }
  return null;
}

export async function savePublicReviewUpdate(token: string, review: any): Promise<{ ok: boolean; data?: any; error?: string }> {
  try {
    const res = await fetch('/api/public-portal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_review_client_update', token, review }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.ok) {
      return { ok: true, data: json.data };
    }
    return { ok: false, error: json?.error || `HTTP ${res.status}` };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Błąd sieci' };
  }
}
