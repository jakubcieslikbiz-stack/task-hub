// Vercel Serverless Function: Secure Google Drive Upload Bridge for Client Materials
// Verifies client upload tokens in Supabase and communicates with Jakub's private Google Apps Script Web App
// so client files stream directly into a dedicated Google Drive folder (supporting large DWG/PDF/SKP/ZIP files).

import crypto from 'node:crypto';
import { emitTaskHubEvent } from './_lib/events.js';
import {
  applySecurityHeaders,
  checkIpRateLimit,
  constantTimeEqualStr,
  generateCryptoToken,
  getClientIp,
  isSafeAppsScriptUrl,
  requireAdminSession,
  sanitizeErrorMessage,
} from './_lib/security.js';
import { readStateKeyServer, upsertStateKeyServer } from './_lib/supabaseServer.js';

const DEFAULT_RECIPIENT = 'jakub.cieslik.biz@gmail.com';
const DEFAULT_ROOT_FOLDER = 'JC Studio – Materiały od klientów';
const CLIENT_UPLOADS_INDEX_KEY = 'client_uploads_index';
const CLIENT_UPLOAD_KEY_PREFIX = 'client_upload:';
const CLIENT_REVIEWS_INDEX_KEY = 'client_reviews_index';
const CLIENT_REVIEW_KEY_PREFIX = 'client_review:';
const DRIVE_SETTINGS_KEY = 'drive_settings';

function extractFolderIdFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const m = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  return m && m[1] ? m[1] : '';
}

function generateReviewTokenServer() {
  return generateCryptoToken('jc', 16);
}

function cleanShotTitle(fileName) {
  return String(fileName || 'Ujęcie')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeReviewStatusServer(review) {
  const activeShots = (review.shots || []).filter((s) => s.round === review.currentRound);
  const pool = activeShots.length > 0 ? activeShots : review.shots || [];
  if (pool.length === 0) return 'draft';

  const hasOpenClientChanges = pool.some(
    (s) =>
      s.status === 'changes_requested' ||
      (Array.isArray(s.comments) && s.comments.some((c) => c.author === 'client' && !c.resolved))
  );
  if (hasOpenClientChanges) return 'changes_requested';

  const allApproved = pool.every((s) => s.status === 'approved');
  if (allApproved || review.status === 'approved') return 'approved';

  return 'waiting_client';
}

function buildReviewSummaryServer(review) {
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

  return {
    token: review.token,
    taskId: review.taskId,
    projectTitle: review.projectTitle,
    clientName: review.clientName,
    currentRound: review.currentRound,
    status: computeReviewStatusServer(review),
    shotsCount: pool.length,
    approvedShotsCount,
    openCommentsCount,
    updatedAt: review.updatedAt,
    lastClientActivityAt: review.lastClientActivityAt,
  };
}

async function syncShotsIntoClientReview({
  task,
  existingToken,
  previewFiles = [],
  revisionFiles = [],
}) {
  const nowIso = new Date().toISOString();
  const reviewsIndexRaw = await readStateKey(CLIENT_REVIEWS_INDEX_KEY);
  const reviewsIndex = Array.isArray(reviewsIndexRaw) ? reviewsIndexRaw : [];

  let token = existingToken || '';
  if (!token && task?.id) {
    const matchedIdx = reviewsIndex.find((r) => r && r.taskId === task.id);
    if (matchedIdx?.token) token = matchedIdx.token;
  }

  let review = token ? await readStateKey(`${CLIENT_REVIEW_KEY_PREFIX}${token}`) : null;
  const createdNewReview = !review;

  if (!review) {
    token = token || generateReviewTokenServer();
    review = {
      token,
      taskId: task?.id || `drive-${Date.now()}`,
      projectTitle: task?.title || 'Projekt JC Studio',
      clientName: undefined,
      studioIntro:
        'Poniżej przedstawiam ujęcia do projektu. Możesz kliknąć lub zaznaczyć dowolny fragment ujęcia i dodać uwagę, a na końcu zaakceptować gotowe kadry.',
      currentRound: 1,
      status: 'draft',
      shots: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  const existingShots = Array.isArray(review.shots) ? [...review.shots] : [];
  const existingDriveIds = new Set(
    existingShots
      .map((s) => s.driveFileId || (typeof s.id === 'string' && s.id.startsWith('drive-') ? s.id.slice(6) : ''))
      .filter(Boolean)
  );

  let previewAdded = 0;
  let revisionAdded = 0;

  for (const f of previewFiles) {
    if (!f || !f.id || existingDriveIds.has(f.id)) continue;
    existingDriveIds.add(f.id);
    existingShots.push({
      id: `drive-${f.id}`,
      driveFileId: f.id,
      title: cleanShotTitle(f.name),
      round: 1,
      imageUrl: f.fullUrl || `https://lh3.googleusercontent.com/d/${f.id}=w2400`,
      thumbDataUrl: f.thumbUrl || `https://lh3.googleusercontent.com/d/${f.id}=w600`,
      status: 'pending',
      comments: [],
      createdAt: f.createdAt || nowIso,
    });
    previewAdded++;
  }

  const revisionTargetRound = Math.max(2, Number(review.currentRound) || 1);
  for (const f of revisionFiles) {
    if (!f || !f.id || existingDriveIds.has(f.id)) continue;
    existingDriveIds.add(f.id);
    existingShots.push({
      id: `drive-${f.id}`,
      driveFileId: f.id,
      title: cleanShotTitle(f.name),
      round: revisionTargetRound,
      imageUrl: f.fullUrl || `https://lh3.googleusercontent.com/d/${f.id}=w2400`,
      thumbDataUrl: f.thumbUrl || `https://lh3.googleusercontent.com/d/${f.id}=w600`,
      status: 'pending',
      comments: [],
      createdAt: f.createdAt || nowIso,
    });
    revisionAdded++;
  }

  const addedCount = previewAdded + revisionAdded;

  if (addedCount > 0 || createdNewReview) {
    const nextCurrentRound =
      revisionAdded > 0 ? Math.max(review.currentRound || 1, revisionTargetRound) : review.currentRound || 1;

    const updatedReview = {
      ...review,
      currentRound: nextCurrentRound,
      shots: existingShots,
      updatedAt: nowIso,
    };
    updatedReview.status = computeReviewStatusServer(updatedReview);

    await upsertStateKey(`${CLIENT_REVIEW_KEY_PREFIX}${updatedReview.token}`, updatedReview);

    const summary = buildReviewSummaryServer(updatedReview);
    const nextIndex = [
      summary,
      ...reviewsIndex.filter((item) => item.token !== updatedReview.token && item.taskId !== updatedReview.taskId),
    ].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

    await upsertStateKey(CLIENT_REVIEWS_INDEX_KEY, nextIndex);

    await emitTaskHubEvent({
      type: 'renders_imported',
      taskId: updatedReview.taskId,
      projectTitle: updatedReview.projectTitle,
      clientName: updatedReview.clientName || task?.clientName || null,
      reviewToken: updatedReview.token,
      round: updatedReview.currentRound,
      clientReviewUrl: `https://task-hub-pied-delta.vercel.app/review/${updatedReview.token}`,
      driveFolderUrl: task?.driveFolderUrl || null,
      finalsUrl: task?.driveSubfolders?.ujeciaFinalne || null,
      summary: createdNewReview
        ? `Utworzono Panel Korekt (Runda ${updatedReview.currentRound}, ${addedCount} ujęć)`
        : `Zaimportowano ${addedCount} nowych ujęć do Panelu Korekt (Runda ${updatedReview.currentRound})`,
      meta: { createdNewReview, addedCount, previewAdded, revisionAdded, shotsCount: summary.shotsCount },
    });

    return {
      review: updatedReview,
      index: nextIndex,
      addedCount,
      previewAdded,
      revisionAdded,
      createdNewReview,
    };
  }

  return {
    review,
    index: reviewsIndex,
    addedCount: 0,
    previewAdded: 0,
    revisionAdded: 0,
    createdNewReview: false,
  };
}

async function readStateKey(key) {
  return readStateKeyServer(key);
}

async function upsertStateKey(key, data) {
  await upsertStateKeyServer(key, data);
}

async function callAppsScript(webAppUrl, payload) {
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
        'Google Apps Script wymaga uprawnień dostępu. W oknie Wdróż → Zarządzaj wdrożeniami ustaw „Kto ma dostęp: Każdy (Anyone)” i zapisz nową wersję.'
      );
    }
    throw new Error(`Nieoczekiwana odpowiedź z Google Apps Script (HTTP ${response.status}).`);
  }

  if (!parsed?.ok) {
    throw new Error(parsed?.error || 'Błąd komunikacji z Google Apps Script.');
  }

  return parsed;
}

