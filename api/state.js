// Vercel Serverless Function: Authenticated TaskHub State Proxy (/api/state)
// Strictly requires a valid admin session JWT issued by /api/auth.
// Enables full Supabase RLS lockdown (anon = DENY ALL) while keeping TaskHub UI fast and seamless.
// Never exposes or allows writing the `auth` row (managed exclusively by /api/auth).

import {
  applySecurityHeaders,
  checkIpRateLimit,
  getClientIp,
  requireAdminSession,
  sanitizeErrorMessage,
} from './_lib/security.js';
import {
  deleteStateKeysServer,
  getSupabaseServerClient,
  upsertStateRowsServer,
} from './_lib/supabaseServer.js';

const FORBIDDEN_STATE_KEYS = new Set(['auth']);

function isValidKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 160) return false;
  if (FORBIDDEN_STATE_KEYS.has(trimmed)) return false;
  return /^[a-zA-Z0-9_:\-./]+$/.test(trimmed);
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Authorization, Content-Type, Accept, X-TaskHub-Token',
  });

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const ip = getClientIp(req);
  const rate = checkIpRateLimit('api_state', ip, 180);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Zbyt wiele zapytań. Spróbuj za chwilę.' });
  }

  const session = requireAdminSession(req);
  if (!session.ok) {
    return res.status(session.status).json({ ok: false, error: session.error });
  }

  try {
    const supabase = getSupabaseServerClient();

    if (req.method === 'GET') {
      const keysParam = typeof req.query?.keys === 'string' ? req.query.keys.trim() : '';
      const loadAll = req.query?.all === '1' || req.query?.all === 'true';

      if (loadAll) {
        const { data, error } = await supabase
          .from('taskhub_state')
          .select('key, data, updated_at')
          .neq('key', 'auth')
          .not('key', 'like', 'client_review_img:%')
          .not('key', 'like', 'client_review:%')
          .not('key', 'like', 'client_upload:%');

        if (error) {
          throw new Error(error.message);
        }

        return res.status(200).json({
          ok: true,
          rows: Array.isArray(data) ? data : [],
        });
      }

      if (!keysParam) {
        return res.status(400).json({ ok: false, error: 'Podaj parametr keys lub all=1.' });
      }

      const keys = keysParam
        .split(',')
        .map((k) => k.trim())
        .filter(isValidKey)
        .slice(0, 50);

      if (keys.length === 0) {
        return res.status(400).json({ ok: false, error: 'Brak dozwolonych kluczy do odczytu.' });
      }

      const { data, error } = await supabase
        .from('taskhub_state')
        .select('key, data, updated_at')
        .in('key', keys);

      if (error) {
        throw new Error(error.message);
      }

      return res.status(200).json({
        ok: true,
        rows: Array.isArray(data) ? data : [],
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action || 'upsert';

      if (action === 'upsert') {
        let rows = [];
        if (Array.isArray(body.rows)) {
          rows = body.rows;
        } else if (typeof body.key === 'string') {
          rows = [{ key: body.key, data: body.data }];
        }

        if (rows.length === 0 || rows.length > 30) {
          return res.status(400).json({ ok: false, error: 'Nieprawidłowa liczba wierszy do zapisu (1-30).' });
        }

        const sanitizedRows = [];
        for (const row of rows) {
          if (!row || !isValidKey(row.key)) {
            return res.status(400).json({ ok: false, error: 'Niedozwolony lub nieprawidłowy klucz stanu.' });
          }
          sanitizedRows.push({
            key: row.key.trim(),
            data: row.data,
          });
        }

        await upsertStateRowsServer(sanitizedRows);
        return res.status(200).json({ ok: true, savedKeys: sanitizedRows.map((r) => r.key) });
      }

      if (action === 'delete') {
        const rawKeys = Array.isArray(body.keys)
          ? body.keys
          : typeof body.key === 'string'
            ? [body.key]
            : [];

        const keys = rawKeys.filter((k) => {
          if (!isValidKey(k)) return false;
          // Only allow deleting scoped ephemeral/client portal keys via proxy
          return (
            k.startsWith('client_review:') ||
            k.startsWith('client_review_img:') ||
            k.startsWith('client_upload:')
          );
        });

        if (keys.length === 0) {
          return res.status(400).json({ ok: false, error: 'Brak dozwolonych kluczy do usunięcia.' });
        }

        await deleteStateKeysServer(keys);
        return res.status(200).json({ ok: true, deletedCount: keys.length });
      }

      return res.status(400).json({ ok: false, error: 'Nieobsługiwana akcja.' });
    }

    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    console.error('api/state error:', sanitizeErrorMessage(err?.message));
    return res.status(500).json({ ok: false, error: 'Błąd komunikacji z bazą danych.' });
  }
}
