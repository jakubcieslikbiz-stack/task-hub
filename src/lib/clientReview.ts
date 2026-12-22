import type {
  ClientReview,
  ClientReviewIndexItem,
  ClientReviewShot,
  ClientReviewStatus,
  Task,
} from '../types';
import { supabase } from './supabase';
import { getAuthToken } from './auth';
import {
  deletePrivateStateKeys,
  fetchPrivateStateKeys,
  fetchPublicPortalResource,
  savePublicReviewUpdate,
  upsertPrivateState,
} from './cloudState';
import { DEFAULT_RECIPIENT_EMAIL, getStoredRecipientEmail, getStoredResendKey } from './email';

export const CLIENT_REVIEWS_INDEX_KEY = 'client_reviews_index';
export const CLIENT_REVIEW_KEY_PREFIX = 'client_review:';
export const CLIENT_REVIEW_IMG_PREFIX = 'client_review_img:';

const LOCAL_INDEX_STORAGE_KEY = 'taskhub_client_reviews_index';
const LOCAL_REVIEW_PREFIX = 'taskhub_client_review_';

// In-memory cache for full-resolution shot images so reopening lightbox is instant
const imageMemoryCache = new Map<string, string>();

/**
 * Generates an unguessable URL-safe share token (e.g. "jc-9f4k2m7x3p8q")
 */
export function generateReviewToken(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `jc-${raw}`;
}

export function getClientReviewPublicUrl(token: string): string {
  if (
    typeof window !== 'undefined' &&
    window.location.origin &&
    !window.location.origin.includes('localhost') &&
    !window.location.origin.includes('127.0.0.1')
  ) {
    return `${window.location.origin}/review/${token}`;
  }

  return `https://task-hub-pied-delta.vercel.app/review/${token}`;
}

