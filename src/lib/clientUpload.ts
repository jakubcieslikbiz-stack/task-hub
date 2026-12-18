import type {
  ClientUploadIndexItem,
  ClientUploadRequest,
  DriveBridgeSettings,
  Task,
} from '../types';
import { supabase } from './supabase';

export const CLIENT_UPLOADS_INDEX_KEY = 'client_uploads_index';
export const CLIENT_UPLOAD_KEY_PREFIX = 'client_upload:';
export const DRIVE_SETTINGS_KEY = 'drive_settings';

const LOCAL_UPLOADS_INDEX_KEY = 'taskhub_client_uploads_index';
const LOCAL_UPLOAD_PREFIX = 'taskhub_client_upload_';
const LOCAL_DRIVE_SETTINGS_KEY = 'taskhub_drive_bridge_settings';

export const DEFAULT_DRIVE_ROOT_FOLDER = 'JC Studio – Materiały od klientów';

export function generateUploadToken(): string {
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
  return `jcu-${raw}`;
}

export function generateDriveSecret(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(28);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = 'jc_drive_';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export const UNIVERSAL_UPLOAD_TOKEN = 'universal';

export function getUniversalUploadPublicUrl(): string {
  if (
    typeof window !== 'undefined' &&
    window.location.origin &&
    !window.location.origin.includes('localhost') &&
    !window.location.origin.includes('127.0.0.1')
  ) {
    return `${window.location.origin}/upload`;
  }
  return 'https://task-hub-pied-delta.vercel.app/upload';
}

export function getUniversalUploadLocalUrl(): string {
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/upload`;
  }
  return getUniversalUploadPublicUrl();
}

export function getClientUploadPublicUrl(token: string): string {
  if (token === UNIVERSAL_UPLOAD_TOKEN) {
    return getUniversalUploadPublicUrl();
  }
  if (
    typeof window !== 'undefined' &&
    window.location.origin &&
    !window.location.origin.includes('localhost') &&
    !window.location.origin.includes('127.0.0.1')
  ) {
    return `${window.location.origin}/upload/${token}`;
  }
  return `https://task-hub-pied-delta.vercel.app/upload/${token}`;
}

export function getClientUploadLocalUrl(token: string): string {
  if (token === UNIVERSAL_UPLOAD_TOKEN) {
    return getUniversalUploadLocalUrl();
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/upload/${token}`;
  }
  return getClientUploadPublicUrl(token);
}

export function getUploadTokenFromLocation(): string | null {
  if (typeof window === 'undefined') return null;

  // Stały uniwersalny link: /upload lub /upload/nowy-projekt
  const pathname = window.location.pathname.replace(/\/+$/, '');
  if (/^\/upload$/i.test(pathname) || /^\/upload\/nowy-projekt$/i.test(pathname)) {
    return UNIVERSAL_UPLOAD_TOKEN;
  }

  const pathMatch = pathname.match(/^\/upload\/([a-zA-Z0-9_-]+)$/i);
  if (pathMatch && pathMatch[1]) {
    return pathMatch[1];
  }

  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get('upload');
  if (queryToken && /^[a-zA-Z0-9_-]+$/.test(queryToken)) {
    return queryToken;
  }

  return null;
}

export function formatFileSize(bytes: number): string {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function buildClientUploadSummary(upload: ClientUploadRequest): ClientUploadIndexItem {
  const files = Array.isArray(upload.files) ? upload.files : [];
  return {
    token: upload.token,
    taskId: upload.taskId,
    projectTitle: upload.projectTitle,
    clientName: upload.clientName,
    status: upload.status,
    filesCount: files.length,
    totalBytes: files.reduce((sum, f) => sum + (Number(f.size) || 0), 0),
    driveFolderUrl: upload.driveFolderUrl,
    updatedAt: upload.updatedAt,
    lastUploadAt: upload.lastUploadAt,
  };
}

export function getLocalUploadsIndex(): ClientUploadIndexItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_UPLOADS_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalUploadsIndex(items: ClientUploadIndexItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_UPLOADS_INDEX_KEY, JSON.stringify(items));
  } catch {}
}

export function getLocalUploadByToken(token: string): ClientUploadRequest | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_UPLOAD_PREFIX}${token}`);
    return raw ? (JSON.parse(raw) as ClientUploadRequest) : null;
  } catch {
    return null;
  }
}

