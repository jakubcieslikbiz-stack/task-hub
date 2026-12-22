// Vercel Serverless Function: Strictly Scoped Public Portal Endpoint (/api/public-portal)
// Serves ONLY public token-gated client views (/review/:token, /upload/:token, /portfolio)
// without EVER exposing private CRM, invoices, finances, mortgage, tasks, settings, or token indexes.
// Enables full Supabase RLS lockdown (anon = DENY ALL) on taskhub_state.

import {
  applySecurityHeaders,
  checkIpRateLimit,
  getClientIp,
  sanitizeErrorMessage,
} from './_lib/security.js';
import {
  readStateKeyServer,
  upsertStateKeyServer,
} from './_lib/supabaseServer.js';

const TOKEN_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const IMAGE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

function sanitizeUploadForPublic(record) {
  if (!record || typeof record !== 'object') return null;
  // Return ONLY fields needed by the client's upload page (never expose internal taskId, notes, or Drive secrets)
  return {
    token: record.token,
    projectTitle: record.projectTitle,
    clientName: record.clientName || undefined,
    studioNote: record.studioNote || undefined,
    status: record.status,
    files: Array.isArray(record.files)
      ? record.files.map((f) => ({
          id: f.id,
          name: f.name,
          size: f.size,
          mimeType: f.mimeType,
          uploadedAt: f.uploadedAt,
        }))
      : [],
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastUploadAt: record.lastUploadAt,
  };
}

