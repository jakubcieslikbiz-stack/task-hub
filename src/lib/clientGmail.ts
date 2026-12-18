import { supabase } from './supabase';

export const CLIENT_GMAIL_SETTINGS_KEY = 'client_gmail_settings';
const LOCAL_CLIENT_GMAIL_KEY = 'taskhub_client_gmail_settings';

export const STUDIO_SENDER_EMAIL = 'jc.visualization.studio@gmail.com';
export const DEFAULT_TEST_RECIPIENT_EMAIL = 'jakub.cieslik.biz@gmail.com';

export interface ClientGmailSettings {
  webAppUrl: string;
  secret: string;
  senderEmail?: string;
  updatedAt?: string;
}

export function generateClientGmailSecret(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(28);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = 'jc_mail_';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function getLocalClientGmailSettings(): ClientGmailSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_CLIENT_GMAIL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        webAppUrl: String(parsed.webAppUrl || ''),
        secret: String(parsed.secret || ''),
        senderEmail: String(parsed.senderEmail || STUDIO_SENDER_EMAIL),
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {}
  return null;
}

export function saveLocalClientGmailSettings(settings: ClientGmailSettings): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_CLIENT_GMAIL_KEY, JSON.stringify(settings));
  } catch {}
}

export async function fetchClientGmailSettingsFromCloud(): Promise<ClientGmailSettings | null> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('taskhub_state')
        .select('data')
        .eq('key', CLIENT_GMAIL_SETTINGS_KEY)
        .maybeSingle();

      if (!error && data?.data) {
        const s: ClientGmailSettings = {
          webAppUrl: String(data.data.webAppUrl || ''),
          secret: String(data.data.secret || ''),
          senderEmail: String(data.data.senderEmail || STUDIO_SENDER_EMAIL),
          updatedAt: data.data.updatedAt,
        };
        saveLocalClientGmailSettings(s);
        return s;
      }
    } catch {}
  }
  return getLocalClientGmailSettings();
}

export async function saveClientGmailSettingsToCloud(
  settings: ClientGmailSettings
): Promise<{ ok: boolean; error?: string }> {
  const payload: ClientGmailSettings = {
    webAppUrl: settings.webAppUrl.trim(),
    secret: settings.secret.trim(),
    senderEmail: settings.senderEmail?.trim() || STUDIO_SENDER_EMAIL,
    updatedAt: new Date().toISOString(),
  };

  saveLocalClientGmailSettings(payload);

  if (!supabase) return { ok: false, error: 'Brak połączenia z Supabase.' };

  try {
    const { error } = await supabase.from('taskhub_state').upsert(
      {
        key: CLIENT_GMAIL_SETTINGS_KEY,
        data: payload,
        updated_at: payload.updatedAt,
      },
      { onConflict: 'key' }
    );
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Błąd zapisu ustawień Gmail.' };
  }
}

export async function testClientGmailConnection(
  settings: ClientGmailSettings
): Promise<{ ok: boolean; message?: string; senderEmail?: string; error?: string }> {
  try {
    const res = await fetch('/api/client-gmail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ping',
        webAppUrl: settings.webAppUrl.trim(),
        secret: settings.secret.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `Błąd połączenia (HTTP ${res.status})` };
    }
    return {
      ok: true,
      senderEmail: data.senderEmail,
      message: data.message || `Połączono z Gmail (${data.senderEmail || STUDIO_SENDER_EMAIL})!`,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Błąd komunikacji z /api/client-gmail' };
  }
}

export async function sendDirectClientEmail(params: {
  to: string;
  subject: string;
  htmlBody: string;
  plainBody: string;
  includeSignature?: boolean;
}): Promise<{ ok: boolean; sentTo?: string; senderEmail?: string; error?: string }> {
  try {
    const res = await fetch('/api/client-gmail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'send',
        to: params.to.trim(),
        subject: params.subject.trim(),
        htmlBody: params.htmlBody,
        plainBody: params.plainBody,
        includeSignature: params.includeSignature !== false,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `Nie udało się wysłać maila (HTTP ${res.status})` };
    }
    return { ok: true, sentTo: data.sentTo, senderEmail: data.senderEmail };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Błąd sieci podczas wysyłki maila.' };
  }
}

/**
 * Ultra-short Google Apps Script to deploy ONCE on jc.visualization.studio@gmail.com
 */
export function buildClientGmailScriptCode(secret: string): string {
  const safeSecret = (secret || 'ZMIEN_KLUCZ').replace(/'/g, "\\'");

  return `// JC Studio TaskHub — Bezpośrednia wysyłka maili z jc.visualization.studio@gmail.com
// Instrukcja: Zaloguj się na konto jc.visualization.studio@gmail.com -> script.google.com -> Nowy projekt
// Wklej ten kod -> Zapisz -> Deploy -> New deployment -> Web app (Execute as: Me | Who has access: Anyone)

const SECRET_TOKEN = '${safeSecret}';

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var data = JSON.parse(raw);

    if (!data.secret || data.secret !== SECRET_TOKEN) {
      return jsonOut({ ok: false, error: 'Nieprawidłowy klucz dostępu (secret).' });
    }

    var sender = Session.getActiveUser().getEmail() || '${STUDIO_SENDER_EMAIL}';

    if (data.action === 'ping') {
      // Dotykamy GmailApp, aby Google poprosił o uprawnienia do Gmail przy wdrażaniu
      GmailApp.getAliases();
      return jsonOut({
        ok: true,
        senderEmail: sender,
        message: 'Połączono z Gmail: ' + sender,
      });
    }

    if (data.action === 'send') {
      if (!data.to || !data.subject) {
        return jsonOut({ ok: false, error: 'Brak adresu odbiorcy lub tematu.' });
      }
      GmailApp.sendEmail(
        String(data.to).trim(),
        String(data.subject).trim(),
        String(data.plainBody || ''),
        {
          htmlBody: String(data.htmlBody || ''),
          name: String(data.senderName || 'Jakub Cieślik | JC Studio'),
        }
      );
      return jsonOut({
        ok: true,
        sentTo: String(data.to).trim(),
        senderEmail: sender,
      });
    }

    return jsonOut({ ok: false, error: 'Nieznana akcja: ' + data.action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
`;
}
