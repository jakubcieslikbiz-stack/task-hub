// Vercel Serverless Function to dispatch emails via Resend

import { emitTaskHubEvent } from './_lib/events.js';

const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

async function getCloudEmailSettings() {
  const supabaseUrl =
    process.env.VITE_SUPABASE_URL ||
    process.env.VITE_SUPABASE_PROJECT_URL ||
    process.env.SUPABASE_URL ||
    FALLBACK_SUPABASE_URL;

  const supabaseKey =
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    FALLBACK_SUPABASE_ANON_KEY;

  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/taskhub_state?key=eq.email_settings&select=data`, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    if (Array.isArray(rows) && rows.length > 0 && rows[0]?.data) {
      return rows[0].data;
    }
  } catch {}
  return null;
}

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { to, subject, html, apiKey: clientApiKey, scheduled_at, attachments, eventMeta } = req.body || {};

    let cloudSettings = null;
    if (eventMeta && typeof eventMeta === 'object' && eventMeta.type) {
      await emitTaskHubEvent(eventMeta);
      if (
        eventMeta.type === 'client_review_feedback' ||
        eventMeta.type === 'client_review_approved'
      ) {
        cloudSettings = await getCloudEmailSettings();
        if (cloudSettings?.reviewFeedbackEmailEnabled === false) {
          return res.status(200).json({
            ok: true,
            skipped: true,
            reason: 'muted_for_muse',
          });
        }
      }
    }

    let apiKey =
      process.env.RESEND_API_KEY ||
      (typeof process.env.VITE_RESEND_API_KEY === 'string' ? process.env.VITE_RESEND_API_KEY : '') ||
      '';

    if (!apiKey) {
      cloudSettings = cloudSettings || (await getCloudEmailSettings());
      if (cloudSettings?.resendApiKey && typeof cloudSettings.resendApiKey === 'string') {
        apiKey = cloudSettings.resendApiKey.trim();
      }
    }

    if (!apiKey && clientApiKey && typeof clientApiKey === 'string') {
      apiKey = clientApiKey.trim();
    }

    if (!apiKey) {
      return res.status(400).json({ error: 'Brak klucza Resend API (wklej klucz w Ustawieniach TaskHub)' });
    }

    const effectiveTo = to || cloudSettings?.recipientEmail;

    if (!effectiveTo || !subject || !html) {
      return res.status(400).json({ error: 'Brak wymaganych pól (to, subject, html)' });
    }

    const payload = {
      from: 'TaskHub <onboarding@resend.dev>',
      to: Array.isArray(effectiveTo) ? effectiveTo : [effectiveTo],
      subject,
      html,
    };

    if (scheduled_at) {
      payload.scheduled_at = scheduled_at;
    }

    if (attachments && Array.isArray(attachments)) {
      payload.attachments = attachments;
    }

    const resendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await resendResponse.json();

    if (!resendResponse.ok) {
      return res.status(resendResponse.status).json(data);
    }

    return res.status(200).json(data);
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Błąd serwera pocztowego' });
  }
}
