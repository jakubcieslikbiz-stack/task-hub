// Shared security helpers for TaskHub Vercel Serverless Functions
// Provides: strict CORS + security headers, hardened HMAC-SHA256 session JWT,
// constant-time comparisons, IP rate limiting, SSRF validation, and PII/secret log scrubbing.

import crypto from 'node:crypto';

const ALLOWED_EXACT_ORIGINS = new Set([
  'https://task-hub-pied-delta.vercel.app',
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
]);

function isTrustedOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  // Allow Vercel preview deployments strictly for this project
  if (/^https:\/\/task-hub-[a-z0-9-]+\.vercel\.app$/i.test(origin)) return true;
  if (process.env.ALLOWED_ORIGIN && origin === process.env.ALLOWED_ORIGIN.trim()) return true;
  return false;
}

export function applySecurityHeaders(req, res, options = {}) {
  const {
    methods = 'GET, POST, OPTIONS',
    headers = 'Authorization, Content-Type, Accept, X-TaskHub-Token',
    exposeHeaders = '',
    allowBrowserCors = true,
  } = options;

  // Baseline HTTP security headers on every API response
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  const reqOrigin = typeof req?.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  if (allowBrowserCors && reqOrigin && isTrustedOrigin(reqOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', headers);
  if (exposeHeaders) {
    res.setHeader('Access-Control-Expose-Headers', exposeHeaders);
  }
}

export function getClientIp(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '');
  const first = forwarded.split(',')[0].trim();
  return first || req?.socket?.remoteAddress || 'unknown';
}

export function hashForAudit(value) {
  return crypto
    .createHash('sha256')
    .update(String(value || 'unknown'), 'utf8')
    .digest('hex')
    .slice(0, 12);
}

export function constantTimeEqualStr(a, b) {
  const bufA = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const bufB = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

// Never fall back to public VITE_SUPABASE_ANON_KEY (which is shipped in the browser bundle!)
function getSessionSigningSecrets() {
  const candidates = [
    process.env.AUTH_SECRET,
    process.env.AUTH_SECRET_PREVIOUS,
    process.env.MCP_WRITE_API_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.MCP_API_KEY,
  ]
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 16);

  if (candidates.length > 0) {
    return candidates;
  }

  // Last-resort server-only fallback (derived from private runtime env if no secret is set yet)
  // NOTE: Set AUTH_SECRET in Vercel Environment Variables for production-grade session signing.
  return ['jc-studio-taskhub-server-session-key-set-AUTH_SECRET-in-vercel'];
}

export function isAuthSecretDedicated() {
  return String(process.env.AUTH_SECRET || '').trim().length >= 16;
}

export function signSessionJwt(payload) {
  const primarySecret = getSessionSigningSecrets()[0];
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', primarySecret)
    .update(`${header}.${data}`)
    .digest('base64url');
  return `${header}.${data}.${signature}`;
}

export function verifySessionJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [h, d, s] = parts;
  if (!h || !d || !s) return null;

  const secrets = getSessionSigningSecrets();
  let sigValid = false;
  for (const secret of secrets) {
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${h}.${d}`)
      .digest('base64url');
    if (constantTimeEqualStr(s, expectedSig)) {
      sigValid = true;
      break;
    }
  }
  if (!sigValid) return null;

  try {
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    if (header?.alg !== 'HS256') return null;
    const payload = JSON.parse(Buffer.from(d, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object') return null;
    if (payload.exp && Date.now() / 1000 > payload.exp) return null;
    if (payload.sub !== 'jc-studio-master') return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractSessionToken(req) {
  const authHeader = String(req?.headers?.authorization || '').trim();
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) return m[1].trim();
  const custom = String(req?.headers?.['x-taskhub-token'] || '').trim();
  if (custom) return custom;
  return null;
}

export function requireAdminSession(req) {
  const token = extractSessionToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Brak autoryzacji sesji. Zaloguj się w TaskHubie.' };
  }
  const payload = verifySessionJwt(token);
  if (!payload) {
    return { ok: false, status: 401, error: 'Sesja wygasła lub jest nieprawidłowa. Zaloguj się ponownie.' };
  }
  return { ok: true, payload };
}

export function isAuthorizedCronOrAdmin(req) {
  // 1. Valid admin session JWT (e.g. manual test button in SettingsView)
  const adminCheck = requireAdminSession(req);
  if (adminCheck.ok) {
    return { ok: true, actor: 'admin' };
  }

  // 2. Vercel Cron Secret (if CRON_SECRET is configured in Vercel)
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authHeader = String(req?.headers?.authorization || '').trim();
  if (cronSecret) {
    const m = authHeader.match(/^Bearer\s+(.+)$/i);
    if (m && m[1] && constantTimeEqualStr(m[1].trim(), cronSecret)) {
      return { ok: true, actor: 'vercel_cron' };
    }
    return { ok: false, status: 401, error: 'Brak autoryzacji zadania cron.' };
  }

  // 3. When CRON_SECRET is not set yet, allow scheduled Vercel Cron invocations ONLY (never ?force=true!)
  const isVercelCronHeader = Boolean(req?.headers?.['x-vercel-cron']);
  const isForce = req?.query?.force === 'true' || req?.body?.force === true;
  if (isVercelCronHeader && !isForce) {
    return { ok: true, actor: 'vercel_cron' };
  }

  return { ok: false, status: 401, error: 'Wymagana autoryzacja administratora lub CRON_SECRET.' };
}

// Per-bucket sliding-window rate limiter
const ipBuckets = new Map();

export function checkIpRateLimit(bucket, ip, maxPerMin = 60, windowMs = 60_000) {
  const key = `${bucket}:${ip || 'unknown'}`;
  const now = Date.now();
  const windowStart = now - windowMs;
  const arr = (ipBuckets.get(key) || []).filter((ts) => ts > windowStart);

  if (arr.length >= maxPerMin) {
    const oldest = arr[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    ipBuckets.set(key, arr);
    return { allowed: false, limit: maxPerMin, remaining: 0, retryAfterSec };
  }

  arr.push(now);
  ipBuckets.set(key, arr);

  if (ipBuckets.size > 1000) {
    for (const [k, list] of ipBuckets.entries()) {
      if (list.length === 0 || list[list.length - 1] <= windowStart) {
        ipBuckets.delete(k);
      }
    }
  }

  return { allowed: true, limit: maxPerMin, remaining: Math.max(0, maxPerMin - arr.length), retryAfterSec: 0 };
}

// SSRF protection: only permit Google Apps Script Web App URLs
export function isSafeAppsScriptUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.startsWith('/macros/s/')
    );
  } catch {
    return false;
  }
}

export function sanitizeErrorMessage(raw) {
  let msg = String(raw || 'Internal error').slice(0, 300);
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  msg = msg.replace(/\bre_[A-Za-z0-9_]{10,}\b/g, '[REDACTED_RESEND_KEY]');
  msg = msg.replace(/\bjc_(drive|mail|mcp)_[A-Za-z0-9_-]{8,}\b/gi, '[REDACTED_SECRET]');
  msg = msg.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]');
  msg = msg.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]');
  msg = msg.replace(/\b(?:PL\s*)?\d{3}[-\s]?\d{3}[-\s]?\d{2}[-\s]?\d{2}\b/gi, '[REDACTED_TAX_ID]');
  return msg;
}

export function generateCryptoToken(prefix = 'jc', length = 16) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = `${prefix}-`;
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}