export function saveLocalUpload(upload: ClientUploadRequest): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${LOCAL_UPLOAD_PREFIX}${upload.token}`, JSON.stringify(upload));
  } catch {}
}

export async function fetchUploadsIndexFromCloud(): Promise<ClientUploadIndexItem[]> {
  if (!supabase) return getLocalUploadsIndex();
  try {
    const { data, error } = await supabase
      .from('taskhub_state')
      .select('data')
      .eq('key', CLIENT_UPLOADS_INDEX_KEY)
      .maybeSingle();

    if (!error) {
      const list = Array.isArray(data?.data) ? (data.data as ClientUploadIndexItem[]) : [];
      saveLocalUploadsIndex(list);
      return list;
    }
  } catch (err) {
    console.warn('fetchUploadsIndexFromCloud error:', err);
  }
  return getLocalUploadsIndex();
}

export async function fetchClientUploadByToken(token: string): Promise<ClientUploadRequest | null> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('taskhub_state')
        .select('data')
        .eq('key', `${CLIENT_UPLOAD_KEY_PREFIX}${token}`)
        .maybeSingle();

      if (!error && data?.data) {
        const record = data.data as ClientUploadRequest;
        saveLocalUpload(record);
        return record;
      }
    } catch (err) {
      console.warn('fetchClientUploadByToken error:', err);
    }
  }
  return getLocalUploadByToken(token);
}

export async function saveClientUploadRequest(
  upload: ClientUploadRequest
): Promise<{ saved: ClientUploadRequest; index: ClientUploadIndexItem[]; cloudOk: boolean }> {
  const nowIso = new Date().toISOString();
  const nextUpload: ClientUploadRequest = {
    ...upload,
    updatedAt: nowIso,
  };

  saveLocalUpload(nextUpload);

  const summary = buildClientUploadSummary(nextUpload);
  let cloudOk = false;

  if (supabase) {
    try {
      const { error: recErr } = await supabase.from('taskhub_state').upsert(
        {
          key: `${CLIENT_UPLOAD_KEY_PREFIX}${nextUpload.token}`,
          data: nextUpload,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );
      if (recErr) throw recErr;

      const latestIndex = await fetchUploadsIndexFromCloud();
      const nextIndex = [
        summary,
        ...latestIndex.filter((item) => item.token !== nextUpload.token),
      ].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

      const { error: idxErr } = await supabase.from('taskhub_state').upsert(
        {
          key: CLIENT_UPLOADS_INDEX_KEY,
          data: nextIndex,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );
      if (idxErr) throw idxErr;

      saveLocalUploadsIndex(nextIndex);
      cloudOk = true;
      return { saved: nextUpload, index: nextIndex, cloudOk };
    } catch (err) {
      console.error('saveClientUploadRequest cloud error:', err);
    }
  }

  const localIdx = getLocalUploadsIndex();
  const nextLocalIndex = [
    summary,
    ...localIdx.filter((item) => item.token !== nextUpload.token),
  ].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  saveLocalUploadsIndex(nextLocalIndex);
  return { saved: nextUpload, index: nextLocalIndex, cloudOk };
}

export async function createClientUploadRequest(params: {
  task?: Task;
  projectTitle?: string;
  clientName?: string;
  clientEmail?: string;
  studioInstructions?: string;
}): Promise<{ upload: ClientUploadRequest; index: ClientUploadIndexItem[]; cloudOk: boolean }> {
  const nowIso = new Date().toISOString();
  const title = (params.projectTitle || params.task?.title || 'Nowy projekt').trim();
  const upload: ClientUploadRequest = {
    token: generateUploadToken(),
    taskId: params.task?.id,
    projectTitle: title,
    clientName: params.clientName?.trim() || undefined,
    clientEmail: params.clientEmail?.trim() || undefined,
    studioInstructions:
      params.studioInstructions?.trim() ||
      'Proszę o przesłanie rzutów (DWG / PDF), wytycznych dotyczących materiałów i kolorystyki oraz ewentualnych zdjęć działki lub inspiracji.',
    status: 'waiting_client',
    files: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const res = await saveClientUploadRequest(upload);
  return { upload: res.saved, index: res.index, cloudOk: res.cloudOk };
}

export async function deleteClientUpload(token: string): Promise<{
  index: ClientUploadIndexItem[];
  cloudOk: boolean;
}> {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(`${LOCAL_UPLOAD_PREFIX}${token}`);
    } catch {}
  }

  const localFiltered = getLocalUploadsIndex().filter((item) => item.token !== token);
  saveLocalUploadsIndex(localFiltered);

  if (!supabase) {
    return { index: localFiltered, cloudOk: false };
  }

  try {
    const latestIndex = await fetchUploadsIndexFromCloud();
    const nextIndex = latestIndex.filter((item) => item.token !== token);
    const nowIso = new Date().toISOString();

    await supabase.from('taskhub_state').upsert(
      {
        key: CLIENT_UPLOADS_INDEX_KEY,
        data: nextIndex,
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );

    await supabase
      .from('taskhub_state')
      .delete()
      .eq('key', `${CLIENT_UPLOAD_KEY_PREFIX}${token}`);

    saveLocalUploadsIndex(nextIndex);
    return { index: nextIndex, cloudOk: true };
  } catch (err) {
    console.error('deleteClientUpload cloud error:', err);
    return { index: localFiltered, cloudOk: false };
  }
}

// --- Google Drive Bridge Settings ---

export function getLocalDriveSettings(): DriveBridgeSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_DRIVE_SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        webAppUrl: String(parsed.webAppUrl || ''),
        secret: String(parsed.secret || ''),
        rootFolderName: String(parsed.rootFolderName || DEFAULT_DRIVE_ROOT_FOLDER),
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {}
  return null;
}

export function saveLocalDriveSettings(settings: DriveBridgeSettings): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_DRIVE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
}

export async function fetchDriveSettingsFromCloud(): Promise<DriveBridgeSettings | null> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('taskhub_state')
        .select('data')
        .eq('key', DRIVE_SETTINGS_KEY)
        .maybeSingle();

      if (!error && data?.data) {
        const s: DriveBridgeSettings = {
          webAppUrl: String(data.data.webAppUrl || ''),
          secret: String(data.data.secret || ''),
          rootFolderName: String(data.data.rootFolderName || DEFAULT_DRIVE_ROOT_FOLDER),
          updatedAt: data.data.updatedAt,
        };
        saveLocalDriveSettings(s);
        return s;
      }
    } catch {}
  }
  return getLocalDriveSettings();
}

export async function saveDriveSettingsToCloud(
  settings: DriveBridgeSettings
): Promise<{ ok: boolean; error?: string }> {
  const payload: DriveBridgeSettings = {
    webAppUrl: settings.webAppUrl.trim(),
    secret: settings.secret.trim(),
    rootFolderName: settings.rootFolderName.trim() || DEFAULT_DRIVE_ROOT_FOLDER,
    updatedAt: new Date().toISOString(),
  };

  saveLocalDriveSettings(payload);

  if (!supabase) return { ok: false, error: 'Brak połączenia z Supabase.' };

  try {
    const { error } = await supabase.from('taskhub_state').upsert(
      {
        key: DRIVE_SETTINGS_KEY,
        data: payload,
        updated_at: payload.updatedAt,
      },
      { onConflict: 'key' }
    );
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Błąd zapisu ustawień Dysku Google.' };
  }
}

export async function testDriveBridgeConnection(
  settings: DriveBridgeSettings
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/drive-bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ping',
        webAppUrl: settings.webAppUrl.trim(),
        secret: settings.secret.trim(),
        rootFolderName: settings.rootFolderName.trim() || DEFAULT_DRIVE_ROOT_FOLDER,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `Błąd połączenia (HTTP ${res.status})` };
    }
    return { ok: true, message: data.message || 'Połączono z Dyskiem Google!' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Nie udało się połączyć z endpointem /api/drive-bridge' };
  }
}

/**
 * Generates the exact ready-to-paste Google Apps Script code for script.google.com
 */
export function buildGoogleAppsScriptCode(secret: string, rootFolderName?: string): string {
  const safeSecret = (secret || 'ZMIEŃ_KLUCZ').replace(/'/g, "\\'");
  const safeRoot = (rootFolderName || DEFAULT_DRIVE_ROOT_FOLDER).replace(/'/g, "\\'");

  return `// JC Studio TaskHub — Google Drive Bridge (Odbiór materiałów od klientów)
