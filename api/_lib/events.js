// Shared internal helper (not exposed as a public Vercel route under api/_lib/)
// Persists structured, secret-free workflow events in Supabase taskhub_state ("mcp_events")
// and optionally dispatches an HMAC-SHA256 signed webhook if MCP_WEBHOOK_URL is configured.

import crypto from 'node:crypto';

const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

export const MCP_EVENTS_KEY = 'mcp_events';
const MAX_EVENTS_BUFFER = 200;

export const VALID_EVENT_TYPES = [
  'materials_uploaded',
  'renders_imported',
  'client_review_feedback',
  'client_review_approved',
  'finals_ready',
  'task_email_sent',
  'invoice_upserted',
  'invoice_paid',
  'client_created',
  'client_updated',
  'client_merged',
];

function getSupabaseConfig() {
  const url =
    process.env.VITE_SUPABASE_URL ||
    process.env.VITE_SUPABASE_PROJECT_URL ||
    process.env.SUPABASE_URL ||
    FALLBACK_SUPABASE_URL;
  const key =
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    FALLBACK_SUPABASE_ANON_KEY;
  return { url, key };
}

async function readEventsList() {
  const { url, key } = getSupabaseConfig();
  const res = await fetch(
    `${url}/rest/v1/taskhub_state?key=eq.${encodeURIComponent(MCP_EVENTS_KEY)}&select=data`,
    {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
    }
  );
  if (!res.ok) return [];
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && Array.isArray(rows[0]?.data) ? rows[0].data : [];
}

async function saveEventsList(events) {
  const { url, key } = getSupabaseConfig();
  await fetch(`${url}/rest/v1/taskhub_state?on_conflict=key`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      key: MCP_EVENTS_KEY,
      data: events,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function dispatchOptionalWebhook(event) {
  const webhookUrl = String(process.env.MCP_WEBHOOK_URL || '').trim();
  if (!webhookUrl || !/^https:\/\//i.test(webhookUrl)) {
    return { dispatched: false };
  }

  const bodyStr = JSON.stringify(event);
  const headers = {
    'Content-Type': 'application/json',
    'X-TaskHub-Event': event.type,
    'X-TaskHub-Event-Id': event.id,
  };

  const secret = String(process.env.MCP_WEBHOOK_SECRET || '').trim();
  if (secret) {
    const sig = crypto.createHmac('sha256', secret).update(bodyStr, 'utf8').digest('hex');
    headers['X-TaskHub-Signature-256'] = `sha256=${sig}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: bodyStr,
      signal: controller.signal,
    });
    return { dispatched: true, status: res.status };
  } catch {
    return { dispatched: false, error: 'webhook_timeout_or_network' };
  } finally {
    clearTimeout(timer);
  }
}

export async function emitTaskHubEvent(payload = {}) {
  try {
    const type = String(payload.type || '').trim();
    if (!VALID_EVENT_TYPES.includes(type)) return null;

    const nowIso = new Date().toISOString();
    const event = {
      id: `evt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      type,
      ts: nowIso,
      taskId: payload.taskId || null,
      projectTitle: payload.projectTitle ? String(payload.projectTitle).slice(0, 200) : null,
      clientName: payload.clientName ? String(payload.clientName).slice(0, 160) : null,
      reviewToken: payload.reviewToken || null,
      round: typeof payload.round === 'number' ? payload.round : null,
      clientReviewUrl: payload.clientReviewUrl || null,
      driveFolderUrl: payload.driveFolderUrl || null,
      finalsUrl: payload.finalsUrl || null,
      summary: payload.summary ? String(payload.summary).slice(0, 300) : null,
      ...(payload.meta && typeof payload.meta === 'object' ? { meta: payload.meta } : {}),
    };

    const current = await readEventsList();
    const next = [event, ...current].slice(0, MAX_EVENTS_BUFFER);
    await saveEventsList(next);
    await dispatchOptionalWebhook(event);
    return event;
  } catch (err) {
    console.warn('emitTaskHubEvent warning:', err?.message || err);
    return null;
  }
}