function buildReviewSummary(review) {
  const activeShots = (review.shots || []).filter((s) => s.round === review.currentRound);
  const pool = activeShots.length > 0 ? activeShots : review.shots || [];
  const approvedShotsCount = pool.filter((s) => s.status === 'approved').length;
  const openCommentsCount = pool.reduce(
    (sum, shot) =>
      sum +
      (Array.isArray(shot.comments)
        ? shot.comments.filter((c) => c.author === 'client' && !c.resolved).length
        : 0),
    0
  );
  let status = 'waiting_client';
  if (pool.length === 0) status = 'draft';
  else if (
    pool.some(
      (s) =>
        s.status === 'changes_requested' ||
        (Array.isArray(s.comments) && s.comments.some((c) => c.author === 'client' && !c.resolved))
    )
  ) {
    status = 'changes_requested';
  } else if (pool.every((s) => s.status === 'approved') || review.status === 'approved') {
    status = 'approved';
  }

  return {
    token: review.token,
    taskId: review.taskId,
    projectTitle: review.projectTitle,
    clientName: review.clientName,
    currentRound: review.currentRound,
    status,
    shotsCount: pool.length,
    approvedShotsCount,
    openCommentsCount,
    updatedAt: review.updatedAt,
    lastClientActivityAt: review.lastClientActivityAt,
  };
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Content-Type, Accept',
  });

  if (req.method === 'OPTIONS') return res.status(200).end();

  const ip = getClientIp(req);
  const rate = checkIpRateLimit('public_portal', ip, 90);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Zbyt wiele zapytań. Spróbuj za chwilę.' });
  }

  try {
    if (req.method === 'GET') {
      const resource = String(req.query?.resource || '').trim();

      if (resource === 'portfolio') {
        const portfolio = await readStateKeyServer('portfolio');
        return res.status(200).json({
          ok: true,
          data: Array.isArray(portfolio) ? portfolio : [],
        });
      }

      if (resource === 'review') {
        const token = String(req.query?.token || '').trim();
        if (!TOKEN_RE.test(token)) {
          return res.status(400).json({ ok: false, error: 'Nieprawidłowy token projektu.' });
        }
        const review = await readStateKeyServer(`client_review:${token}`);
        if (!review) {
          return res.status(404).json({ ok: false, error: 'Nie znaleziono panelu korekt.' });
        }
        return res.status(200).json({ ok: true, data: review });
      }

      if (resource === 'review_image') {
        const imageKey = String(req.query?.imageKey || '').trim();
        const token = String(req.query?.token || '').trim();
        const shotId = String(req.query?.shotId || '').trim();
        let resolvedKey = '';
        if (imageKey && /^client_review_img:[a-zA-Z0-9_:-]{4,120}$/.test(imageKey)) {
          resolvedKey = imageKey;
        } else if (TOKEN_RE.test(token) && IMAGE_ID_RE.test(shotId)) {
          resolvedKey = `client_review_img:${token}:${shotId}`;
        } else if (IMAGE_ID_RE.test(shotId)) {
          resolvedKey = `client_review_img:${shotId}`;
        } else {
          return res.status(400).json({ ok: false, error: 'Nieprawidłowe parametry ujęcia.' });
        }
        const imgData = await readStateKeyServer(resolvedKey);
        if (!imgData) {
          return res.status(404).json({ ok: false, error: 'Nie znaleziono obrazu ujęcia.' });
        }
        return res.status(200).json({ ok: true, data: imgData });
      }

      if (resource === 'upload') {
        const token = String(req.query?.token || '').trim();
        if (!TOKEN_RE.test(token)) {
          return res.status(400).json({ ok: false, error: 'Nieprawidłowy token strony odbioru.' });
        }
        const record = await readStateKeyServer(`client_upload:${token}`);
        if (!record) {
          return res.status(404).json({ ok: false, error: 'Nie znaleziono strony odbioru materiałów.' });
        }
        return res.status(200).json({ ok: true, data: sanitizeUploadForPublic(record) });
      }

      return res.status(400).json({ ok: false, error: 'Nieznany zasób publiczny.' });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = String(body.action || '').trim();

      // Client submitting review updates (comments, shot approvals, client name) for an EXISTING valid review token ONLY
      if (action === 'save_review_client_update') {
        const token = String(body.token || '').trim();
        const nextReview = body.review;
        if (!TOKEN_RE.test(token) || !nextReview || typeof nextReview !== 'object') {
          return res.status(400).json({ ok: false, error: 'Nieprawidłowe dane aktualizacji.' });
        }

        const existing = await readStateKeyServer(`client_review:${token}`);
        if (!existing || existing.token !== token) {
          return res.status(404).json({ ok: false, error: 'Nie znaleziono panelu korekt.' });
        }

        // Preserve immutable studio-controlled fields (token, taskId, projectTitle, studioIntro, currentRound, createdAt)
        const nowIso = new Date().toISOString();
        const existingShotsById = new Map(
          (Array.isArray(existing.shots) ? existing.shots : []).map((s) => [s.id, s])
        );
        const incomingShots = Array.isArray(nextReview.shots) ? nextReview.shots : [];

        // Clients can only update comments and approval/changes status on existing shots — never inject arbitrary URLs or delete shots
        const safeShots = (Array.isArray(existing.shots) ? existing.shots : []).map((origShot) => {
          const matched = incomingShots.find((s) => s && s.id === origShot.id);
          if (!matched) return origShot;

          const allowedStatus = ['pending', 'approved', 'changes_requested'].includes(matched.status)
            ? matched.status
            : origShot.status;

          const safeComments = Array.isArray(matched.comments)
            ? matched.comments.slice(0, 100).map((c) => ({
                id: String(c.id || `c-${Date.now()}`).slice(0, 80),
                author: c.author === 'studio' ? 'studio' : 'client',
                authorName: c.authorName ? String(c.authorName).slice(0, 100) : undefined,
                text: String(c.text || '').slice(0, 2000),
                x: typeof c.x === 'number' ? Math.max(0, Math.min(100, c.x)) : 50,
                y: typeof c.y === 'number' ? Math.max(0, Math.min(100, c.y)) : 50,
                box:
                  c.box && typeof c.box === 'object'
                    ? {
                        x: Math.max(0, Math.min(100, Number(c.box.x) || 0)),
                        y: Math.max(0, Math.min(100, Number(c.box.y) || 0)),
                        width: Math.max(0, Math.min(100, Number(c.box.width) || 0)),
                        height: Math.max(0, Math.min(100, Number(c.box.height) || 0)),
                      }
                    : undefined,
                resolved: Boolean(c.resolved),
                createdAt: c.createdAt || nowIso,
              }))
            : origShot.comments || [];

          return {
            ...origShot,
            status: allowedStatus,
            comments: safeComments,
          };
        });

        const mergedReview = {
          ...existing,
          clientName:
            typeof nextReview.clientName === 'string' && nextReview.clientName.trim()
              ? nextReview.clientName.trim().slice(0, 120)
              : existing.clientName,
          shots: safeShots,
          updatedAt: nowIso,
          lastClientActivityAt: nowIso,
        };
        const summary = buildReviewSummary(mergedReview);
        mergedReview.status = summary.status;

        await upsertStateKeyServer(`client_review:${token}`, mergedReview);

        // Update index safely on server side
        const currentIdx = await readStateKeyServer('client_reviews_index');
        const idxArr = Array.isArray(currentIdx) ? currentIdx : [];
        const nextIdx = [
          summary,
          ...idxArr.filter((i) => i && i.token !== token && i.taskId !== mergedReview.taskId),
        ].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        await upsertStateKeyServer('client_reviews_index', nextIdx);

        return res.status(200).json({ ok: true, data: mergedReview });
      }

      return res.status(400).json({ ok: false, error: 'Nieobsługiwana akcja publiczna.' });
    }

    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    console.error('api/public-portal error:', sanitizeErrorMessage(err?.message));
    return res.status(500).json({ ok: false, error: 'Błąd serwera portalu klienta.' });
  }
}