// Instrukcja: Wklej na script.google.com -> Zapisz -> Wdróż -> Nowe wdrożenie -> Aplikacja internetowa
// Wykonaj jako: Ja (Twoje konto) | Kto ma dostęp: Każdy (Anyone)

const SECRET_TOKEN = '${safeSecret}';
const DEFAULT_ROOT_FOLDER = '${safeRoot}';
const TASKHUB_BRIDGE_URL = 'https://task-hub-pied-delta.vercel.app/api/drive-bridge';
const CO_OWNER_EMAIL = 'jc.visualization.studio@gmail.com';

function ensureCoOwnerAccess(folder) {
  if (!folder || !CO_OWNER_EMAIL) return;
  try {
    var editors = folder.getEditors();
    for (var i = 0; i < editors.length; i++) {
      if (String(editors[i].getEmail() || '').toLowerCase() === CO_OWNER_EMAIL.toLowerCase()) {
        return;
      }
    }
    folder.addEditor(CO_OWNER_EMAIL);
  } catch (e) {}
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function listImagesInFolder(folder) {
  var results = [];
  if (!folder) return results;
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (f.isTrashed()) continue;
    var mime = String(f.getMimeType() || '').toLowerCase();
    var name = String(f.getName() || '');
    var isImg =
      mime.indexOf('image/') === 0 ||
      /\\.(jpg|jpeg|png|webp)$/i.test(name);
    if (!isImg) continue;
    var id = f.getId();
    results.push({
      id: id,
      name: name,
      mimeType: mime || 'image/jpeg',
      createdAt: f.getDateCreated ? f.getDateCreated().toISOString() : new Date().toISOString(),
      fullUrl: 'https://lh3.googleusercontent.com/d/' + id + '=w2400',
      thumbUrl: 'https://lh3.googleusercontent.com/d/' + id + '=w600',
    });
  }
  results.sort(function (a, b) {
    return String(a.name).localeCompare(String(b.name));
  });
  return results;
}

