// Shared server-side Supabase helper (never exposed as a public Vercel route under api/_lib/)
// Prefers SUPABASE_SERVICE_ROLE_KEY (server-only, bypasses RLS once anon is locked down).
// Falls back to anon key ONLY when SUPABASE_SERVICE_ROLE_KEY is not yet configured in Vercel
// so migration to strict RLS has zero downtime.

import { createClient } from '@supabase/supabase-js';

const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

export function isServiceRoleConfigured() {
  return Boolean(
    String(
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SERVICE_KEY ||
        ''
    ).trim()
  );
}

export function getSupabaseServerConfig() {
  const url = String(
    process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.VITE_SUPABASE_PROJECT_URL ||
      FALLBACK_SUPABASE_URL
  ).trim();

  // Strictly prefer server-only service role key (NEVER expose via VITE_* to frontend)
  const serviceKey = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_KEY ||
      ''
  ).trim();

  const anonKey = String(
    process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_KEY ||
      FALLBACK_SUPABASE_ANON_KEY
  ).trim();

  return {
    url,
    key: serviceKey || anonKey,
    usingServiceRole: Boolean(serviceKey),
  };
}

export function getSupabaseServerClient() {
  const { url, key } = getSupabaseServerConfig();
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function buildSupabaseRestHeaders(apiKey, extra = {}) {
  const headers = {
    apikey: apiKey,
    ...extra,
  };
  // Legacy JWT keys (eyJ...) require Authorization: Bearer; new Supabase sb_secret_ keys authenticate via apikey header
  if (typeof apiKey === 'string' && apiKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

export async function readStateKeyServer(key) {
  const { url, key: apiKey } = getSupabaseServerConfig();
  const res = await fetch(
    `${url}/rest/v1/taskhub_state?key=eq.${encodeURIComponent(key)}&select=data`,
    {
      headers: buildSupabaseRestHeaders(apiKey),
    }
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0 ? rows[0]?.data ?? null : null;
}

export async function readStateKeysServer(keys) {
  const client = getSupabaseServerClient();
  const { data, error } = await client
    .from('taskhub_state')
    .select('key, data, updated_at')
    .in('key', keys);
  if (error) {
    throw new Error(`Supabase read failed: ${error.message}`);
  }
  return new Map((data || []).map((row) => [row.key, row.data]));
}

export async function upsertStateKeyServer(key, data) {
  const { url, key: apiKey } = getSupabaseServerConfig();
  const res = await fetch(`${url}/rest/v1/taskhub_state?on_conflict=key`, {
    method: 'POST',
    headers: buildSupabaseRestHeaders(apiKey, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify({
      key,
      data,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) {
    throw new Error(`Supabase upsert failed (HTTP ${res.status})`);
  }
}

export async function upsertStateRowsServer(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const client = getSupabaseServerClient();
  const nowIso = new Date().toISOString();
  const payload = rows.map((r) => ({
    key: r.key,
    data: r.data,
    updated_at: r.updated_at || nowIso,
  }));
  const { error } = await client
    .from('taskhub_state')
    .upsert(payload, { onConflict: 'key' });
  if (error) {
    throw new Error(`Supabase batch upsert failed: ${error.message}`);
  }
}

export async function deleteStateKeysServer(keys) {
  if (!Array.isArray(keys) || keys.length === 0) return;
  const client = getSupabaseServerClient();
  const { error } = await client.from('taskhub_state').delete().in('key', keys);
  if (error) {
    throw new Error(`Supabase delete failed: ${error.message}`);
  }
}
