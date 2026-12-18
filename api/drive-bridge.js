// Vercel Serverless Function: Secure Google Drive Upload Bridge for Client Materials
// Verifies client upload tokens in Supabase and communicates with Jakub's private Google Apps Script Web App
// so client files stream directly into a dedicated Google Drive folder (supporting large DWG/PDF/SKP/ZIP files).

const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

const DEFAULT_RECIPIENT = 'jc.visual.contact@gmail.com';
const DEFAULT_ROOT_FOLDER = 'JC Studio – Materiały od klientów';
const CLIENT_UPLOADS_INDEX_KEY = 'client_uploads_index';
const CLIENT_UPLOAD_KEY_PREFIX = 'client_upload:';
const DRIVE_SETTINGS_KEY = 'drive_settings';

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

async function readStateKey(key) {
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

async function upsertStateKey(key, data) {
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

async function callAppsScript(webAppUrl, payload) {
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
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Content-Type, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = req.body || {};
    const { action } = body;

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
            id: f.id || `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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

        const existingTaskIdx = linkedTaskId
          ? tasksList.findIndex((t) => t && t.id === linkedTaskId)
          : -1;

        if (existingTaskIdx >= 0) {
          const prevTask = tasksList[existingTaskIdx];
          const combinedNotes = prevTask.notes
            ? prevTask.notes.includes(driveFolderUrl || '###')
              ? prevTask.notes
              : `${prevTask.notes}\n\n${builtNotes}`
            : builtNotes;
          tasksList[existingTaskIdx] = {
            ...prevTask,
            clientEmail: clientEmail || prevTask.clientEmail,
            driveFolderUrl: driveFolderUrl || prevTask.driveFolderUrl,
            driveSubfolders: driveSubfolders || prevTask.driveSubfolders,
            notes: combinedNotes || prevTask.notes,
          };
          await upsertStateKey('tasks', tasksList);
        } else {
          const newTaskId = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          linkedTaskId = newTaskId;
          createdNewTask = true;
          const newTask = {
            id: newTaskId,
            title: resolvedProjectTitle,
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
    return res.status(500).json({
      ok: false,
      error: error?.message || 'Błąd serwera podczas komunikacji z Dyskiem Google.',
    });
  }
}