/**
 * Funkcja dla automatycznego wyzwalacza czasowego (Triggers -> Add Trigger -> co 5 minut).
 * Skanuje foldery "Ujęcia wstępne" i "Korekty" w projektach klientów i automatycznie
 * wciąga nowe rendery do Panelu Korekt w TaskHubie!
 */
function autoSyncPreviewFolders() {
  var rootIter = DriveApp.getRootFolder().getFoldersByName(DEFAULT_ROOT_FOLDER);
  if (!rootIter.hasNext()) return;
  var root = rootIter.next();

  var projectsPayload = [];
  var subIter = root.getFolders();
  while (subIter.hasNext()) {
    var projFolder = subIter.next();
    if (projFolder.isTrashed()) continue;

    var previewIter = projFolder.getFoldersByName('Ujęcia wstępne');
    var revIter = projFolder.getFoldersByName('Korekty');
    var finalIter = projFolder.getFoldersByName('Ujęcia finalne');

    var previewFiles = previewIter.hasNext() ? listImagesInFolder(previewIter.next()) : [];
    var revisionFiles = revIter.hasNext() ? listImagesInFolder(revIter.next()) : [];

    if (previewFiles.length > 0 || revisionFiles.length > 0) {
      projectsPayload.push({
        folderId: projFolder.getId(),
        folderName: projFolder.getName(),
        folderUrl: projFolder.getUrl(),
        finalFolderUrl: finalIter.hasNext() ? finalIter.next().getUrl() : '',
        previewFiles: previewFiles,
        revisionFiles: revisionFiles,
      });
    }
  }

  if (projectsPayload.length === 0) return;

  UrlFetchApp.fetch(TASKHUB_BRIDGE_URL, {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify({
      action: 'sync_from_drive_trigger',
      secret: SECRET_TOKEN,
      projects: projectsPayload,
    }),
    muteHttpExceptions: true,
  });
}

