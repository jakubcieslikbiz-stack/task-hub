// Vercel Serverless Function: Direct Client Email Sender via Jakub's jc.visualization.studio@gmail.com Google Apps Script
// STRICTLY PROTECTED: requires valid admin session JWT issued by /api/auth.

import {
  applySecurityHeaders,
  checkIpRateLimit,
  getClientIp,
  isSafeAppsScriptUrl,
  requireAdminSession,
  sanitizeErrorMessage,
} from './_lib/security.js';
import { readStateKeyServer } from './_lib/supabaseServer.js';

const CLIENT_GMAIL_SETTINGS_KEY = 'client_gmail_settings';

const JC_STUDIO_HTML_SIGNATURE = `
<div style="margin-top:20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px; max-width:600px; background-color:transparent; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color:#181B18;">
  <tr>
    <td style="padding:16px 0; background-color:transparent;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
        <tr>
          <td width="120" valign="bottom" align="left" style="width:120px; padding:16px 42px 0 0; vertical-align:bottom;">
            <img src="https://task-hub-pied-delta.vercel.app/logo-jc-studio.png" alt="jc studio" width="120" height="100" border="0" style="display:block; width:120px; height:100px; border:0; outline:none; text-decoration:none;">
          </td>
          <td valign="top" align="left" style="border-left:2px solid #8CA168; padding:6px 0 0 22px; vertical-align:top;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
              <tr>
                <td style="padding:0 0 11px 0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:20px; line-height:24px; font-weight:500; color:#181B18; letter-spacing:0.1px;">
                  Jakub Cieślik
                </td>
              </tr>
              <tr>
                <td style="padding:0 0 16px 0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:12px; line-height:16px; font-weight:400; color:#181B18;">
                  Wizualizacje architektoniczne
                </td>
              </tr>
              <tr>
                <td style="padding:0 0 12px 0; font-family:'Raleway', 'Helvetica Neue', Arial, sans-serif; font-size:18px; line-height:22px; font-weight:400; color:#8CA168; letter-spacing:0.4px;">
                  <a href="tel:+48600113078" style="color:#8CA168; text-decoration:none;"><span style="color:#8CA168; text-decoration:none;">600 113 078</span></a>
                </td>
              </tr>
              <tr>
                <td style="padding:0 0 13px 0; font-size:1px; line-height:1px;">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%; border-collapse:collapse;">
                    <tr>
                      <td height="1" bgcolor="#CFD2C7" style="height:1px; background-color:#CFD2C7; font-size:1px; line-height:1px;">&nbsp;</td>
                    </tr>
                  </table>
                </td>
              </tr>
              <tr>
                <td style="padding:0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:12px; line-height:15px; font-weight:400; color:#181B18;">
                  Shaping spaces that don't exist&mdash;yet.
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</div>`;

async function callGmailAppsScript(webAppUrl, payload) {
  if (!isSafeAppsScriptUrl(webAppUrl)) {
    throw new Error('Dozwolone są wyłącznie adresy https://script.google.com/macros/s/...');
  }

  const response = await fetch(webAppUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (text.includes('accounts.google.com') || text.includes('Sign in') || text.includes('<!DOCTYPE html')) {
      throw new Error(
        'Skrypt Gmail wymaga dostępu „Who has access: Anyone”. W Apps Script ustaw dostęp na Anyone i zapisz nową wersję.'
      );
    }
    throw new Error(`Nieoczekiwana odpowiedź ze skryptu Gmail (HTTP ${response.status}).`);
  }

  if (!parsed?.ok) {
    throw new Error(parsed?.error || 'Błąd komunikacji ze skryptem Gmail.');
  }

  return parsed;
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'POST, OPTIONS',
    headers: 'Content-Type, Authorization, X-TaskHub-Token',
  });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

  const ip = getClientIp(req);
  const rate = checkIpRateLimit('api_client_gmail', ip, 25);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Zbyt wiele prób wysyłki. Spróbuj za chwilę.' });
  }

  // Strictly require logged-in admin session JWT (blocks open mail relay abuse!)
  const session = requireAdminSession(req);
  if (!session.ok) {
    return res.status(session.status).json({ ok: false, error: session.error });
  }

  try {
    const body = req.body || {};
    const { action } = body;

    if (action === 'status') {
      const settings = await readStateKeyServer(CLIENT_GMAIL_SETTINGS_KEY);
      return res.status(200).json({
        ok: true,
        configured: Boolean(settings?.webAppUrl && settings?.secret),
        senderEmail: settings?.senderEmail || 'jc.visualization.studio@gmail.com',
      });
    }

    if (action === 'ping') {
      let webAppUrl = typeof body.webAppUrl === 'string' ? body.webAppUrl.trim() : '';
      let secret = typeof body.secret === 'string' ? body.secret.trim() : '';

      if (!webAppUrl || !secret) {
        const stored = await readStateKeyServer(CLIENT_GMAIL_SETTINGS_KEY);
        webAppUrl = webAppUrl || stored?.webAppUrl || '';
        secret = secret || stored?.secret || '';
      }

      if (!webAppUrl || !secret) {
        return res.status(400).json({
          ok: false,
          error: 'Brak adresu skryptu Gmail z konta jc.visualization.studio@gmail.com.',
        });
      }

      const result = await callGmailAppsScript(webAppUrl, { secret, action: 'ping' });
      return res.status(200).json(result);
    }

    if (action === 'send') {
      const stored = await readStateKeyServer(CLIENT_GMAIL_SETTINGS_KEY);
      const webAppUrl = (typeof body.webAppUrl === 'string' && body.webAppUrl.trim()) || stored?.webAppUrl || '';
      const secret = (typeof body.secret === 'string' && body.secret.trim()) || stored?.secret || '';

      if (!webAppUrl || !secret) {
        return res.status(400).json({
          ok: false,
          error:
            'Podłącz najpierw skrypt Gmail z konta jc.visualization.studio@gmail.com w Ustawieniach TaskHuba.',
        });
      }

      const to = typeof body.to === 'string' ? body.to.trim() : '';
      const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
      const rawHtml = typeof body.htmlBody === 'string' ? body.htmlBody : '';
      const plainBody = typeof body.plainBody === 'string' ? body.plainBody : '';
      const includeSignature = body.includeSignature !== false;

      if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return res.status(400).json({ ok: false, error: 'Podaj poprawny adres e-mail odbiorcy.' });
      }
      if (!subject) {
        return res.status(400).json({ ok: false, error: 'Brak tematu wiadomości.' });
      }

      const fullHtmlBody = includeSignature ? `${rawHtml}${JC_STUDIO_HTML_SIGNATURE}` : rawHtml;

      const result = await callGmailAppsScript(webAppUrl, {
        secret,
        action: 'send',
        to,
        subject,
        plainBody: plainBody || subject,
        htmlBody: fullHtmlBody,
        senderName: 'Jakub Cieślik | JC Studio',
      });

      return res.status(200).json({
        ok: true,
        sentTo: to,
        senderEmail: result.senderEmail || stored?.senderEmail || 'jc.visualization.studio@gmail.com',
      });
    }

    return res.status(400).json({ ok: false, error: 'Nieznana akcja.' });
  } catch (error) {
    console.error('api/client-gmail error:', sanitizeErrorMessage(error?.message));
    return res.status(500).json({
      ok: false,
      error: sanitizeErrorMessage(error?.message || 'Błąd wysyłki maila przez Gmail.'),
    });
  }
}
