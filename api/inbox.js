// Vercel Serverless Function to manage test inboxes via Webhook.site
// STRICTLY PROTECTED: requires valid admin session JWT issued by /api/auth.

import crypto from 'node:crypto';
import {
  applySecurityHeaders,
  checkIpRateLimit,
  getClientIp,
  requireAdminSession,
  sanitizeErrorMessage,
} from './_lib/security.js';

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Content-Type, Authorization, X-TaskHub-Token',
  });

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const ip = getClientIp(req);
  const rate = checkIpRateLimit('api_inbox', ip, 30);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Zbyt wiele zapytań. Spróbuj za chwilę.' });
  }

  const session = requireAdminSession(req);
  if (!session.ok) {
    return res.status(session.status).json({ error: session.error });
  }

  const { action, token } = req.method === 'POST' ? req.body || {} : req.query || {};

  try {
    if (action === 'create') {
      const resp = await fetch('https://webhook.site/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!resp.ok) {
        throw new Error(`Błąd tworzenia skrzynki (${resp.status})`);
      }
      const data = await resp.json();
      const uuid = data.uuid;
      return res.status(200).json({
        success: true,
        token: uuid,
        email: `${uuid}@email.webhook.site`,
        expiresAt: data.expires_at,
      });
    }

    if (action === 'get') {
      if (!token || typeof token !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(token.trim())) {
        return res.status(400).json({ error: 'Nieprawidłowy parametr token' });
      }

      const cleanToken = token.trim();
      const resp = await fetch(`https://webhook.site/token/${cleanToken}/requests?sorting=newest`, {
        headers: { Accept: 'application/json' },
      });

      if (!resp.ok) {
        return res.status(resp.status).json({ error: `Błąd odpytywania skrzynki (${resp.status})` });
      }

      const result = await resp.json();
      const rawRequests = Array.isArray(result?.data) ? result.data : [];

      const messages = rawRequests.map((reqItem) => {
        let parsedBody = reqItem.content || '';
        let subject = 'Wiadomość testowa';
        let sender = 'Nieznany nadawca';

        const h = reqItem.headers || {};
        if (h.subject) subject = Array.isArray(h.subject) ? h.subject[0] : h.subject;
        if (h.from) sender = Array.isArray(h.from) ? h.from[0] : h.from;

        if (typeof parsedBody === 'string' && parsedBody.trim().startsWith('{')) {
          try {
            const jsonBody = JSON.parse(parsedBody);
            if (jsonBody.subject) subject = jsonBody.subject;
            if (jsonBody.from || jsonBody.sender) sender = jsonBody.from || jsonBody.sender;
            if (jsonBody.content || jsonBody.body || jsonBody.text) {
              parsedBody = jsonBody.content || jsonBody.body || jsonBody.text;
            }
          } catch {}
        }

        return {
          id: reqItem.uuid || crypto.randomBytes(8).toString('hex'),
          createdAt: reqItem.created_at,
          sender,
          subject,
          body: typeof parsedBody === 'string' ? parsedBody : JSON.stringify(parsedBody),
          rawType: reqItem.type || 'email',
        };
      });

      return res.status(200).json({
        success: true,
        total: messages.length,
        messages,
      });
    }

    if (action === 'clear') {
      if (!token || typeof token !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(token.trim())) {
        return res.status(400).json({ error: 'Nieprawidłowy parametr token' });
      }
      await fetch(`https://webhook.site/token/${token.trim()}/requests`, { method: 'DELETE' });
      return res.status(200).json({ success: true });
    }

    if (action === 'simulate') {
      const targetToken = token || (req.body && req.body.token);
      if (!targetToken || typeof targetToken !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(targetToken.trim())) {
        return res.status(400).json({ error: 'Nieprawidłowy parametr token' });
      }

      const sampleEmail = req.body?.sample || {
        from: 'Marek Wiśniewski <kontakt@studio-arch.pl>',
        subject: 'Zlecenie: Wizualizacja wnętrz apartamentu w Warszawie',
        content: `Cześć Jakub,\n\nPrzesyłam rzuty i wytyczne do nowego zlecenia.`,
      };

      await fetch(`https://webhook.site/${targetToken.trim()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sampleEmail),
      });

      return res.status(200).json({ success: true, simulated: sampleEmail });
    }

    return res.status(400).json({ error: 'Nieznana akcja (dozwolone: create, get, clear, simulate)' });
  } catch (err) {
    console.error('api/inbox error:', sanitizeErrorMessage(err?.message));
    return res.status(500).json({ error: 'Błąd serwera skrzynki' });
  }
}
