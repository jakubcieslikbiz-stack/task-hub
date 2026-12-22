// Vercel Serverless Function: Backendowa autoryzacja JC Studio TaskHub
import crypto from 'node:crypto';
import {
  applySecurityHeaders,
  checkIpRateLimit,
  constantTimeEqualStr,
  getClientIp,
  sanitizeErrorMessage,
  signSessionJwt,
  verifySessionJwt,
} from './_lib/security.js';
import {
  readStateKeyServer,
  upsertStateKeyServer,
} from './_lib/supabaseServer.js';

// Jednokierunkowy skrót SHA-256 dla domyślnego loginu głównego (nigdy jawny login w kodzie)
const REQUIRED_LOGIN_HASH = '8d296bbb2d705962d78a4f50186f5fcf80e4a3cfac336ebf2ed8e3db2360ca2e';

// Ochrona przed atakami brute-force (blokada na 15 minut po 5 błędach)
const failedAttempts = new Map();

function isBruteForceBlocked(ip) {
  if (!ip) return false;
  const record = failedAttempts.get(ip);
  if (!record) return false;
  if (Date.now() > record.resetAt) {
    failedAttempts.delete(ip);
    return false;
  }
  return record.count >= 5;
}

function recordFailedAttempt(ip) {
  if (!ip) return;
  const now = Date.now();
  const record = failedAttempts.get(ip) || { count: 0, resetAt: now + 15 * 60 * 1000 };
  record.count += 1;
  record.resetAt = now + 15 * 60 * 1000;
  failedAttempts.set(ip, record);
}

function clearFailedAttempts(ip) {
  if (ip) failedAttempts.delete(ip);
}

async function getStoredAuthCredentials() {
  return readStateKeyServer('auth');
}

