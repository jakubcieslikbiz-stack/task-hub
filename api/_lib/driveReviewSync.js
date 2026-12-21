// Shared internal helper (not exposed as a public Vercel route under api/_lib/)
// Reusable Drive-to-Client-Review sync and URL resolution used by api/drive-bridge.js and api/mcp.js.

import crypto from 'node:crypto';
import { emitTaskHubEvent } from './events.js';

const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

export const PUBLIC_BASE_URL = 'https://task-hub-pied-delta.vercel.app';
export const UNIVERSAL_UPLOAD_URL = `${PUBLIC_BASE_URL}/upload`;
export const CLIENT_REVIEWS_INDEX_KEY = 'client_reviews_index';
export const CLIENT_REVIEW_KEY_PREFIX = 'client_review:';
export const CLIENT_UPLOADS_INDEX_KEY = 'client_uploads_index';
export const DRIVE_SETTINGS_KEY = 'drive_settings';
export const DEFAULT_ROOT_FOLDER = 'JC Studio – Materiały od klientów';

export function getClientReviewPublicUrl(token) {
  if (!token) return null;
  return `${PUBLIC_BASE_URL}/review/${token}`;
}

export function getClientUploadPublicUrl(token) {
  if (!token) return UNIVERSAL_UPLOAD_URL;
  return `${PUBLIC_BASE_URL}/upload/${token}`;
}

export function extractFolderIdFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const m = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  return m && m[1] ? m[1] : '';
}

