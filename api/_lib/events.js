// Shared internal helper (not exposed as a public Vercel route under api/_lib/)
// Persists structured, secret-free workflow events in Supabase taskhub_state ("mcp_events")
// and optionally dispatches an HMAC-SHA256 signed webhook if MCP_WEBHOOK_URL is configured.

import crypto from 'node:crypto';
import { readStateKeyServer, upsertStateKeyServer } from './supabaseServer.js';
import { sanitizeErrorMessage } from './security.js';

export const MCP_EVENTS_KEY = 'mcp_events';
const MAX_EVENTS_BUFFER = 200;

export const VALID_EVENT_TYPES = [
  'materials_uploaded',
  'drive_folder_ensured',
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
  'mortgage_payment_updated',
  'mortgage_payment_deleted',
  'month_closed',
  'security_alert',
];

async function readEventsList() {
  const data = await readStateKeyServer(MCP_EVENTS_KEY);
  return Array.isArray(data) ? data : [];
}

async function saveEventsList(events) {
  await upsertStateKeyServer(MCP_EVENTS_KEY, events);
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
    console.warn('emitTaskHubEvent warning:', sanitizeErrorMessage(err?.message));
    return null;
  }
}