async function saveAuthCredentialsToSupabase(newCreds) {
  await upsertStateKeyServer('auth', newCreds);
}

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

  const clientIp = getClientIp(req);
  const ipRate = checkIpRateLimit('api_auth', clientIp, 30);
  if (!ipRate.allowed) {
    res.setHeader('Retry-After', String(ipRate.retryAfterSec));
    return res.status(429).json({ error: 'Zbyt wiele zapytań. Spróbuj za chwilę.' });
  }

  try {
    const { action, login, password, currentPassword, newPassword, token, rememberDevice } = req.body || {};

    // 1. Sprawdzenie statusu konfiguracji hasła (zwraca WYŁĄCZNIE flagę boolean — nigdy hash ani salt!)
    if (action === 'status') {
      const creds = await getStoredAuthCredentials();
      return res.status(200).json({ isConfigured: Boolean(creds?.hash && creds?.salt) });
    }

    // 2. Weryfikacja aktywnego tokena sesji
    if (action === 'verify-token') {
      const candidateToken =
        (typeof token === 'string' && token.trim()) ||
        (typeof req.headers.authorization === 'string' && req.headers.authorization.replace(/^Bearer\s+/i, '').trim()) ||
        '';
      const payload = verifySessionJwt(candidateToken);
      if (!payload) {
        return res.status(401).json({ valid: false, error: 'Sesja wygasła lub jest nieprawidłowa' });
      }
      return res.status(200).json({ valid: true, user: payload.user, exp: payload.exp });
    }

    // 3. Logowanie na backendzie
    if (action === 'login') {
      if (isBruteForceBlocked(clientIp)) {
        return res.status(429).json({
          error: 'Zbyt wiele nieudanych prób logowania. Odczekaj 15 minut.',
        });
      }

      if (!login || !password) {
        return res.status(400).json({ error: 'Podaj login oraz hasło' });
      }

      const inputLoginHash = crypto.createHash('sha256').update(String(login).trim()).digest('hex');
      const creds = await getStoredAuthCredentials();

      const expectedLoginHash = creds?.loginHash || REQUIRED_LOGIN_HASH;
      if (!constantTimeEqualStr(inputLoginHash.toLowerCase(), expectedLoginHash.toLowerCase())) {
        recordFailedAttempt(clientIp);
        return res.status(401).json({ error: 'Nieprawidłowy login lub hasło' });
      }

      if (!creds || !creds.hash || !creds.salt) {
        return res.status(400).json({ error: 'Baza nie zawiera jeszcze skonfigurowanego hasła' });
      }

      const computedHash = crypto
        .pbkdf2Sync(String(password), Buffer.from(creds.salt, 'hex'), 100000, 32, 'sha256')
        .toString('hex');

      const hashA = Buffer.from(computedHash, 'hex');
      const hashB = Buffer.from(creds.hash, 'hex');

      if (hashA.length !== hashB.length || !crypto.timingSafeEqual(hashA, hashB)) {
        recordFailedAttempt(clientIp);
        return res.status(401).json({ error: 'Nieprawidłowy login lub hasło' });
      }

      clearFailedAttempts(clientIp);

      if (!creds.loginHash) {
        creds.loginHash = expectedLoginHash;
        await saveAuthCredentialsToSupabase(creds).catch(() => {});
      }

      // 7 dni dla zaufanego urządzenia (np. Face ID), 24h dla standardowej sesji
      const ttlSeconds = rememberDevice ? 7 * 24 * 60 * 60 : 24 * 60 * 60;
      const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
      const sessionToken = signSessionJwt({
        sub: 'jc-studio-master',
        user: 'master',
        iat: Math.floor(Date.now() / 1000),
        exp,
      });

      return res.status(200).json({
        success: true,
        token: sessionToken,
        expiresAt: exp * 1000,
      });
    }

    // 4. Pierwsza konfiguracja hasła (dozwolona TYLKO gdy w bazie nie ma jeszcze hasła)
    if (action === 'setup') {
      const existing = await getStoredAuthCredentials();
      if (existing && existing.hash && existing.salt) {
        return res.status(409).json({ error: 'Hasło zostało już skonfigurowane.' });
      }
      if (!login || !password || String(password).length < 8) {
        return res.status(400).json({ error: 'Podaj login i hasło (min. 8 znaków).' });
      }
      const inputLoginHash = crypto.createHash('sha256').update(String(login).trim()).digest('hex');
      if (!constantTimeEqualStr(inputLoginHash.toLowerCase(), REQUIRED_LOGIN_HASH.toLowerCase())) {
        return res.status(401).json({ error: 'Nieprawidłowy login główny.' });
      }
      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = crypto
        .pbkdf2Sync(String(password), Buffer.from(newSalt, 'hex'), 100000, 32, 'sha256')
        .toString('hex');
      await saveAuthCredentialsToSupabase({
        loginHash: inputLoginHash,
        hash: newHash,
        salt: newSalt,
        updatedAt: new Date().toISOString(),
      });
      const exp = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
      const sessionToken = signSessionJwt({
        sub: 'jc-studio-master',
        user: 'master',
        iat: Math.floor(Date.now() / 1000),
        exp,
      });
      return res.status(200).json({ success: true, token: sessionToken, expiresAt: exp * 1000 });
    }

    // 5. Zmiana hasła na backendzie
    if (action === 'change-password') {
      const candidateToken =
        (typeof token === 'string' && token.trim()) ||
        (typeof req.headers.authorization === 'string' && req.headers.authorization.replace(/^Bearer\s+/i, '').trim()) ||
        '';
      const payload = verifySessionJwt(candidateToken);
      if (!payload) {
        return res.status(401).json({ error: 'Brak uprawnień. Zaloguj się ponownie.' });
      }

      if (!currentPassword || !newPassword || String(newPassword).length < 8) {
        return res.status(400).json({ error: 'Nowe hasło musi mieć co najmniej 8 znaków.' });
      }

      const creds = await getStoredAuthCredentials();
      if (!creds || !creds.hash || !creds.salt) {
        return res.status(400).json({ error: 'Brak skonfigurowanego hasła w bazie' });
      }

      const currentHash = crypto
        .pbkdf2Sync(String(currentPassword), Buffer.from(creds.salt, 'hex'), 100000, 32, 'sha256')
        .toString('hex');

      const hashA = Buffer.from(currentHash, 'hex');
      const hashB = Buffer.from(creds.hash, 'hex');
      if (hashA.length !== hashB.length || !crypto.timingSafeEqual(hashA, hashB)) {
        return res.status(401).json({ error: 'Aktualne hasło jest nieprawidłowe' });
      }

      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = crypto
        .pbkdf2Sync(String(newPassword), Buffer.from(newSalt, 'hex'), 100000, 32, 'sha256')
        .toString('hex');

      await saveAuthCredentialsToSupabase({
        loginHash: creds.loginHash || REQUIRED_LOGIN_HASH,
        hash: newHash,
        salt: newSalt,
        updatedAt: new Date().toISOString(),
      });

      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Nieobsługiwana akcja' });
  } catch (err) {
    console.error('Backend Auth Error:', sanitizeErrorMessage(err?.message));
    return res.status(500).json({ error: 'Błąd serwera autoryzacji' });
  }
}