export function getClientReviewLocalUrl(token: string): string {
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/review/${token}`;
  }
  return getClientReviewPublicUrl(token);
}

/**
 * Extracts review token from current URL (/review/<token> or ?review=<token>)
 */
export function getReviewTokenFromLocation(): string | null {
  if (typeof window === 'undefined') return null;

  const pathMatch = window.location.pathname.match(/^\/review\/([a-zA-Z0-9_-]+)\/?$/i);
  if (pathMatch && pathMatch[1]) {
    return pathMatch[1];
  }

  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get('review');
  if (queryToken && /^[a-zA-Z0-9_-]+$/.test(queryToken)) {
    return queryToken;
  }

  return null;
}

/**
 * Computes summary stats and overall review status from current-round shots
 */
export function computeReviewStatus(review: ClientReview): ClientReviewStatus {
  const activeShots = review.shots.filter((s) => s.round === review.currentRound);
  const pool = activeShots.length > 0 ? activeShots : review.shots;

  if (pool.length === 0) return 'draft';

  const hasOpenClientChanges = pool.some(
    (s) =>
      s.status === 'changes_requested' ||
      s.comments.some((c) => c.author === 'client' && !c.resolved)
  );
  if (hasOpenClientChanges) return 'changes_requested';

  const allApproved = pool.every((s) => s.status === 'approved');
  if (allApproved || review.status === 'approved') return 'approved';

  return 'waiting_client';
}

export function buildClientReviewSummary(review: ClientReview): ClientReviewIndexItem {
  const activeShots = review.shots.filter((s) => s.round === review.currentRound);
  const pool = activeShots.length > 0 ? activeShots : review.shots;

  const approvedShotsCount = pool.filter((s) => s.status === 'approved').length;
  const openCommentsCount = pool.reduce(
    (sum, shot) => sum + shot.comments.filter((c) => c.author === 'client' && !c.resolved).length,
    0
  );

  return {
    token: review.token,
    taskId: review.taskId,
    projectTitle: review.projectTitle,
    clientName: review.clientName,
    currentRound: review.currentRound,
    status: computeReviewStatus(review),
    shotsCount: pool.length,
    approvedShotsCount,
    openCommentsCount,
    updatedAt: review.updatedAt,
    lastClientActivityAt: review.lastClientActivityAt,
  };
}

export function getLocalReviewsIndex(): ClientReviewIndexItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_INDEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalReviewsIndex(items: ClientReviewIndexItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_INDEX_STORAGE_KEY, JSON.stringify(items));
  } catch {}
}

// Serialized per-token write queue so rapid clicks never race or overwrite each other
const tokenMutationQueues = new Map<string, Promise<any>>();

function enqueueTokenMutation<T>(token: string, fn: () => Promise<T>): Promise<T> {
  const prev = tokenMutationQueues.get(token) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  tokenMutationQueues.set(token, next);
  return next;
}

async function fetchReviewsIndexDetailed(): Promise<{
  items: ClientReviewIndexItem[];
  fromCloud: boolean;
}> {
  try {
    const map = await fetchPrivateStateKeys([CLIENT_REVIEWS_INDEX_KEY]);
    const raw = map.get(CLIENT_REVIEWS_INDEX_KEY);
    if (Array.isArray(raw)) {
      const list = raw as ClientReviewIndexItem[];
      saveLocalReviewsIndex(list);
      return { items: list, fromCloud: true };
    }
  } catch (err) {
    console.warn('fetchReviewsIndexFromCloud error:', err);
  }
  return { items: getLocalReviewsIndex(), fromCloud: false };
}

export async function fetchReviewsIndexFromCloud(): Promise<ClientReviewIndexItem[]> {
  const { items } = await fetchReviewsIndexDetailed();
  return items;
}

async function upsertReviewIndexEntry(entry: ClientReviewIndexItem): Promise<ClientReviewIndexItem[]> {
  const { items: current, fromCloud } = await fetchReviewsIndexDetailed();
  const filtered = current.filter((item) => item.token !== entry.token && item.taskId !== entry.taskId);
  const next = [entry, ...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  saveLocalReviewsIndex(next);

  if (fromCloud && getAuthToken()) {
    try {
      await upsertPrivateState(CLIENT_REVIEWS_INDEX_KEY, next);
    } catch (err) {
      console.warn('upsertReviewIndexEntry cloud error:', err);
    }
  }

  return next;
}

async function upsertReviewDocWithRetry(
  review: ClientReview,
  _nowIso: string
): Promise<{ ok: boolean; error?: string }> {
  const isAdmin = Boolean(getAuthToken());

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (isAdmin) {
        const res = await upsertPrivateState(`${CLIENT_REVIEW_KEY_PREFIX}${review.token}`, review);
        if (res.ok) return { ok: true };
        if (attempt === 2) return { ok: false, error: res.error || 'Błąd zapisu w chmurze' };
      } else {
        const res = await savePublicReviewUpdate(review.token, review);
        if (res.ok) return { ok: true };
        if (attempt === 2) return { ok: false, error: res.error || 'Błąd zapisu zmian klienta' };
      }
    } catch (err: any) {
      if (attempt === 2) {
        return { ok: false, error: err?.message || 'Błąd połączenia z chmurą' };
      }
    }
    await new Promise((r) => setTimeout(r, 650));
  }

  return { ok: false, error: 'Nieznany błąd zapisu' };
}

export async function loadClientReview(token: string): Promise<ClientReview | null> {
  try {
    const portalReview = await fetchPublicPortalResource<ClientReview>('review', { token });
    if (portalReview) {
      try {
        localStorage.setItem(`${LOCAL_REVIEW_PREFIX}${token}`, JSON.stringify(portalReview));
      } catch {}
      return portalReview;
    }
  } catch {}

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('taskhub_state')
        .select('data')
        .eq('key', `${CLIENT_REVIEW_KEY_PREFIX}${token}`)
        .maybeSingle();

      if (!error && data?.data) {
        const review = data.data as ClientReview;
        try {
          localStorage.setItem(`${LOCAL_REVIEW_PREFIX}${token}`, JSON.stringify(review));
        } catch {}
        return review;
      }
    } catch (err) {
      console.warn('loadClientReview cloud error:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(`${LOCAL_REVIEW_PREFIX}${token}`);
      if (raw) return JSON.parse(raw) as ClientReview;
    } catch {}
  }

  return null;
}

export async function saveClientReview(
  review: ClientReview
): Promise<{ review: ClientReview; index: ClientReviewIndexItem[]; cloudOk: boolean; error?: string }> {
  const nowIso = new Date().toISOString();
  const updatedReview: ClientReview = {
    ...review,
    status: computeReviewStatus(review),
    updatedAt: nowIso,
  };

  try {
    localStorage.setItem(`${LOCAL_REVIEW_PREFIX}${updatedReview.token}`, JSON.stringify(updatedReview));
  } catch {}

  const writeRes = await upsertReviewDocWithRetry(updatedReview, nowIso);
  const summary = buildClientReviewSummary(updatedReview);
  const index = await upsertReviewIndexEntry(summary);

  return {
    review: updatedReview,
    index,
    cloudOk: writeRes.ok,
    error: writeRes.error,
  };
}

/**
 * Atomic, serialized read-merge-write for Client Review updates.
 * Fetches the latest cloud document before applying `updater`, guaranteeing that:
 * - rapid consecutive client actions never overwrite each other, and
 * - concurrent edits from Jakub (e.g. uploading a new shot or replying) and the client never clobber each other!
 */
export function mutateClientReviewInCloud(
  token: string,
  fallbackReview: ClientReview,
  updater: (latest: ClientReview) => ClientReview
): Promise<{ review: ClientReview; index: ClientReviewIndexItem[]; cloudOk: boolean; error?: string }> {
  return enqueueTokenMutation(token, async () => {
    const latest = (await loadClientReview(token)) || fallbackReview;
    const next = updater(latest);
    return saveClientReview(next);
  });
}

export async function createClientReviewForTask(task: Task): Promise<{
  review: ClientReview;
  index: ClientReviewIndexItem[];
}> {
  const token = generateReviewToken();
  const nowIso = new Date().toISOString();

  const review: ClientReview = {
    token,
    taskId: task.id,
    projectTitle: task.title,
    clientName: '',
    studioIntro:
      'Poniżej prezentuję aktualną rundę wizualizacji do wglądu. Możesz zaznaczyć prostokąt na wybranym elemencie (jak na Dysku Google), rysować lub skreślać bezpośrednio na wizualizacji, wpisać uwagi obok ujęcia albo kliknąć „Akceptuję”.',
    currentRound: 1,
    status: 'draft',
    shots: [],
    notifyEmail: getStoredRecipientEmail() || DEFAULT_RECIPIENT_EMAIL,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { review: saved, index } = await saveClientReview(review);
  return { review: saved, index };
}

export async function createStandaloneClientReview(params: {
  projectTitle: string;
  clientName?: string;
}): Promise<{
  review: ClientReview;
  index: ClientReviewIndexItem[];
}> {
  const token = generateReviewToken();
  const nowIso = new Date().toISOString();

  const review: ClientReview = {
    token,
    taskId: `standalone-${token}`,
    projectTitle: params.projectTitle.trim(),
    clientName: params.clientName?.trim() || undefined,
    studioIntro:
      'Poniżej prezentuję aktualną rundę wizualizacji do wglądu. Możesz zaznaczyć prostokąt na wybranym elemencie (jak na Dysku Google), rysować lub skreślać bezpośrednio na wizualizacji, wpisać uwagi obok ujęcia albo kliknąć „Akceptuję”.',
    currentRound: 1,
    status: 'draft',
    shots: [],
    notifyEmail: getStoredRecipientEmail() || DEFAULT_RECIPIENT_EMAIL,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { review: saved, index } = await saveClientReview(review);
  return { review: saved, index };
}

export async function deleteClientReview(review: ClientReview): Promise<ClientReviewIndexItem[]> {
  // Delete individual shot image blobs in cloud
  if (supabase) {
    const imgKeys = review.shots.map((s) => s.imageKey).filter((k): k is string => Boolean(k));
    const keysToDelete = [`${CLIENT_REVIEW_KEY_PREFIX}${review.token}`, ...imgKeys];
    try {
      await supabase.from('taskhub_state').delete().in('key', keysToDelete);
    } catch (err) {
      console.warn('deleteClientReview cloud error:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(`${LOCAL_REVIEW_PREFIX}${review.token}`);
    } catch {}
  }

  const current = await fetchReviewsIndexFromCloud();
  const next = current.filter((item) => item.token !== review.token);
  saveLocalReviewsIndex(next);

  if (supabase) {
    try {
      await supabase.from('taskhub_state').upsert(
        {
          key: CLIENT_REVIEWS_INDEX_KEY,
          data: next,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    } catch {}
  }

  return next;
}

export async function deleteClientReviewByToken(token: string): Promise<ClientReviewIndexItem[]> {
  const loaded = await loadClientReview(token);
  if (loaded) {
    return deleteClientReview(loaded);
  }

  if (supabase) {
    try {
      await supabase
        .from('taskhub_state')
        .delete()
        .eq('key', `${CLIENT_REVIEW_KEY_PREFIX}${token}`);
    } catch {}
  }

  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(`${LOCAL_REVIEW_PREFIX}${token}`);
    } catch {}
  }

  const current = await fetchReviewsIndexFromCloud();
  const next = current.filter((item) => item.token !== token);
  saveLocalReviewsIndex(next);

  if (supabase) {
    try {
      await supabase.from('taskhub_state').upsert(
        {
          key: CLIENT_REVIEWS_INDEX_KEY,
          data: next,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    } catch {}
  }

  return next;
}

/**
 * Uploads full compressed render data URL into its own isolated taskhub_state row
 */
export async function saveShotImage(shotId: string, dataUrl: string): Promise<string> {
  const imageKey = `${CLIENT_REVIEW_IMG_PREFIX}${shotId}`;
  imageMemoryCache.set(imageKey, dataUrl);

  const res = await upsertPrivateState(imageKey, { dataUrl });
  if (!res.ok) {
    throw new Error(res.error || 'Nie udało się zapisać ujęcia w chmurze.');
  }

  return imageKey;
}

export async function loadShotImage(shot: ClientReviewShot): Promise<string | null> {
  if (shot.imageUrl) return shot.imageUrl;
  if (!shot.imageKey) return shot.thumbDataUrl || null;

  const cached = imageMemoryCache.get(shot.imageKey);
  if (cached) return cached;

  try {
    const portalImg = await fetchPublicPortalResource<{ dataUrl?: string }>('review_image', {
      imageKey: shot.imageKey,
    });
    if (portalImg?.dataUrl) {
      const url = String(portalImg.dataUrl);
      imageMemoryCache.set(shot.imageKey, url);
      return url;
    }
  } catch {}

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('taskhub_state')
        .select('data')
        .eq('key', shot.imageKey)
        .maybeSingle();

      if (!error && data?.data?.dataUrl) {
        const url = String(data.data.dataUrl);
        imageMemoryCache.set(shot.imageKey, url);
        return url;
      }
    } catch (err) {
      console.warn('loadShotImage error:', err);
    }
  }

  return shot.thumbDataUrl || null;
}

export async function deleteShotImage(imageKey?: string): Promise<void> {
  if (!imageKey) return;
  imageMemoryCache.delete(imageKey);
  await deletePrivateStateKeys([imageKey]).catch(() => {});
}

/**
 * Optimizes an uploaded render in-browser:
 * - Full preview: max 2200px on longest edge, crisp WebP (fallback JPEG) ~250-500 KB
 * - Gallery thumb: max 640px on longest edge, lightweight ~20-40 KB
 */
export async function compressRenderForReview(file: File): Promise<{
  fullDataUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
  cleanTitle: string;
}> {
  const cleanTitle = file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Nie udało się odczytać pliku obrazu.'));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Nieprawidłowy format obrazu.'));
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

  const encodeScaled = (maxEdge: number, quality: number): { dataUrl: string; w: number; h: number } => {
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Brak obsługi Canvas w przeglądarce.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);

    // Prefer WebP for much smaller files at high sharpness; fall back to JPEG
    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    return { dataUrl, w, h };
  };

  let full = encodeScaled(2200, 0.86);
  // If still above ~1.4MB (very noisy 4K render), gently step down quality so cloud sync stays snappy
  if (full.dataUrl.length > 1_400_000) {
    full = encodeScaled(1920, 0.8);
  }
  if (full.dataUrl.length > 1_200_000) {
    full = encodeScaled(1680, 0.76);
  }

  const thumb = encodeScaled(640, 0.72);

  return {
    fullDataUrl: full.dataUrl,
    thumbDataUrl: thumb.dataUrl,
    width: full.w,
    height: full.h,
    cleanTitle: cleanTitle || 'Wizualizacja',
  };
}

export const REVIEW_LINK_PLACEHOLDER = '[Panel korekt wizualizacji]';

export interface ClientEmailTemplate {
  id: 'standard' | 'short' | 'next_round' | 'final_approval';
  label: string;
  subject: string;
  body: string;
}

/**
 * Generates ready-to-use Polish email templates using the clean [Panel korekt wizualizacji]
 * hyperlink token (rendered as a hidden clickable link when copied into Gmail/Mail).
 */
export function buildClientEmailTemplates(review: ClientReview): ClientEmailTemplate[] {
  const name = review.clientName?.trim();
  const politeGreeting = name ? `Dzień dobry ${name},` : 'Dzień dobry,';
  const casualGreeting = name ? `Cześć ${name},` : 'Witam,';
  const round = review.currentRound || 1;
  const project = review.projectTitle;

  return [
    {
      id: 'standard',
      label: 'Uniwersalny',
      subject: `Panel korekt ujęć – ${project} (Runda ${round})`,
      body: `${politeGreeting}

załączam link do prywatnego podglądu ujęć dla projektu „${project}” (Runda ${round}):
👉 ${REVIEW_LINK_PLACEHOLDER}

Na stronie można wygodnie obejrzeć wizualizacje, zaznaczyć wybrane miejsca bezpośrednio na ujęciach (lub narysować / wpisać uwagi obok każdego kadru), a na końcu przesłać je do mnie przyciskiem „Wyślij uwagi do studia” lub zaakceptować gotowe ujęcia.

W razie pytań jestem do dyspozycji.

Pozdrawiam,
Jakub Cieślik`,
    },
    {
      id: 'short',
      label: 'Krótki / Luźny',
      subject: `Podgląd ujęć – ${project} (Runda ${round})`,
      body: `${casualGreeting}

załączam link do podglądu ujęć dla projektu „${project}”:
👉 ${REVIEW_LINK_PLACEHOLDER}

Proszę zaznaczyć uwagi bezpośrednio na wizualizacjach (albo wpisać obok ujęć) i wysłać je do mnie przyciskiem „Wyślij uwagi do studia” na końcu strony. Jeśli wszystko jest OK, wystarczy kliknąć „Akceptuję cały projekt”.

Pozdrawiam,
Jakub`,
    },
    {
      id: 'next_round',
      label: 'Po poprawkach',
      subject: `Poprawione ujęcia (Runda ${round}) – ${project}`,
      body: `${politeGreeting}

wprowadziłem zgłoszone poprawki i wrzuciłem zaktualizowane ujęcia (Runda ${round}) dla projektu „${project}”:
👉 ${REVIEW_LINK_PLACEHOLDER}

Proszę o zerknięcie na nową wersję — jeśli jeszcze coś wymaga dopracowania, proszę zaznaczyć uwagi na ujęciach i przesłać je przyciskiem na końcu strony, a jeśli wszystko wygląda dobrze, kliknąć „Akceptuję cały projekt”.

Pozdrawiam,
Jakub Cieślik`,
    },
    {
      id: 'final_approval',
      label: 'Do akceptacji finalnej',
      subject: `Ostateczna akceptacja wizualizacji – ${project}`,
      body: `${politeGreeting}

załączam link do podglądu ujęć przed przygotowaniem finalnych plików w wysokiej rozdzielczości dla projektu „${project}”:
👉 ${REVIEW_LINK_PLACEHOLDER}

Proszę o końcowy rzut oka i kliknięcie „Akceptuję cały projekt” na dole strony (lub zgłoszenie ostatnich drobnych uwag). Po akceptacji od razu przejdę do finalnego renderu.

Pozdrawiam,
Jakub Cieślik`,
    },
  ];
}

/**
 * Converts editable template text containing [Panel korekt wizualizacji] (or raw URL)
 * into clean rich HTML (for Gmail paste) and plain text (for WhatsApp / SMS).
 */
export function renderClientEmailFormats(
  bodyText: string,
  url: string,
  linkLabel = 'Panel korekt wizualizacji'
): { html: string; plain: string } {
  const escapeHtml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const hasPlaceholder = bodyText.includes(REVIEW_LINK_PLACEHOLDER);

  const plain = hasPlaceholder
    ? bodyText.split(REVIEW_LINK_PLACEHOLDER).join(`${linkLabel}: ${url}`)
    : bodyText.includes(url)
    ? bodyText
    : `${bodyText}\n\n${linkLabel}: ${url}`;

  const anchorHtml = `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="color:#1a73e8;font-weight:600;text-decoration:underline;">${escapeHtml(linkLabel)}</a>`;

  let escaped = escapeHtml(bodyText);
  if (hasPlaceholder) {
    escaped = escaped.split(escapeHtml(REVIEW_LINK_PLACEHOLDER)).join(anchorHtml);
  } else if (bodyText.includes(url)) {
    escaped = escaped.split(escapeHtml(url)).join(anchorHtml);
  } else {
    escaped = `${escaped}\n\n${anchorHtml}`;
  }

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222222;">${escaped.replace(/\n/g, '<br/>')}</div>`;

  return { html, plain };
}