function getOrCreateFolder(parent, name) {
  const iter = parent.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent.createFolder(name);
}

function getOrCreateProjectStructure(rootName, folderName, existingFolderId) {
  var projectFolder = null;
  if (existingFolderId) {
    try {
      var existing = DriveApp.getFolderById(existingFolderId);
      if (existing && !existing.isTrashed()) projectFolder = existing;
    } catch (e) {}
  }
  if (!projectFolder) {
    var root = getOrCreateFolder(DriveApp.getRootFolder(), rootName || DEFAULT_ROOT_FOLDER);
    ensureCoOwnerAccess(root);
    projectFolder = getOrCreateFolder(root, folderName || ('projekt_' + new Date().toISOString().slice(0, 10)));
  }

  // Folder główny projektu pozostaje PRYWATNY (tylko Twoje konta), aby folder "Dokumentacja" NIE odziedziczył dostępu z linku
  try {
    projectFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  } catch (e) {}
  ensureCoOwnerAccess(projectFolder);

  // 4 stałe podfoldery wewnątrz folderu klienta:
  var docsFolder = getOrCreateFolder(projectFolder, 'Dokumentacja');
  var previewFolder = getOrCreateFolder(projectFolder, 'Ujęcia wstępne');
  var finalFolder = getOrCreateFolder(projectFolder, 'Ujęcia finalne');
  var revisionsFolder = getOrCreateFolder(projectFolder, 'Korekty');

  // Uprawnienia:
  // - Dokumentacja: TYLKO TWOJE KONTA (prywatny dla linku)
  // - Ujęcia wstępne, Ujęcia finalne, Korekty: Każda osoba z linkiem może wyświetlać + oba Twoje konta mają edycję
  try { docsFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) {}
  ensureCoOwnerAccess(docsFolder);
  try { previewFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  ensureCoOwnerAccess(previewFolder);
  try { finalFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  ensureCoOwnerAccess(finalFolder);
  try { revisionsFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  ensureCoOwnerAccess(revisionsFolder);

  return {
    projectFolder: projectFolder,
    docsFolder: docsFolder,
    subfolders: {
      dokumentacja: docsFolder.getUrl(),
      ujeciaWstepne: previewFolder.getUrl(),
      ujeciaFinalne: finalFolder.getUrl(),
      korekty: revisionsFolder.getUrl(),
    },
  };
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const data = JSON.parse(raw);

    if (!data.secret || data.secret !== SECRET_TOKEN) {
      return jsonOut({ ok: false, error: 'Nieprawidłowy klucz dostępu (secret).' });
    }

    const action = data.action || '';
    const rootName = data.rootFolderName || DEFAULT_ROOT_FOLDER;

    if (action === 'ping') {
      const root = getOrCreateFolder(DriveApp.getRootFolder(), rootName);
      ensureCoOwnerAccess(root);
      var existingSub = root.getFolders();
      while (existingSub.hasNext()) {
        var sf = existingSub.next();
        if (!sf.isTrashed()) ensureCoOwnerAccess(sf);
      }
      return jsonOut({
        ok: true,
        message: 'Połączono! Folder główny: ' + root.getName() + ' (udostępniono też dla ' + CO_OWNER_EMAIL + ')',
        rootFolderUrl: root.getUrl(),
      });
    }

    if (action === 'list_project_shots') {
      var targetFolder = null;
      if (data.folderId) {
        try {
          var byId = DriveApp.getFolderById(data.folderId);
          if (byId && !byId.isTrashed()) targetFolder = byId;
        } catch (e) {}
      }
      if (!targetFolder && data.folderName) {
        var rIter = DriveApp.getRootFolder().getFoldersByName(rootName);
        if (rIter.hasNext()) {
          var fIter = rIter.next().getFoldersByName(data.folderName);
          if (fIter.hasNext()) targetFolder = fIter.next();
        }
      }
      if (!targetFolder) {
        return jsonOut({ ok: false, error: 'Nie znaleziono folderu projektu na Dysku Google.' });
      }

      var pIter = targetFolder.getFoldersByName('Ujęcia wstępne');
      var kIter = targetFolder.getFoldersByName('Korekty');
      var finIter = targetFolder.getFoldersByName('Ujęcia finalne');

      return jsonOut({
        ok: true,
        folderId: targetFolder.getId(),
        folderName: targetFolder.getName(),
        folderUrl: targetFolder.getUrl(),
        finalFolderUrl: finIter.hasNext() ? finIter.next().getUrl() : '',
        previewFiles: pIter.hasNext() ? listImagesInFolder(pIter.next()) : [],
        revisionFiles: kIter.hasNext() ? listImagesInFolder(kIter.next()) : [],
      });
    }

    const struct = getOrCreateProjectStructure(rootName, data.folderName, data.existingFolderId);
    const projectFolder = struct.projectFolder;
    const docsFolder = struct.docsFolder;
    const folderId = projectFolder.getId();
    const folderUrl = projectFolder.getUrl();
    const folderName = projectFolder.getName();
    const docsFolderId = docsFolder.getId();
    const subfolders = struct.subfolders;

    if (action === 'init_upload') {
      const fileName = data.fileName || ('plik_' + Date.now());
      const mimeType = data.mimeType || 'application/octet-stream';
      const origin = data.origin || 'https://task-hub-pied-delta.vercel.app';
      const oauthToken = ScriptApp.getOAuthToken();

      const headers = {
        Authorization: 'Bearer ' + oauthToken,
        Origin: origin,
        'X-Upload-Content-Type': mimeType,
      };
      if (data.fileSize && Number(data.fileSize) > 0) {
        headers['X-Upload-Content-Length'] = String(data.fileSize);
      }

      // Pliki przesłane przez klienta trafiają prosto do prywatnego podfolderu "Dokumentacja"
      const initRes = UrlFetchApp.fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink',
        {
          method: 'post',
          contentType: 'application/json; charset=UTF-8',
          headers: headers,
          payload: JSON.stringify({
            name: fileName,
            parents: [docsFolderId],
          }),
          muteHttpExceptions: true,
        }
      );

      const code = initRes.getResponseCode();
      const resHeaders = initRes.getAllHeaders();
      const uploadUrl = resHeaders['Location'] || resHeaders['location'];

      if (code < 200 || code >= 300 || !uploadUrl) {
        return jsonOut({
          ok: false,
          error: 'Google Drive odrzucił sesję uploadu (HTTP ' + code + '): ' + initRes.getContentText().slice(0, 200),
        });
      }

      return jsonOut({
        ok: true,
        uploadUrl: uploadUrl,
        folderId: folderId,
        folderUrl: folderUrl,
        folderName: folderName,
        subfolders: subfolders,
      });
    }

    if (action === 'upload_small') {
      const fileName = data.fileName || ('plik_' + Date.now());
      const mimeType = data.mimeType || 'application/octet-stream';
      const bytes = Utilities.base64Decode(data.contentBase64 || '');
      const blob = Utilities.newBlob(bytes, mimeType, fileName);
      const created = docsFolder.createFile(blob);
      return jsonOut({
        ok: true,
        fileId: created.getId(),
        fileUrl: created.getUrl(),
        folderId: folderId,
        folderUrl: folderUrl,
        folderName: folderName,
        subfolders: subfolders,
      });
    }

    if (action === 'save_notes') {
      const lines = [
        'JC STUDIO — MATERIAŁY I WYTYCZNE OD KLIENTA',
        '===========================================',
        'Projekt: ' + (data.projectTitle || ''),
        'Klient: ' + (data.clientName || '(nie podano)'),
        'E-mail: ' + (data.clientEmail || '(nie podano)'),
        'Data przekazania: ' + new Date().toLocaleString('pl-PL'),
        '',
      ];
      if (data.clientNotes) {
        lines.push('--- WYTYCZNE / UWAGI KLIENTA ---');
        lines.push(String(data.clientNotes));
        lines.push('');
      }
      if (data.externalLink) {
        lines.push('--- DODATKOWY LINK ZEWNĘTRZNY ---');
        lines.push(String(data.externalLink));
        lines.push('');
      }
      if (Array.isArray(data.files) && data.files.length > 0) {
        lines.push('--- PRZESŁANE PLIKI (' + data.files.length + ') ---');
        data.files.forEach(function (f, idx) {
          lines.push((idx + 1) + '. ' + f.name + (f.size ? ' (' + f.size + ')' : ''));
        });
      }

      const content = lines.join('\\n');
      const noteFileName = 'WYTYCZNE-KLIENTA.txt';
      const existingNotes = docsFolder.getFilesByName(noteFileName);
      if (existingNotes.hasNext()) {
        existingNotes.next().setContent(content);
      } else {
        docsFolder.createFile(noteFileName, content, MimeType.PLAIN_TEXT);
      }

      return jsonOut({
        ok: true,
        folderId: folderId,
        folderUrl: folderUrl,
        folderName: folderName,
        subfolders: subfolders,
      });
    }

    return jsonOut({ ok: false, error: 'Nieznana akcja: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
`;
}

// --- Client Email Templates with Hidden Clickable Link ---

export interface UploadEmailTemplate {
  id: string;
  label: string;
  subject: string;
  linkLabel: string;
  bodyBefore: string;
  bodyAfter: string;
}

export function buildUniversalUploadEmailTemplates(): UploadEmailTemplate[] {
  return [
    {
      id: 'standard',
      label: 'Uniwersalny',
      subject: 'Przekazanie materiałów do projektu – JC Studio',
      linkLabel: 'Prześlij materiały do projektu',
      bodyBefore:
        'Dzień dobry,\n\ndziękuję za akceptację wyceny! Poniżej przesyłam link do wygodnego przekazania materiałów do projektu (rzuty DWG/PDF, wytyczne, zdjęcia działki lub inspiracje):',
      bodyAfter:
        'Wystarczy wpisać swoje imię/e-mail i przeciągnąć pliki na stronę (bez zakładania konta i bez limitów jak na WeTransfer).\n\nPo przesłaniu materiałów od razu startuję z pracą.\n\nPozdrawiam,\nJakub Cieślik',
    },
    {
      id: 'short',
      label: 'Krótki / Luźny',
      subject: 'Link do przesłania plików – JC Studio',
      linkLabel: 'Prześlij pliki do JC Studio',
      bodyBefore:
        'Cześć,\n\npodsyłam link, pod którym możesz od razu wrzucić wszystkie pliki i wytyczne do projektu:',
      bodyAfter:
        'Wszystko trafi automatycznie do mojego folderu projektowego, więc nic nie zginie w mailach.\n\nDzięki!\nJakub',
    },
  ];
}

export function buildClientUploadEmailTemplates(upload: ClientUploadRequest): UploadEmailTemplate[] {
  const title = upload.projectTitle;
  return [
    {
      id: 'standard',
      label: 'Uniwersalny',
      subject: `Materiały do projektu – ${title}`,
      linkLabel: 'Prześlij materiały do projektu',
      bodyBefore: `Dzień dobry,\n\nponiżej przesyłam prywatny link do wygodnego przekazania materiałów do projektu „${title}” (rzuty DWG/PDF, wytyczne, zdjęcia lub inspiracje):`,
      bodyAfter: `Pliki można po prostu przeciągnąć na stronę (bez zakładania konta i bez limitów jak na WeTransfer), a poniżej dopisać ewentualne uwagi.\n\nPo przesłaniu materiałów od razu wrócę z potwierdzeniem i startujemy z pracą.\n\nPozdrawiam,\nJakub Cieślik`,
    },
    {
      id: 'short',
      label: 'Krótki / Luźny',
      subject: `Link do wrzucenia plików – ${title}`,
      linkLabel: 'Folder na materiały (JC Studio)',
      bodyBefore: `Cześć,\n\npodsyłam link, pod którym możesz od razu wrzucić wszystkie pliki i wytyczne do projektu „${title}”:`,
      bodyAfter: `Wszystko trafi automatycznie do mojego folderu projektowego, więc nic nie zginie w mailach.\n\nDzięki!\nJakub`,
    },
  ];
}