function extractEmailPrefix(email) {
  if (!email || typeof email !== 'string') return '';
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '';
  return trimmed
    .slice(0, atIdx)
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function sanitizeFolderName(projectTitle, clientName, clientEmail) {
  const emailPrefix = extractEmailPrefix(clientEmail);
  if (emailPrefix) {
    return emailPrefix;
  }
  const cleanTitle = String(projectTitle || 'Projekt')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const cleanClient = clientName
    ? String(clientName)
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40)
    : '';
  return cleanClient && !cleanTitle.toLowerCase().includes(cleanClient.toLowerCase())
    ? `${cleanTitle} (${cleanClient})`
    : cleanTitle;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendUploadNotificationEmail({
  projectTitle,
  clientName,
  clientEmail,
  files,
  clientNotes,
  externalLink,
  driveFolderUrl,
  driveFolderName,
  driveSubfolders,
  publicUrl,
}) {
  try {
    const emailSettings = await readStateKey('email_settings');
    if (emailSettings?.uploadEmailEnabled === false) {
      return { sent: false, reason: 'muted_for_muse' };
    }
    const apiKey =
      process.env.RESEND_API_KEY ||
      (typeof process.env.VITE_RESEND_API_KEY === 'string' ? process.env.VITE_RESEND_API_KEY : '') ||
      (typeof emailSettings?.resendApiKey === 'string' ? emailSettings.resendApiKey.trim() : '');

    if (!apiKey) return { sent: false, reason: 'missing_resend_key' };

    const to = emailSettings?.recipientEmail || DEFAULT_RECIPIENT;
    const filesArr = Array.isArray(files) ? files : [];
    const totalSize = filesArr.reduce((sum, f) => sum + (Number(f.size) || 0), 0);

    const filesHtml =
      filesArr.length > 0
        ? `<ul style="margin: 8px 0 0; padding-left: 18px; color: #f5ede4; font-size: 13px; line-height: 1.7;">
            ${filesArr
              .map(
                (f) =>
                  `<li><strong>${escapeHtml(f.name)}</strong> <span style="color: #9e8f82;">(${formatBytes(f.size)})</span></li>`
              )
              .join('')}
          </ul>`
        : '<p style="margin: 6px 0 0; color: #9e8f82; font-size: 13px;">Brak załączonych plików (przekazano notatkę / link).</p>';

    const notesHtml = clientNotes
      ? `<div style="margin-top: 16px; padding: 14px 16px; border-radius: 12px; background: #140f0c; border: 1px solid #2e231c;">
           <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #d99b5a; margin-bottom: 6px;">Wytyczne od klienta</div>
           <div style="font-size: 13px; color: #f5ede4; white-space: pre-wrap; line-height: 1.6;">${escapeHtml(clientNotes)}</div>
         </div>`
      : '';

    const linkHtml = externalLink
      ? `<div style="margin-top: 12px; padding: 12px 16px; border-radius: 12px; background: #140f0c; border: 1px solid #2e231c;">
           <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #7ec29a; margin-bottom: 4px;">Dodatkowy link zewnętrzny</div>
           <a href="${escapeHtml(externalLink)}" style="color: #7ec29a; font-size: 13px; word-break: break-all;">${escapeHtml(externalLink)}</a>
         </div>`
      : '';

    const subfoldersHtml =
      driveSubfolders && typeof driveSubfolders === 'object'
        ? `<div style="margin-top: 14px; padding: 14px 16px; border-radius: 12px; background: #140f0c; border: 1px solid #2e231c; font-size: 12px; line-height: 1.8;">
             <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #9e8f82; margin-bottom: 6px;">Podfoldery na Dysku Google (${escapeHtml(driveFolderName || projectTitle)})</div>
             ${driveSubfolders.dokumentacja ? `<div>🔒 <a href="${escapeHtml(driveSubfolders.dokumentacja)}" style="color: #f1c38e;">Dokumentacja</a> <span style="color:#8a7c70;">(tylko Ty — tu trafiły pliki klienta)</span></div>` : ''}
             ${driveSubfolders.ujeciaWstepne ? `<div>🔗 <a href="${escapeHtml(driveSubfolders.ujeciaWstepne)}" style="color: #7ec29a;">Ujęcia wstępne</a> <span style="color:#8a7c70;">(każdy z linkiem)</span></div>` : ''}
             ${driveSubfolders.ujeciaFinalne ? `<div>🔗 <a href="${escapeHtml(driveSubfolders.ujeciaFinalne)}" style="color: #7ec29a;">Ujęcia finalne</a> <span style="color:#8a7c70;">(każdy z linkiem)</span></div>` : ''}
             ${driveSubfolders.korekty ? `<div>🔗 <a href="${escapeHtml(driveSubfolders.korekty)}" style="color: #7ec29a;">Korekty</a> <span style="color:#8a7c70;">(każdy z linkiem)</span></div>` : ''}
           </div>`
        : '';

    const folderBtnHtml = driveFolderUrl
      ? `<a href="${escapeHtml(driveFolderUrl)}" style="display: inline-block; padding: 12px 22px; background: #7ec29a; color: #120e0a; font-weight: 700; font-size: 13px; text-decoration: none; border-radius: 999px; margin-right: 10px;">Otwórz folder na Dysku Google →</a>`
      : '';

    const html = `
      <div style="background: #0d0a08; padding: 28px 18px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f5ede4;">
        <div style="max-width: 600px; margin: 0 auto; background: #1a1410; border: 1px solid #2e231c; border-radius: 20px; padding: 28px;">
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.2em; color: #7ec29a; margin-bottom: 8px;">JC STUDIO • NOWE MATERIAŁY OD KLIENTA</div>
          <h1 style="margin: 0 0 6px; font-size: 22px; font-weight: 600; color: #f5ede4;">${escapeHtml(projectTitle)}</h1>
          <p style="margin: 0 0 18px; font-size: 13px; color: #9e8f82;">
            ${clientName ? `Klient: <strong style="color: #f5ede4;">${escapeHtml(clientName)}</strong> • ` : ''}${clientEmail ? `E-mail: <strong style="color: #f5ede4;">${escapeHtml(clientEmail)}</strong> • ` : ''}Przesłano <strong style="color: #f5ede4;">${filesArr.length}</strong> ${filesArr.length === 1 ? 'plik' : 'plików'} (${formatBytes(totalSize)})
          </p>

          <div style="padding: 14px 16px; border-radius: 12px; background: #140f0c; border: 1px solid #2e231c;">
            <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #d99b5a;">Przesłane pliki (w folderze Dokumentacja)</div>
            ${filesHtml}
          </div>

          ${notesHtml}
          ${linkHtml}
          ${subfoldersHtml}

          <div style="margin-top: 22px;">
            ${folderBtnHtml}
            ${
              publicUrl
                ? `<a href="${escapeHtml(publicUrl)}" style="display: inline-block; padding: 11px 18px; background: #261d17; color: #f5ede4; font-size: 12px; text-decoration: none; border-radius: 999px; border: 1px solid #3d2f24;">Podgląd strony odbioru</a>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    const subject = `📁 Materiały od klienta: ${projectTitle} (${filesArr.length} ${filesArr.length === 1 ? 'plik' : 'plików'})`;

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'TaskHub <onboarding@resend.dev>',
        to: [to],
        subject,
        html,
      }),
    });

    return { sent: resendRes.ok };
  } catch (err) {
    return { sent: false, error: err?.message };
  }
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
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const ip = getClientIp(req);
  const rate = checkIpRateLimit('api_drive_bridge', ip, 60);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Zbyt wiele zapytań. Spróbuj za chwilę.' });
  }

  try {
    const body = req.body || {};
    const { action } = body;

    // Admin-only actions MUST have a valid session JWT from /api/auth
    const ADMIN_DRIVE_ACTIONS = new Set([
      'ping',
      'ensure_task_folder',
      'sync_task_review_from_drive',
      'sync_all_from_drive',
    ]);
    if (ADMIN_DRIVE_ACTIONS.has(action)) {
      const session = requireAdminSession(req);
      if (!session.ok) {
        return res.status(session.status).json({ ok: false, error: session.error });
      }
    }

    // 1. Check whether Google Drive bridge is configured (public-safe, never exposes secret/URL)
    if (action === 'status') {
      const settings = await readStateKey(DRIVE_SETTINGS_KEY);
      return res.status(200).json({
        ok: true,
        configured: Boolean(settings?.webAppUrl && settings?.secret),
        rootFolderName: settings?.rootFolderName || DEFAULT_ROOT_FOLDER,
      });
    }

    // 2. Test connection from Settings panel
    if (action === 'ping') {
      let webAppUrl = typeof body.webAppUrl === 'string' ? body.webAppUrl.trim() : '';
      let secret = typeof body.secret === 'string' ? body.secret.trim() : '';
      let rootFolderName =
        typeof body.rootFolderName === 'string' && body.rootFolderName.trim()
          ? body.rootFolderName.trim()
          : DEFAULT_ROOT_FOLDER;

      if (!webAppUrl || !secret) {
        const stored = await readStateKey(DRIVE_SETTINGS_KEY);
        webAppUrl = webAppUrl || stored?.webAppUrl || '';
        secret = secret || stored?.secret || '';
        rootFolderName = stored?.rootFolderName || rootFolderName;
      }

      if (!webAppUrl || !secret) {
        return res.status(400).json({
          ok: false,
          error: 'Brak adresu skryptu Google Apps Script lub klucza dostępu.',
        });
      }

      const result = await callAppsScript(webAppUrl, {
        secret,
        action: 'ping',
        rootFolderName,
      });

      return res.status(200).json(result);
    }

    // 2A. Admin 1-click idempotent creation of the standard Google Drive folder structure for an existing task
    if (action === 'ensure_task_folder') {
      const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : '';
      if (!taskId) {
        return res.status(400).json({ ok: false, error: 'Brak identyfikatora zlecenia (taskId).' });
      }

      const driveSettings = await readStateKey(DRIVE_SETTINGS_KEY);
      if (!driveSettings?.webAppUrl || !driveSettings?.secret) {
        return res.status(400).json({
          ok: false,
          error: 'Dysk Google nie jest jeszcze skonfigurowany w Ustawieniach.',
        });
      }

      const tasksRaw = await readStateKey('tasks');
      const tasksList = Array.isArray(tasksRaw) ? tasksRaw : [];
      const taskIdx = tasksList.findIndex((t) => t && t.id === taskId);
      if (taskIdx < 0) {
        return res.status(404).json({ ok: false, error: 'Nie znaleziono zlecenia.' });
      }

      const task = tasksList[taskIdx];
      const existingSubs = task.driveSubfolders && typeof task.driveSubfolders === 'object' ? task.driveSubfolders : {};
      const hasCompleteSubs = Boolean(
        existingSubs.dokumentacja &&
          existingSubs.ujeciaWstepne &&
          existingSubs.korekty &&
          existingSubs.ujeciaFinalne
      );

      if (task.driveFolderUrl && hasCompleteSubs) {
        return res.status(200).json({
          ok: true,
          created: false,
          alreadyExisted: true,
          driveFolderUrl: task.driveFolderUrl,
          driveSubfolders: existingSubs,
          task,
        });
      }

      const clientsRaw = await readStateKey('clients');
      const clientsList = Array.isArray(clientsRaw) ? clientsRaw : [];
      const linkedClient = task.clientId ? clientsList.find((c) => c && c.id === task.clientId) : null;
      const effectiveClientEmail =
        (typeof task.clientEmail === 'string' && task.clientEmail.trim()) ||
        (typeof linkedClient?.email === 'string' && linkedClient.email.trim()) ||
        '';
      const effectiveClientName =
        (typeof task.clientName === 'string' && task.clientName.trim()) ||
        (typeof linkedClient?.name === 'string' && linkedClient.name.trim()) ||
        '';

      const rootFolderName = driveSettings.rootFolderName || DEFAULT_ROOT_FOLDER;
      const folderName = sanitizeFolderName(task.title, effectiveClientName, effectiveClientEmail);
      let existingFolderId = extractFolderIdFromUrl(task.driveFolderUrl || '');
      let existedOnDrive = Boolean(existingFolderId);

      if (!existingFolderId && folderName) {
        try {
          const checkRes = await callAppsScript(driveSettings.webAppUrl, {
            secret: driveSettings.secret,
            action: 'list_project_shots',
            rootFolderName,
            folderName,
          });
          if (checkRes?.ok && checkRes.folderId) {
            existingFolderId = String(checkRes.folderId);
            existedOnDrive = true;
          }
        } catch {
          existedOnDrive = false;
        }
      }

      const scriptRes = await callAppsScript(driveSettings.webAppUrl, {
        secret: driveSettings.secret,
        action: 'init_upload',
        rootFolderName,
        folderName,
        existingFolderId: existingFolderId || '',
        fileName: '.taskhub_folder_init',
        mimeType: 'application/octet-stream',
        fileSize: 1,
        origin: 'https://task-hub-pied-delta.vercel.app',
      });

      const resolvedFolderUrl = scriptRes.folderUrl || task.driveFolderUrl || '';
      const resolvedFolderName = scriptRes.folderName || folderName;
      const returnedSubs = scriptRes.subfolders && typeof scriptRes.subfolders === 'object' ? scriptRes.subfolders : {};
      const mergedSubfolders = {
        ...existingSubs,
        ...(returnedSubs.dokumentacja ? { dokumentacja: returnedSubs.dokumentacja } : {}),
        ...(returnedSubs.ujeciaWstepne ? { ujeciaWstepne: returnedSubs.ujeciaWstepne } : {}),
        ...(returnedSubs.korekty ? { korekty: returnedSubs.korekty } : {}),
        ...(returnedSubs.ujeciaFinalne ? { ujeciaFinalne: returnedSubs.ujeciaFinalne } : {}),
      };

      const updatedTask = {
        ...task,
        ...(effectiveClientEmail && !task.clientEmail ? { clientEmail: effectiveClientEmail } : {}),
        ...(resolvedFolderUrl ? { driveFolderUrl: resolvedFolderUrl } : {}),
        driveSubfolders: mergedSubfolders,
      };
      const nextTasks = tasksList.slice();
      nextTasks[taskIdx] = updatedTask;
      await upsertStateKey('tasks', nextTasks);

      await emitTaskHubEvent({
        type: 'drive_folder_ensured',
        taskId: task.id,
        projectTitle: task.title,
        clientName: effectiveClientName || null,
        driveFolderUrl: resolvedFolderUrl || null,
        finalsUrl: mergedSubfolders.ujeciaFinalne || null,
        summary: existedOnDrive
          ? `Podpięto istniejący folder Dysku Google (${resolvedFolderName}) z panelu TaskHub`
          : `Utworzono strukturę folderów Dysku Google (${resolvedFolderName}) z panelu TaskHub`,
        meta: {
          source: 'panel_ui',
          created: !existedOnDrive,
          alreadyExistedOnDrive: existedOnDrive,
          folderName: resolvedFolderName,
          driveFolderId: scriptRes.folderId || extractFolderIdFromUrl(resolvedFolderUrl) || null,
          dokumentacjaFolderId: extractFolderIdFromUrl(mergedSubfolders.dokumentacja || '') || null,
        },
      });

      return res.status(200).json({
        ok: true,
        created: !existedOnDrive,
        alreadyExisted: existedOnDrive,
        folderName: resolvedFolderName,
        driveFolderId: scriptRes.folderId || extractFolderIdFromUrl(resolvedFolderUrl) || null,
        driveFolderUrl: resolvedFolderUrl,
        driveSubfolders: mergedSubfolders,
        task: updatedTask,
      });
    }

    // 2B. On-demand sync of "Ujęcia wstępne" & "Korekty" from Google Drive into a Task's Client Review
    if (action === 'sync_task_review_from_drive') {
      const driveSettings = await readStateKey(DRIVE_SETTINGS_KEY);
      if (!driveSettings?.webAppUrl || !driveSettings?.secret) {
        return res.status(400).json({
          ok: false,
          error: 'Dysk Google nie jest jeszcze skonfigurowany w Ustawieniach.',
        });
      }

      const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : '';
      const tasksRaw = await readStateKey('tasks');
      const tasksList = Array.isArray(tasksRaw) ? tasksRaw : [];
      const matchedTask = taskId ? tasksList.find((t) => t && t.id === taskId) : null;

      let folderId =
        (typeof body.driveFolderId === 'string' && body.driveFolderId.trim()) ||
        extractFolderIdFromUrl(body.driveFolderUrl || matchedTask?.driveFolderUrl || '');
      let folderName =
        (typeof body.driveFolderName === 'string' && body.driveFolderName.trim()) ||
        extractEmailPrefix(matchedTask?.clientEmail || '');

      // Fallback: check client_uploads_index if task doesn't yet store driveFolderUrl directly
      if (!folderId && taskId) {
        const uploadsIdx = await readStateKey(CLIENT_UPLOADS_INDEX_KEY);
        if (Array.isArray(uploadsIdx)) {
          const matchedUp = uploadsIdx.find((u) => u && u.taskId === taskId && u.driveFolderUrl);
          if (matchedUp?.driveFolderUrl) {
            folderId = extractFolderIdFromUrl(matchedUp.driveFolderUrl);
          }
        }
      }

      if (!folderId && !folderName) {
        return res.status(400).json({
          ok: false,
          error: 'To zlecenie nie ma jeszcze powiązanego folderu na Dysku Google.',
        });
      }

      const listRes = await callAppsScript(driveSettings.webAppUrl, {
        secret: driveSettings.secret,
        action: 'list_project_shots',
        rootFolderName: driveSettings.rootFolderName || DEFAULT_ROOT_FOLDER,
        folderId,
        folderName,
      });

      const syncRes = await syncShotsIntoClientReview({
        task: matchedTask || {
          id: taskId || `drive-${folderId}`,
          title: body.projectTitle || listRes.folderName || 'Projekt JC Studio',
        },
        existingToken: typeof body.reviewToken === 'string' ? body.reviewToken.trim() : '',
        previewFiles: Array.isArray(listRes.previewFiles) ? listRes.previewFiles : [],
        revisionFiles: Array.isArray(listRes.revisionFiles) ? listRes.revisionFiles : [],
      });

      return res.status(200).json({
        ok: true,
        ...syncRes,
        finalFolderUrl: listRes.finalFolderUrl || matchedTask?.driveSubfolders?.ujeciaFinalne || '',
      });
    }

    // 2B-2. Automatic background sync for all active tasks linked to Google Drive (called on tab focus / panel open — zero waiting!)
    if (action === 'sync_all_from_drive') {
      const driveSettings = await readStateKey(DRIVE_SETTINGS_KEY);
      if (!driveSettings?.webAppUrl || !driveSettings?.secret) {
        return res.status(200).json({ ok: true, configured: false, totalAdded: 0 });
      }

      const tasksRaw = await readStateKey('tasks');
      const tasksList = Array.isArray(tasksRaw) ? tasksRaw : [];
      const activeDriveTasks = tasksList
        .filter((t) => t && t.category !== 'personal' && t.status !== 'done' && t.driveFolderUrl)
        .slice(0, 12);

      let syncedProjects = 0;
      let totalAdded = 0;
      let latestIndex = null;

      for (const task of activeDriveTasks) {
        const folderId = extractFolderIdFromUrl(task.driveFolderUrl);
        if (!folderId) continue;
        try {
          const listRes = await callAppsScript(driveSettings.webAppUrl, {
            secret: driveSettings.secret,
            action: 'list_project_shots',
            rootFolderName: driveSettings.rootFolderName || DEFAULT_ROOT_FOLDER,
            folderId,
          });
          const pFiles = Array.isArray(listRes.previewFiles) ? listRes.previewFiles : [];
          const rFiles = Array.isArray(listRes.revisionFiles) ? listRes.revisionFiles : [];
          if (pFiles.length === 0 && rFiles.length === 0) continue;

          const syncRes = await syncShotsIntoClientReview({
            task,
            previewFiles: pFiles,
            revisionFiles: rFiles,
          });
          latestIndex = syncRes.index;
          if (syncRes.addedCount > 0 || syncRes.createdNewReview) {
            syncedProjects++;
            totalAdded += syncRes.addedCount;
          }
        } catch (err) {
          console.warn('sync_all_from_drive task error:', task.id, err?.message);
        }
      }

      if (!latestIndex) {
        const idxRaw = await readStateKey(CLIENT_REVIEWS_INDEX_KEY);
        latestIndex = Array.isArray(idxRaw) ? idxRaw : [];
      }

      return res.status(200).json({
        ok: true,
        configured: true,
        syncedProjects,
        totalAdded,
        index: latestIndex,
      });
    }

    // 2C. Automatic 5-minute trigger callback from Google Apps Script (autoSyncPreviewFolders)
    if (action === 'sync_from_drive_trigger') {
      const driveSettings = await readStateKey(DRIVE_SETTINGS_KEY);
      if (!driveSettings?.secret || !body.secret || !constantTimeEqualStr(body.secret, driveSettings.secret)) {
        return res.status(403).json({ ok: false, error: 'Brak autoryzacji (nieprawidłowy secret).' });
      }

      const projects = Array.isArray(body.projects) ? body.projects : [];
      if (projects.length === 0) {
        return res.status(200).json({ ok: true, syncedProjects: 0, totalAdded: 0 });
      }

      const tasksRaw = await readStateKey('tasks');
      const tasksList = Array.isArray(tasksRaw) ? tasksRaw : [];
      const uploadsIdxRaw = await readStateKey(CLIENT_UPLOADS_INDEX_KEY);
      const uploadsIdx = Array.isArray(uploadsIdxRaw) ? uploadsIdxRaw : [];

      let syncedProjects = 0;
      let totalAdded = 0;

      for (const proj of projects) {
        if (!proj || !proj.folderId) continue;
        const pFiles = Array.isArray(proj.previewFiles) ? proj.previewFiles : [];
        const rFiles = Array.isArray(proj.revisionFiles) ? proj.revisionFiles : [];
        if (pFiles.length === 0 && rFiles.length === 0) continue;

        // Match Drive folder to TaskHub task (by folderId in driveFolderUrl, upload record, or email prefix)
        let matchedTask = tasksList.find(
          (t) => t && t.driveFolderUrl && extractFolderIdFromUrl(t.driveFolderUrl) === proj.folderId
        );

        if (!matchedTask) {
          const matchedUpload = uploadsIdx.find(
            (u) => u && u.driveFolderUrl && extractFolderIdFromUrl(u.driveFolderUrl) === proj.folderId
          );
          if (matchedUpload?.taskId) {
            matchedTask = tasksList.find((t) => t && t.id === matchedUpload.taskId);
          }
        }

        if (!matchedTask && proj.folderName) {
          const normName = String(proj.folderName).toLowerCase().trim();
          matchedTask = tasksList.find(
            (t) =>
              t &&
              ((t.clientEmail && extractEmailPrefix(t.clientEmail).toLowerCase() === normName) ||
                (t.title && t.title.toLowerCase().trim() === normName))
          );
        }

        if (!matchedTask) continue;

        const resSync = await syncShotsIntoClientReview({
          task: matchedTask,
          previewFiles: pFiles,
          revisionFiles: rFiles,
        });

        if (resSync.addedCount > 0 || resSync.createdNewReview) {
          syncedProjects++;
          totalAdded += resSync.addedCount;
        }
      }

      return res.status(200).json({
        ok: true,
        syncedProjects,
        totalAdded,
      });
    }

    // All client-facing actions support either:
    // - Universal permanent link: token === 'universal' + fresh submissionId (jcu-...)
    // - Specific per-project token already stored in Supabase (client_upload:<token>)
    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    const isUniversal = rawToken === 'universal';
    const submissionId =
      typeof body.submissionId === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(body.submissionId.trim())
        ? body.submissionId.trim()
        : '';

    const effectiveToken = isUniversal ? submissionId : rawToken;
    if (!effectiveToken || !/^[a-zA-Z0-9_-]{6,64}$/.test(effectiveToken)) {
      return res.status(400).json({ ok: false, error: 'Nieprawidłowy identyfikator sesji przesyłania.' });
    }

    let uploadRecord = await readStateKey(`${CLIENT_UPLOAD_KEY_PREFIX}${effectiveToken}`);
    if (!uploadRecord || !uploadRecord.token) {
      if (isUniversal) {
        const nowIso = new Date().toISOString();
        const emailPrefix = extractEmailPrefix(body.clientEmail || '');
        const cleanProj =
          typeof body.projectTitle === 'string' && body.projectTitle.trim()
            ? body.projectTitle.trim()
            : '';
        const cleanClient =
          typeof body.clientName === 'string' && body.clientName.trim()
            ? body.clientName.trim()
            : '';
        const derivedTitle =
          cleanClient && cleanProj && !cleanProj.toLowerCase().includes(cleanClient.toLowerCase())
            ? `${cleanClient} – ${cleanProj}`
            : cleanProj || cleanClient || emailPrefix || 'Nowy projekt z materiałów';

        uploadRecord = {
          token: effectiveToken,
          projectTitle: derivedTitle,
          clientName: cleanClient || undefined,
          clientEmail: typeof body.clientEmail === 'string' ? body.clientEmail.trim() || undefined : undefined,
          status: 'waiting_client',
          files: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      } else {
        return res.status(404).json({ ok: false, error: 'Nie znaleziono strony odbioru materiałów.' });
      }
    }

    const driveSettings = await readStateKey(DRIVE_SETTINGS_KEY);
    const hasDrive = Boolean(driveSettings?.webAppUrl && driveSettings?.secret);
    const rootFolderName = driveSettings?.rootFolderName || DEFAULT_ROOT_FOLDER;
    const effectiveClientEmail =
      (typeof body.clientEmail === 'string' && body.clientEmail.trim()) ||
      uploadRecord.clientEmail ||
      '';
    const folderName =
      uploadRecord.driveFolderName ||
      sanitizeFolderName(
        uploadRecord.projectTitle,
        body.clientName || uploadRecord.clientName,
        effectiveClientEmail
      );

    // 3. Initiate direct-to-Google-Drive Resumable Upload session (supports huge DWG/PDF/SKP/ZIP files!)
    if (action === 'init_upload') {
      if (!hasDrive) {
        return res.status(400).json({
          ok: false,
          error: 'Studio nie podłączyło jeszcze Dysku Google w ustawieniach.',
        });
      }

      const fileName = String(body.fileName || 'plik').slice(0, 200);
      const mimeType = String(body.mimeType || 'application/octet-stream');
      const fileSize = Number(body.fileSize) || 0;
      const origin =
        req.headers.origin ||
        'https://task-hub-pied-delta.vercel.app';

      const result = await callAppsScript(driveSettings.webAppUrl, {
        secret: driveSettings.secret,
        action: 'init_upload',
        rootFolderName,
        folderName,
        existingFolderId: uploadRecord.driveFolderId || '',
        fileName,
        mimeType,
        fileSize,
        origin,
      });

      // Persist folder ID/URL & subfolders immediately so subsequent files land in the exact same Drive folder
      if (result.folderId && (result.folderId !== uploadRecord.driveFolderId || result.subfolders || isUniversal)) {
        const updatedRecord = {
          ...uploadRecord,
          clientName:
            (typeof body.clientName === 'string' && body.clientName.trim()) || uploadRecord.clientName,
          clientEmail: effectiveClientEmail || uploadRecord.clientEmail,
          driveFolderId: result.folderId,
          driveFolderUrl: result.folderUrl || uploadRecord.driveFolderUrl,
          driveFolderName: result.folderName || folderName,
          driveSubfolders: result.subfolders || uploadRecord.driveSubfolders,
          updatedAt: new Date().toISOString(),
        };
        await upsertStateKey(`${CLIENT_UPLOAD_KEY_PREFIX}${effectiveToken}`, updatedRecord);
      }

      return res.status(200).json({
        ok: true,
        uploadUrl: result.uploadUrl,
        folderId: result.folderId,
        folderUrl: result.folderUrl,
        folderName: result.folderName || folderName,
        subfolders: result.subfolders,
      });
    }

    // 4. Fallback small-file upload via Apps Script (for files <= 3 MB if browser blocks direct PUT)
    if (action === 'upload_small') {
      if (!hasDrive) {
        return res.status(400).json({
          ok: false,
          error: 'Studio nie podłączyło jeszcze Dysku Google w ustawieniach.',
        });
      }

      const fileName = String(body.fileName || 'plik').slice(0, 200);
      const mimeType = String(body.mimeType || 'application/octet-stream');
      const contentBase64 = String(body.contentBase64 || '');

      if (!contentBase64) {
        return res.status(400).json({ ok: false, error: 'Brak zawartości pliku.' });
      }

      const result = await callAppsScript(driveSettings.webAppUrl, {
        secret: driveSettings.secret,
        action: 'upload_small',
        rootFolderName,
        folderName,
        existingFolderId: uploadRecord.driveFolderId || '',
        fileName,
        mimeType,
        contentBase64,
      });

      if (result.folderId && (result.folderId !== uploadRecord.driveFolderId || result.subfolders || isUniversal)) {
        const updatedRecord = {
          ...uploadRecord,
          clientName:
            (typeof body.clientName === 'string' && body.clientName.trim()) || uploadRecord.clientName,
          clientEmail: effectiveClientEmail || uploadRecord.clientEmail,
          driveFolderId: result.folderId,
          driveFolderUrl: result.folderUrl || uploadRecord.driveFolderUrl,
          driveFolderName: result.folderName || folderName,
          driveSubfolders: result.subfolders || uploadRecord.driveSubfolders,
          updatedAt: new Date().toISOString(),
        };
        await upsertStateKey(`${CLIENT_UPLOAD_KEY_PREFIX}${effectiveToken}`, updatedRecord);
      }

      return res.status(200).json({
        ok: true,
        fileId: result.fileId,
        fileUrl: result.fileUrl,
        folderId: result.folderId,
        folderUrl: result.folderUrl,
        folderName: result.folderName || folderName,
        subfolders: result.subfolders,
      });
    }

    // 5. Finalize submission: save WYTYCZNE-KLIENTA.txt on Drive, update Supabase record + index,
    //    auto-create (or update) TaskHub task with needsDetails=true ("Do uzupełnienia"), and notify Jakub by email
    if (action === 'finalize') {
      const nowIso = new Date().toISOString();
      const uploadedFiles = Array.isArray(body.uploadedFiles) ? body.uploadedFiles : [];
      const clientName =
        typeof body.clientName === 'string' && body.clientName.trim()
          ? body.clientName.trim()
          : uploadRecord.clientName;
      const clientEmail = effectiveClientEmail || undefined;
      const customProjTitle =
        typeof body.projectTitle === 'string' && body.projectTitle.trim()
          ? body.projectTitle.trim()
          : '';
      const resolvedProjectTitle =
        customProjTitle && clientName && !customProjTitle.toLowerCase().includes(clientName.toLowerCase())
          ? `${clientName} – ${customProjTitle}`
          : customProjTitle || uploadRecord.projectTitle || clientName || extractEmailPrefix(clientEmail) || 'Nowy projekt';

      const clientNotes =
        typeof body.clientNotes === 'string' ? body.clientNotes.trim() : uploadRecord.clientNotes || '';
      const externalLink =
        typeof body.externalLink === 'string' ? body.externalLink.trim() : uploadRecord.externalLink || '';

      let driveFolderId = body.driveFolderId || uploadRecord.driveFolderId;
      let driveFolderUrl = body.driveFolderUrl || uploadRecord.driveFolderUrl;
      let driveFolderName = body.driveFolderName || uploadRecord.driveFolderName || folderName;
      let driveSubfolders = body.subfolders || uploadRecord.driveSubfolders;

      // Merge files without duplicates
      const existingFiles = Array.isArray(uploadRecord.files) ? uploadRecord.files : [];
      const mergedFiles = [...existingFiles];
      for (const f of uploadedFiles) {
        if (!f || !f.name) continue;
        const already = mergedFiles.some(
          (ef) => (f.driveFileId && ef.driveFileId === f.driveFileId) || ef.id === f.id
        );
        if (!already) {
          mergedFiles.push({
            id: f.id || `file-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            name: String(f.name),
            size: Number(f.size) || 0,
            mimeType: f.mimeType || 'application/octet-stream',
            driveFileId: f.driveFileId || undefined,
            driveFileUrl: f.driveFileUrl || undefined,
            uploadedAt: f.uploadedAt || nowIso,
          });
        }
      }

      // Save WYTYCZNE-KLIENTA.txt inside Google Drive Dokumentacja subfolder
      if (hasDrive && (clientNotes || externalLink || mergedFiles.length > 0)) {
        try {
          const notesRes = await callAppsScript(driveSettings.webAppUrl, {
            secret: driveSettings.secret,
            action: 'save_notes',
            rootFolderName,
            folderName: driveFolderName,
            existingFolderId: driveFolderId || '',
            projectTitle: resolvedProjectTitle,
            clientName: clientName || '',
            clientEmail: clientEmail || '',
            clientNotes,
            externalLink,
            files: mergedFiles.map((f) => ({ name: f.name, size: formatBytes(f.size) })),
          });
          if (notesRes?.folderId) driveFolderId = notesRes.folderId;
          if (notesRes?.folderUrl) driveFolderUrl = notesRes.folderUrl;
          if (notesRes?.folderName) driveFolderName = notesRes.folderName;
          if (notesRes?.subfolders) driveSubfolders = notesRes.subfolders;
        } catch (err) {
          console.warn('Apps Script save_notes warning:', err?.message);
        }
      }

      // Auto-create or update Task in TaskHub (`tasks` key in taskhub_state)
      let linkedTaskId = uploadRecord.taskId;
      let createdNewTask = false;
      try {
        const existingTasksRaw = await readStateKey('tasks');
        const tasksList = Array.isArray(existingTasksRaw) ? existingTasksRaw : [];
        const noteLines = [];
        if (clientEmail) noteLines.push(`E-mail klienta: ${clientEmail}`);
        if (mergedFiles.length > 0) {
          noteLines.push(
            `Materiały (${mergedFiles.length} ${mergedFiles.length === 1 ? 'plik' : 'plików'}): ${mergedFiles
              .slice(0, 6)
              .map((f) => f.name)
              .join(', ')}${mergedFiles.length > 6 ? '…' : ''}`
          );
        }
        if (clientNotes) noteLines.push(`Wytyczne: ${clientNotes}`);
        if (externalLink) noteLines.push(`Link zewnętrzny: ${externalLink}`);
        if (driveFolderUrl) noteLines.push(`Dysk Google: ${driveFolderUrl}`);
        const builtNotes = noteLines.join('\n');

        let existingTaskIdx = linkedTaskId
          ? tasksList.findIndex((t) => t && t.id === linkedTaskId)
          : -1;

        // Priority 2 #5: Auto-link Drive folder to an existing task with the same clientEmail (even via universal /upload)
        if (existingTaskIdx < 0 && clientEmail) {
          const normEmail = clientEmail.trim().toLowerCase();
          existingTaskIdx = tasksList.findIndex(
            (t) =>
              t &&
              t.category !== 'personal' &&
              t.status !== 'done' &&
              typeof t.clientEmail === 'string' &&
              t.clientEmail.trim().toLowerCase() === normEmail
          );
          if (existingTaskIdx < 0) {
            existingTaskIdx = tasksList.findIndex(
              (t) =>
                t &&
                t.category !== 'personal' &&
                typeof t.clientEmail === 'string' &&
                t.clientEmail.trim().toLowerCase() === normEmail
            );
          }
        }

        // Secondary fallback: match an active task without driveFolderUrl by exact clientName/title or email prefix
        if (existingTaskIdx < 0 && (clientName || clientEmail)) {
          const normClient = (clientName || '').trim().toLowerCase();
          const emailPrefixNorm = extractEmailPrefix(clientEmail || '').toLowerCase();
          existingTaskIdx = tasksList.findIndex((t) => {
            if (!t || t.category === 'personal' || t.status === 'done' || t.driveFolderUrl) return false;
            const tTitle = String(t.title || '').trim().toLowerCase();
            const tClient = String(t.clientName || '').trim().toLowerCase();
            if (normClient && (tTitle === normClient || tClient === normClient)) return true;
            if (emailPrefixNorm && emailPrefixNorm.length >= 4 && tTitle.replace(/\s+/g, '') === emailPrefixNorm.replace(/[._-]+/g, '')) {
              return true;
            }
            return false;
          });
        }

        if (existingTaskIdx >= 0) {
          const prevTask = tasksList[existingTaskIdx];
          linkedTaskId = prevTask.id;
          const combinedNotes = prevTask.notes
            ? prevTask.notes.includes(driveFolderUrl || '###')
              ? prevTask.notes
              : `${prevTask.notes}\n\n${builtNotes}`
            : builtNotes;
          tasksList[existingTaskIdx] = {
            ...prevTask,
            clientName: prevTask.clientName || clientName || undefined,
            clientEmail: clientEmail || prevTask.clientEmail,
            driveFolderUrl: driveFolderUrl || prevTask.driveFolderUrl,
            driveSubfolders: driveSubfolders || prevTask.driveSubfolders,
            notes: combinedNotes || prevTask.notes,
          };
          await upsertStateKey('tasks', tasksList);
        } else {
          const newTaskId = `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
          linkedTaskId = newTaskId;
          createdNewTask = true;
          const newTask = {
            id: newTaskId,
            title: resolvedProjectTitle,
            clientName: clientName || undefined,
            category: 'work',
            priority: 'high',
            status: 'in_progress',
            needsDetails: true,
            clientEmail: clientEmail || undefined,
            driveFolderUrl: driveFolderUrl || undefined,
            driveSubfolders: driveSubfolders || undefined,
            notes: builtNotes || undefined,
            subtasks: [],
            createdAt: nowIso,
          };
          await upsertStateKey('tasks', [newTask, ...tasksList]);
        }
      } catch (taskErr) {
        console.warn('Auto-create task warning:', taskErr?.message);
      }

      const updatedRecord = {
        ...uploadRecord,
        token: effectiveToken,
        taskId: linkedTaskId,
        projectTitle: resolvedProjectTitle,
        clientName,
        clientEmail,
        clientNotes,
        externalLink,
        status: 'received',
        driveFolderId,
        driveFolderUrl,
        driveFolderName,
        driveSubfolders,
        files: mergedFiles,
        updatedAt: nowIso,
        lastUploadAt: nowIso,
      };

      await upsertStateKey(`${CLIENT_UPLOAD_KEY_PREFIX}${effectiveToken}`, updatedRecord);

      // Update client_uploads_index atomically
      const existingIndex = await readStateKey(CLIENT_UPLOADS_INDEX_KEY);
      const list = Array.isArray(existingIndex) ? existingIndex : [];
      const totalBytes = mergedFiles.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
      const summary = {
        token: updatedRecord.token,
        taskId: updatedRecord.taskId,
        projectTitle: updatedRecord.projectTitle,
        clientName: updatedRecord.clientName,
        status: updatedRecord.status,
        filesCount: mergedFiles.length,
        totalBytes,
        driveFolderUrl: updatedRecord.driveFolderUrl,
        updatedAt: nowIso,
        lastUploadAt: nowIso,
      };
      const nextIndex = [summary, ...list.filter((item) => item.token !== effectiveToken)].sort((a, b) =>
        (b.updatedAt || '').localeCompare(a.updatedAt || '')
      );
      await upsertStateKey(CLIENT_UPLOADS_INDEX_KEY, nextIndex);

      const publicUrl = `https://task-hub-pied-delta.vercel.app/upload/${effectiveToken}`;
      const emailRes = await sendUploadNotificationEmail({
        projectTitle: updatedRecord.projectTitle,
        clientName: updatedRecord.clientName,
        clientEmail: updatedRecord.clientEmail,
        files: uploadedFiles.length > 0 ? uploadedFiles : mergedFiles,
        clientNotes,
        externalLink,
        driveFolderUrl,
        driveFolderName,
        driveSubfolders,
        publicUrl,
      });

      await emitTaskHubEvent({
        type: 'materials_uploaded',
        taskId: linkedTaskId,
        projectTitle: updatedRecord.projectTitle,
        clientName: updatedRecord.clientName || null,
        driveFolderUrl: driveFolderUrl || null,
        finalsUrl: driveSubfolders?.ujeciaFinalne || null,
        summary: `Klient przesłał materiały (${mergedFiles.length} ${mergedFiles.length === 1 ? 'plik' : 'plików'})${createdNewTask ? ' — utworzono zadanie' : ' — podpięto do istniejącego zadania'}`,
        meta: {
          uploadToken: effectiveToken,
          filesCount: mergedFiles.length,
          createdNewTask,
        },
      });

      return res.status(200).json({
        ok: true,
        record: updatedRecord,
        driveFolderUrl,
        subfolders: driveSubfolders,
        taskId: linkedTaskId,
        createdNewTask,
        emailSent: emailRes.sent,
      });
    }

    return res.status(400).json({ ok: false, error: `Nieznana akcja: ${action}` });
  } catch (error) {
    console.error('api/drive-bridge error:', sanitizeErrorMessage(error?.message));
    return res.status(500).json({
      ok: false,
      error: sanitizeErrorMessage(error?.message || 'Błąd serwera podczas komunikacji z Dyskiem Google.'),
    });
  }
}