export function extractEmailPrefix(email) {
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

export function generateReviewTokenServer() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  let out = 'jc-';
  for (let i = 0; i < 12; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function cleanShotTitle(fileName) {
  return String(fileName || 'Ujęcie')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeReviewStatusServer(review) {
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

export function buildReviewSummaryServer(review) {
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

function getSupabaseConfig() {
  const url =
    process.env.VITE_SUPABASE_URL ||
    process.env.VITE_SUPABASE_PROJECT_URL ||
    process.env.SUPABASE_URL ||
    FALLBACK_SUPABASE_URL;
  const key =
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    FALLBACK_SUPABASE_ANON_KEY;
  return { url, key };
}

export async function readStateKeyRest(key) {
  const { url, key: apiKey } = getSupabaseConfig();
  const res = await fetch(
    `${url}/rest/v1/taskhub_state?key=eq.${encodeURIComponent(key)}&select=data`,
    {
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
    }
  );
  if (!res.ok) return null;
  const rows = await res.json();
  if (Array.isArray(rows) && rows.length > 0) {
    return rows[0]?.data ?? null;
  }
  return null;
}

export async function upsertStateKeyRest(key, data) {
  const { url, key: apiKey } = getSupabaseConfig();
  const res = await fetch(`${url}/rest/v1/taskhub_state?on_conflict=key`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      key,
      data,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Supabase upsert error (${res.status}): ${txt}`);
  }
}

export async function callAppsScriptJson(webAppUrl, payload) {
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
        'Google Apps Script wymaga uprawnień dostępu „Anyone”. Wdróż nową wersję z dostępem dla każdego.'
      );
    }
    throw new Error(`Nieoczekiwana odpowiedź z Google Apps Script (HTTP ${response.status}).`);
  }

  if (!parsed?.ok) {
    throw new Error(parsed?.error || 'Błąd komunikacji z Google Apps Script.');
  }

  return parsed;
}

/**
 * Idempotently creates or updates a Client Review for a task from Google Drive files.
 * - roundType: 'auto' (both Ujęcia wstępne -> Round 1 and Korekty -> Round 2+),
 *              'initial' (only Ujęcia wstępne -> Round 1),
 *              'revision' (only Korekty -> Round 2+)
 * - dryRun: true computes exact result without modifying Supabase or emitting events.
 */
export async function syncShotsIntoClientReview({
  task,
  existingToken,
  previewFiles = [],
  revisionFiles = [],
  roundType = 'auto',
  dryRun = false,
}) {
  const nowIso = new Date().toISOString();
  const reviewsIndexRaw = await readStateKeyRest(CLIENT_REVIEWS_INDEX_KEY);
  const reviewsIndex = Array.isArray(reviewsIndexRaw) ? reviewsIndexRaw : [];

  let token = existingToken || '';
  if (!token && task?.id) {
    const matchedIdx = reviewsIndex.find((r) => r && r.taskId === task.id);
    if (matchedIdx?.token) token = matchedIdx.token;
  }

  let review = token ? await readStateKeyRest(`${CLIENT_REVIEW_KEY_PREFIX}${token}`) : null;
  const createdNewReview = !review;

  if (!review) {
    token = token || generateReviewTokenServer();
    review = {
      token,
      taskId: task?.id || `drive-${Date.now()}`,
      projectTitle: task?.title || 'Projekt JC Studio',
      clientName: task?.clientName || undefined,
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

  const shouldImportPreview = roundType === 'auto' || roundType === 'initial';
  const shouldImportRevision = roundType === 'auto' || roundType === 'revision';

  let previewAdded = 0;
  let revisionAdded = 0;

  if (shouldImportPreview) {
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
  }

  // Determine revision round idempotently:
  // If current round >= 2 and already had client feedback/approval, start next round; otherwise use max(2, currentRound).
  const currentRoundNum = Number(review.currentRound) || 1;
  const currentRoundShots = existingShots.filter((s) => s.round === currentRoundNum);
  const currentRoundHasFeedback =
    currentRoundNum >= 2 &&
    currentRoundShots.some(
      (s) =>
        s.status === 'changes_requested' ||
        s.status === 'approved' ||
        (Array.isArray(s.comments) && s.comments.some((c) => c.author === 'client'))
    );
  const revisionTargetRound = currentRoundHasFeedback ? currentRoundNum + 1 : Math.max(2, currentRoundNum);

  if (shouldImportRevision) {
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
  }

  const addedCount = previewAdded + revisionAdded;
  const nextCurrentRound =
    revisionAdded > 0 ? Math.max(currentRoundNum, revisionTargetRound) : currentRoundNum;

  const updatedReview = {
    ...review,
    currentRound: nextCurrentRound,
    shots: existingShots,
    updatedAt: addedCount > 0 || createdNewReview ? nowIso : review.updatedAt,
  };
  updatedReview.status = computeReviewStatusServer(updatedReview);
  const summary = buildReviewSummaryServer(updatedReview);

  if (dryRun) {
    return {
      review: updatedReview,
      summary,
      index: reviewsIndex,
      addedCount,
      previewAdded,
      revisionAdded,
      createdNewReview,
      dryRun: true,
      clientReviewUrl: getClientReviewPublicUrl(updatedReview.token),
    };
  }

  if (addedCount > 0 || createdNewReview) {
    await upsertStateKeyRest(`${CLIENT_REVIEW_KEY_PREFIX}${updatedReview.token}`, updatedReview);

    const nextIndex = [
      summary,
      ...reviewsIndex.filter((item) => item.token !== updatedReview.token && item.taskId !== updatedReview.taskId),
    ].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

    await upsertStateKeyRest(CLIENT_REVIEWS_INDEX_KEY, nextIndex);

    await emitTaskHubEvent({
      type: 'renders_imported',
      taskId: updatedReview.taskId,
      projectTitle: updatedReview.projectTitle,
      clientName: updatedReview.clientName || task?.clientName || null,
      reviewToken: updatedReview.token,
      round: updatedReview.currentRound,
      clientReviewUrl: getClientReviewPublicUrl(updatedReview.token),
      driveFolderUrl: task?.driveFolderUrl || null,
      finalsUrl: task?.driveSubfolders?.ujeciaFinalne || null,
      summary: createdNewReview
        ? `Utworzono Panel Korekt (Runda ${updatedReview.currentRound}, zaimportowano ${addedCount} ujęć)`
        : `Zaimportowano ${addedCount} nowych ujęć do Panelu Korekt (Runda ${updatedReview.currentRound})`,
      meta: {
        createdNewReview,
        addedCount,
        previewAdded,
        revisionAdded,
        shotsCount: summary.shotsCount,
      },
    });

    return {
      review: updatedReview,
      summary,
      index: nextIndex,
      addedCount,
      previewAdded,
      revisionAdded,
      createdNewReview,
      dryRun: false,
      clientReviewUrl: getClientReviewPublicUrl(updatedReview.token),
    };
  }

  return {
    review: updatedReview,
    summary,
    index: reviewsIndex,
    addedCount: 0,
    previewAdded: 0,
    revisionAdded: 0,
    createdNewReview: false,
    dryRun: false,
    clientReviewUrl: getClientReviewPublicUrl(updatedReview.token),
  };
}