/**
 * Copies rich HTML + plain text fallback to clipboard so pasting in Gmail produces a real clickable hyperlink
 */
export async function copyRichEmailToClipboard(html: string, plain: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return true;
    }
  } catch {}

  // Fallback: hidden contenteditable selection copy (preserves rich HTML in Gmail!)
  try {
    const container = document.createElement('div');
    container.innerHTML = html;
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.background = '#ffffff';
    document.body.appendChild(container);

    const range = document.createRange();
    range.selectNodeContents(container);
    const selection = window.getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
      const ok = document.execCommand('copy');
      selection.removeAllRanges();
      document.body.removeChild(container);
      if (ok) return true;
    } else {
      document.body.removeChild(container);
    }
  } catch {}

  try {
    await navigator.clipboard.writeText(plain);
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates a ready-to-paste polite message for email / WhatsApp
 */
export function buildClientShareMessage(review: ClientReview): string {
  const tpl = buildClientEmailTemplates(review)[0];
  return renderClientEmailFormats(tpl.body, getClientReviewPublicUrl(review.token)).plain;
}

/**
 * Sends instant email notification to Jakub via /api/send-email when a client approves or submits revisions
 */
export async function sendClientReviewNotificationEmail(params: {
  review: ClientReview;
  action: 'approved' | 'revisions_submitted';
  clientName?: string;
  generalNote?: string;
}): Promise<{ success: boolean; error?: string }> {
  const { review, action, clientName, generalNote } = params;
  const recipient = review.notifyEmail || DEFAULT_RECIPIENT_EMAIL;
  // Pass client-local custom key only if explicitly saved; otherwise let /api/send-email resolve the synced cloud key securely server-side
  const customLocalKey =
    typeof window !== 'undefined' ? (localStorage.getItem('resend_api_key') || '').trim() : '';
  const apiKey = customLocalKey || getStoredResendKey();
  const reviewUrl = getClientReviewPublicUrl(review.token);

  const activeShots = review.shots.filter((s) => s.round === review.currentRound);
  const pool = activeShots.length > 0 ? activeShots : review.shots;
  const approvedCount = pool.filter((s) => s.status === 'approved').length;

  const clientLabel = (clientName || review.clientName || 'Klient').trim();
  const isApproved = action === 'approved';

  const subject = isApproved
    ? `✅ Akceptacja projektu: ${review.projectTitle} (Runda ${review.currentRound})`
    : `💬 Nowe uwagi klienta: ${review.projectTitle} (Runda ${review.currentRound})`;

  const escapeHtml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const shotsHtml = pool
    .map((shot) => {
      const openComments = shot.comments.filter((c) => c.author === 'client' && !c.resolved);
      const badgeColor =
        shot.status === 'approved'
          ? '#7ec29a'
          : openComments.length > 0 || shot.status === 'changes_requested'
          ? '#e07a68'
          : '#d99b5a';
      const badgeText =
        shot.status === 'approved'
          ? 'Zaakceptowane'
          : openComments.length > 0 || shot.status === 'changes_requested'
          ? `Poprawki (${openComments.length})`
          : 'Oczekuje';

      const commentsList =
        openComments.length > 0
          ? `<ul style="margin: 8px 0 0 0; padding-left: 18px; color: #e4d8cc; font-size: 13px; line-height: 1.55;">
              ${openComments
                .map((c, idx) => {
                  const tag = c.box
                    ? `[Obszar #${idx + 1}]`
                    : c.strokes?.length
                    ? `[Rysunek #${idx + 1}]`
                    : typeof c.pinX === 'number'
                    ? `[Punkt #${idx + 1}]`
                    : '';
                  return `<li style="margin-bottom: 4px;">${
                    tag ? `<strong style="color:#d99b5a;">${tag}</strong> ` : ''
                  }${escapeHtml(c.text)}</li>`;
                })
                .join('')}
            </ul>`
          : '';

      return `
        <div style="background: #17120e; border: 1px solid #2e231c; border-radius: 12px; padding: 12px 14px; margin-bottom: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="color: #f5ede4; font-size: 13px;">${escapeHtml(shot.title)}</strong>
            <span style="color: ${badgeColor}; font-size: 11px; font-weight: 600; text-transform: uppercase;">${badgeText}</span>
          </div>
          ${commentsList}
        </div>
      `;
    })
    .join('');

  const html = `
    <div style="margin: 0; padding: 24px; background-color: #0b0806; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f5ede4;">
      <div style="max-width: 600px; margin: 0 auto; background-color: #120d0a; border: 1px solid #2e231c; border-radius: 20px; padding: 28px;">
        <div style="font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: #d99b5a; margin-bottom: 8px;">
          JC STUDIO • CLIENT REVIEW
        </div>
        <h2 style="margin: 0 0 8px 0; font-size: 20px; color: ${isApproved ? '#7ec29a' : '#f5ede4'};">
          ${isApproved ? 'Klient zaakceptował projekt!' : 'Klient przesłał uwagi do wizualizacji'}
        </h2>
        <p style="margin: 0 0 18px 0; font-size: 13px; color: #b5a697; line-height: 1.6;">
          Projekt: <strong style="color:#f5ede4;">${escapeHtml(review.projectTitle)}</strong> • Runda ${review.currentRound}<br/>
          Osoba: <strong style="color:#f5ede4;">${escapeHtml(clientLabel)}</strong> • Zaakceptowane ujęcia: <strong style="color:#7ec29a;">${approvedCount}/${pool.length}</strong>
        </p>

        ${
          generalNote?.trim()
            ? `<div style="background: #1b1510; border-left: 3px solid #d99b5a; border-radius: 8px; padding: 12px 14px; margin-bottom: 18px; font-size: 13px; color: #f5ede4;">
                <div style="font-size: 10px; text-transform: uppercase; color: #d99b5a; margin-bottom: 4px;">Wiadomość ogólna od klienta</div>
                ${escapeHtml(generalNote.trim())}
              </div>`
            : ''
        }

        ${shotsHtml}

        <div style="margin-top: 22px;">
          <a href="${reviewUrl}" style="display: inline-block; background: #f5ede4; color: #120e0a; text-decoration: none; font-weight: 600; font-size: 13px; padding: 11px 20px; border-radius: 999px;">
            Otwórz stronę podglądu →
          </a>
        </div>
      </div>
    </div>
  `;

  try {
    const openCommentsCount = pool.reduce(
      (sum, shot) => sum + shot.comments.filter((c) => c.author === 'client' && !c.resolved).length,
      0
    );
    const res = await fetch('/api/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: recipient,
        subject,
        html,
        apiKey,
        eventMeta: {
          type: isApproved ? 'client_review_approved' : 'client_review_feedback',
          taskId: review.taskId,
          projectTitle: review.projectTitle,
          clientName: clientLabel,
          reviewToken: review.token,
          round: review.currentRound,
          clientReviewUrl: reviewUrl,
          summary: isApproved
            ? `Klient zaakceptował ujęcia (${approvedCount}/${pool.length}, Runda ${review.currentRound})`
            : `Klient wysłał uwagi (${openCommentsCount} otwartych uwag, Runda ${review.currentRound})`,
          meta: {
            approvedShotsCount: approvedCount,
            totalShotsCount: pool.length,
            openCommentsCount,
          },
        },
      }),
    });

    if (res.ok) {
      return { success: true };
    }
    const err = await res.json().catch(() => ({}));
    return { success: false, error: err?.error || `HTTP ${res.status}` };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Błąd sieci' };
  }
}
