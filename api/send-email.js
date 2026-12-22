// Vercel Serverless Function to dispatch emails via Resend
// STRICTLY PROTECTED:
// - Admin JWT session required for all studio emails/reminders/tests.
// - Unauthenticated callers are ONLY permitted for verified Client Review notifications
//   (existing client_review:<token> in DB), strictly delivered ONLY to Jakub's configured recipientEmail.

import { emitTaskHubEvent } from './_lib/events.js';
import {
  applySecurityHeaders,
  checkIpRateLimit,
  getClientIp,
  requireAdminSession,
  sanitizeErrorMessage,
} from './_lib/security.js';
import { readStateKeyServer } from './_lib/supabaseServer.js';

const DEFAULT_RECIPIENT = 'jakub.cieslik.biz@gmail.com';
const REVIEW_TOKEN_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'POST, OPTIONS',
    headers: 'Content-Type, Authorization, X-TaskHub-Token',
  });

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const ip = getClientIp(req);
  const session = requireAdminSession(req);
  const isAdmin = session.ok;

  const rate = checkIpRateLimit(isAdmin ? 'send_email_admin' : 'send_email_public', ip, isAdmin ? 30 : 10);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Zbyt wiele prób wysyłki. Spróbuj za chwilę.' });
  }

  try {
    const { to, subject, html, apiKey: clientApiKey, scheduled_at, attachments, eventMeta } = req.body || {};

    let cloudSettings = null;
    const isClientReviewEvent =
      eventMeta &&
      typeof eventMeta === 'object' &&
      (eventMeta.type === 'client_review_feedback' || eventMeta.type === 'client_review_approved');

    // Non-admin callers MUST prove a real, existing Client Review token — blocks open Resend relay!
    if (!isAdmin) {
      if (!isClientReviewEvent) {
        return res.status(401).json({ error: 'Brak autoryzacji. Wymagana aktywna sesja TaskHub.' });
      }
      const reviewToken = typeof eventMeta.reviewToken === 'string' ? eventMeta.reviewToken.trim() : '';
      if (!REVIEW_TOKEN_RE.test(reviewToken)) {
        return res.status(403).json({ error: 'Nieprawidłowy token Panelu Korekt.' });
      }
      const existingReview = await readStateKeyServer(`client_review:${reviewToken}`);
      if (!existingReview || existingReview.token !== reviewToken) {
        return res.status(403).json({ error: 'Nie znaleziono aktywnego Panelu Korekt.' });
      }
    }

    if (eventMeta && typeof eventMeta === 'object' && eventMeta.type) {
      await emitTaskHubEvent(eventMeta);
      if (isClientReviewEvent) {
        cloudSettings = await readStateKeyServer('email_settings');
        if (cloudSettings?.reviewFeedbackEmailEnabled === false) {
          return res.status(200).json({
            ok: true,
            skipped: true,
            reason: 'muted_for_muse',
          });
        }
      }
    }

    cloudSettings = cloudSettings || (await readStateKeyServer('email_settings'));

    let apiKey =
      process.env.RESEND_API_KEY ||
      (typeof process.env.VITE_RESEND_API_KEY === 'string' ? process.env.VITE_RESEND_API_KEY : '') ||
      '';

    if (!apiKey && cloudSettings?.resendApiKey && typeof cloudSettings.resendApiKey === 'string') {
      apiKey = cloudSettings.resendApiKey.trim();
    }

    // Only authenticated admin sessions may pass a custom clientApiKey override
    if (!apiKey && isAdmin && clientApiKey && typeof clientApiKey === 'string') {
      apiKey = clientApiKey.trim();
    }

    if (!apiKey) {
      return res.status(400).json({ error: 'Brak klucza Resend API (ustaw RESEND_API_KEY w Vercel lub w Ustawieniach TaskHub)' });
    }

    // Public review notifications ALWAYS go strictly to Jakub's configured recipient — NEVER caller-supplied `to`
    const effectiveTo = isAdmin
      ? to || cloudSettings?.recipientEmail || DEFAULT_RECIPIENT
      : cloudSettings?.recipientEmail || DEFAULT_RECIPIENT;

    if (!effectiveTo || !subject || !html) {
      return res.status(400).json({ error: 'Brak wymaganych pól (to, subject, html)' });
    }

    const payload = {
      from: 'TaskHub <onboarding@resend.dev>',
      to: Array.isArray(effectiveTo) ? effectiveTo : [effectiveTo],
      subject: String(subject).slice(0, 250),
      html: String(html).slice(0, 100000),
    };

    if (isAdmin && scheduled_at) {
      payload.scheduled_at = scheduled_at;
    }

    if (isAdmin && attachments && Array.isArray(attachments)) {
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
      return res.status(resendResponse.status).json({ error: sanitizeErrorMessage(data?.message || 'Błąd Resend API') });
    }

    return res.status(200).json({ id: data?.id || null, ok: true });
  } catch (error) {
    console.error('api/send-email error:', sanitizeErrorMessage(error?.message));
    return res.status(500).json({ error: 'Błąd serwera pocztowego' });
  }
}
