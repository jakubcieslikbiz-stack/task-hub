// Email notification service using Resend
import { supabase } from './supabase';

export const DEFAULT_RECIPIENT_EMAIL = 'jakub.cieslik.biz@gmail.com';

export function syncEmailSettingsToCloud(
  resendApiKey?: string,
  recipientEmail?: string,
  morningBriefEnabled?: boolean,
  extraToggles?: {
    uploadEmailEnabled?: boolean;
    reviewFeedbackEmailEnabled?: boolean;
  }
): void {
  if (!supabase) return;
  const keyToSave = (resendApiKey ?? localStorage.getItem('resend_api_key') ?? '').trim();
  const emailToSave = (
    recipientEmail ??
    localStorage.getItem('resend_recipient_email') ??
    DEFAULT_RECIPIENT_EMAIL
  ).trim();
  const storedBrief =
    morningBriefEnabled !== undefined
      ? morningBriefEnabled
      : localStorage.getItem('taskhub_morning_brief_enabled') !== 'false';
  const storedUploadEmail =
    extraToggles?.uploadEmailEnabled !== undefined
      ? extraToggles.uploadEmailEnabled
      : localStorage.getItem('taskhub_upload_email_enabled') !== 'false';
  const storedReviewEmail =
    extraToggles?.reviewFeedbackEmailEnabled !== undefined
      ? extraToggles.reviewFeedbackEmailEnabled
      : localStorage.getItem('taskhub_review_feedback_email_enabled') !== 'false';

  Promise.resolve(
    supabase
      .from('taskhub_state')
      .select('data')
      .eq('key', 'email_settings')
      .maybeSingle()
  )
    .then(({ data: existingRow }) => {
      const existing =
        existingRow?.data && typeof existingRow.data === 'object' ? existingRow.data : {};
      const finalKey = keyToSave || String(existing.resendApiKey || '').trim();
      if (!finalKey) return;
      return supabase!.from('taskhub_state').upsert(
        {
          key: 'email_settings',
          data: {
            ...existing,
            resendApiKey: finalKey,
            recipientEmail: emailToSave || existing.recipientEmail || DEFAULT_RECIPIENT_EMAIL,
            morningBriefEnabled: storedBrief,
            uploadEmailEnabled: storedUploadEmail,
            reviewFeedbackEmailEnabled: storedReviewEmail,
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    })
    .catch(() => {});
}

export function getStoredResendKey(): string {
  if (typeof window === 'undefined') return '';
  const stored = localStorage.getItem('resend_api_key');
  if (stored && stored.trim()) return stored.trim();
  return '';
}

export function setStoredResendKey(key: string): void {
  if (typeof window !== 'undefined') {
    const trimmed = key.trim();
    localStorage.setItem('resend_api_key', trimmed);
    syncEmailSettingsToCloud(trimmed, undefined);
  }
}

export function getStoredRecipientEmail(): string {
  if (typeof window === 'undefined') return DEFAULT_RECIPIENT_EMAIL;
  return localStorage.getItem('resend_recipient_email') || DEFAULT_RECIPIENT_EMAIL;
}

export function setStoredRecipientEmail(email: string): void {
  if (typeof window !== 'undefined') {
    const trimmed = email.trim();
    localStorage.setItem('resend_recipient_email', trimmed);
    syncEmailSettingsToCloud(undefined, trimmed);
  }
}

export interface SendTaskEmailParams {
  title: string;
  dueDate?: string;
  dueTime?: string;
  reminderTime?: string;
  scheduledAt?: string; // ISO 8601 string do Resend scheduled_at
  forceImmediate?: boolean; // Wymuś natychmiastową wysyłkę
  price?: number;
  priority?: string;
  category?: string;
  notes?: string;
  description?: string;
  subtasks?: string[];
  subject?: string;
}

export interface ReminderTimeParams {
  dueDate?: string;
  dueTime?: string;
  reminderTime?: string;
  notes?: string;
}

/**
 * Inteligentnie wyciąga regułę wyprzedzenia z tekstu lub notatek (np. "godzinę przed", "1h przed", "30 min wcześniej").
 * Wymaga wyraźnego słowa "przed" lub "wcześniej", aby nie mylić z "o godzinie 14"!
 */
export function extractReminderOffsetFromText(text?: string): { offsetMinutes: number; label: string } | null {
  if (!text) return null;
  const lower = text.toLowerCase();

  // Musi występować intencja wyprzedzenia ("przed" lub "wcześniej")
  const hasBeforeIntent = /przed|wcze[sś]niej/.test(lower);
  if (!hasBeforeIntent) return null;

  // 1. Sprawdź dzień przed (np. "dzień przed", "dzien przed", "1 dzień przed")
  if (/(?:\d+\s*)?dzie[nń]\s*(?:przed|wcze[sś]niej)/.test(lower)) {
    const daysMatch = lower.match(/(\d+)\s*dni|(\d+)\s*dzie[nń]/);
    const days = daysMatch ? parseInt(daysMatch[1] || daysMatch[2], 10) : 1;
    return { offsetMinutes: days * 24 * 60, label: `${days} dzień przed` };
  }

  // 2. Sprawdź godziny (np. "godzinę przed", "godzine wcześniej", "1h przed", "2 godziny przed")
  if (/(?:\d+\s*)?(?:godzin[eęy]?|godz\.?|h)\s*(?:przed|wcze[sś]niej)/.test(lower)) {
    const hoursMatch = lower.match(/(\d+)\s*(?:godzin[eęy]?|godz\.?|h)\s*(?:przed|wcze[sś]niej)/);
    const hours = hoursMatch ? parseInt(hoursMatch[1], 10) : 1;
    return {
      offsetMinutes: hours * 60,
      label: `${hours} ${hours === 1 ? 'godzina' : hours < 5 ? 'godziny' : 'godzin'} przed`,
    };
  }

  // 3. Sprawdź minuty (np. "15 minut przed", "30 min wcześniej")
  if (/(?:\d+\s*)?(?:minut[eęy]?|min\.?)\s*(?:przed|wcze[sś]niej)/.test(lower)) {
    const minMatch = lower.match(/(\d+)\s*(?:minut[eęy]?|min\.?)\s*(?:przed|wcze[sś]niej)/);
    const mins = minMatch ? parseInt(minMatch[1], 10) : 15;
    return { offsetMinutes: mins, label: `${mins} minut przed` };
  }

  return null;
}

/**
 * Zwraca czytelny dla człowieka czas pozostały do przypomnienia (np. "za 1 godz. 20 min", "jutro", "za 3 dni")
 */
export function getTimeRemainingText(targetDate: Date | string): { text: string; isPast: boolean } {
  const d = typeof targetDate === 'string' ? new Date(targetDate) : targetDate;
  const now = new Date();
  const diffMs = d.getTime() - now.getTime();

  if (isNaN(d.getTime())) {
    return { text: 'Nieprawidłowa data', isPast: true };
  }

  if (diffMs <= 0) {
    return { text: 'Termin minął', isPast: true };
  }

  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 60) {
    return { text: `za ${diffMins} min`, isPast: false };
  }
  if (diffHours < 24) {
    const remMins = diffMins % 60;
    return {
      text: remMins > 0 ? `za ${diffHours} godz. ${remMins} min` : `za ${diffHours} godz.`,
      isPast: false,
    };
  }
  if (diffDays === 1) {
    return { text: 'jutro', isPast: false };
  }
  return { text: `za ${diffDays} dni`, isPast: false };
}

/**
 * Oblicza dokładną datę i godzinę (Date) kiedy przypomnienie powinno zostać wysłane.
 */
export function calculateReminderTimestamp(params: ReminderTimeParams): Date | null {
  const { dueDate, dueTime, reminderTime, notes } = params;

  const now = new Date();

  // 0. Obsługa relatywnego czasu w przyszłości: "za 30 minut", "za 2 godziny", "za godzinę"
  const combinedHint = `${reminderTime || ''} ${notes || ''}`.toLowerCase();
  if (!dueTime) {
    const relMinMatch = combinedHint.match(/\bza\s+(\d+)\s*(?:minut[eęy]?|min\.?)\b/);
    if (relMinMatch) {
      const d = new Date(now.getTime() + parseInt(relMinMatch[1], 10) * 60 * 1000);
      return d;
    }
    const relHourMatch = combinedHint.match(/\bza\s+(?:(\d+)\s*)?(?:godzin[eęy]?|godz\.?|h)\b/);
    if (relHourMatch) {
      const h = relHourMatch[1] ? parseInt(relHourMatch[1], 10) : 1;
      const d = new Date(now.getTime() + h * 60 * 60 * 1000);
      return d;
    }
  }

  let targetYear = now.getFullYear();
  let targetMonth = now.getMonth();
  let targetDay = now.getDate();

  let hasSpecificDate = false;
  if (dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    const [y, m, d] = dueDate.split('-').map(Number);
    targetYear = y;
    targetMonth = m - 1;
    targetDay = d;
    hasSpecificDate = true;
  }

  let hours = 9;
  let minutes = 0;
  let hasSpecificTime = false;

  const exactTimeRegex = /(\b[01]?\d|2[0-3])[:.]([0-5]\d)\b/;
  const spokenHourRegex = /(?:godz\.?|godzinie|o|na)\s*([01]?\d|2[0-3])(?:[:.]([0-5]\d))?(?!\d)/i;

  if (dueTime && exactTimeRegex.test(dueTime)) {
    const match = dueTime.match(exactTimeRegex);
    if (match) {
      hours = parseInt(match[1], 10);
      minutes = parseInt(match[2], 10);
      hasSpecificTime = true;
    }
  } else if (dueTime && /^\s*([01]?\d|2[0-3])\s*$/.test(dueTime)) {
    hours = parseInt(dueTime.trim(), 10);
    minutes = 0;
    hasSpecificTime = true;
  } else if (reminderTime && exactTimeRegex.test(reminderTime)) {
    const match = reminderTime.match(exactTimeRegex);
    if (match) {
      hours = parseInt(match[1], 10);
      minutes = parseInt(match[2], 10);
      hasSpecificTime = true;
    }
  } else if (reminderTime && spokenHourRegex.test(reminderTime)) {
    const match = reminderTime.match(spokenHourRegex);
    if (match) {
      hours = parseInt(match[1], 10);
      minutes = match[2] ? parseInt(match[2], 10) : 0;
      hasSpecificTime = true;
    }
  } else if (notes) {
    // Obsługa zarówno "o 14:00", "godz. 14.30", jak i "o 14" / "na 14"
    const notesTimeMatch =
      notes.match(spokenHourRegex) || notes.match(exactTimeRegex);
    if (notesTimeMatch) {
      hours = parseInt(notesTimeMatch[1], 10);
      minutes = notesTimeMatch[2] ? parseInt(notesTimeMatch[2], 10) : 0;
      hasSpecificTime = true;
    }
  }

  // Jeśli nie podano ani konkretnej daty, ani konkretnej godziny (np. samo "przypomnij mi o fryzjerze"),
  // zwróć null -> natychmiastowa wysyłka e-maila z przypomnieniem!
  if (!hasSpecificDate && !hasSpecificTime) {
    return null;
  }

  const targetDate = new Date(targetYear, targetMonth, targetDay, hours, minutes, 0, 0);

  // Sprawdź regułę wyprzedzenia z reminderTime lub z tekstu notes (tylko gdy jest "przed"/"wcześniej")
  const offsetInfo = extractReminderOffsetFromText(reminderTime) || extractReminderOffsetFromText(notes);
  if (offsetInfo) {
    targetDate.setMinutes(targetDate.getMinutes() - offsetInfo.offsetMinutes);
  }

  // Jeśli nie podano konkretnej daty (albo podano dzisiejszą datę przy samej godzinie która już minęła), zaplanuj na jutro
  const isTodayTarget =
    targetDate.getFullYear() === now.getFullYear() &&
    targetDate.getMonth() === now.getMonth() &&
    targetDate.getDate() === now.getDate();

  if (hasSpecificTime && (!hasSpecificDate || isTodayTarget) && targetDate.getTime() < now.getTime() - 60000) {
    targetDate.setDate(targetDate.getDate() + 1);
  }

  return targetDate;
}

/**
 * Formatuje zaplanowaną datę przypomnienia po polsku (np. "dzisiaj o godz. 10:30")
 */
export function formatScheduledReminder(date: Date | string | number | null | undefined): string {
  if (!date) return '';
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return '';

  try {
    const now = new Date();
    const isToday =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();

    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const isTomorrow =
      d.getFullYear() === tomorrow.getFullYear() &&
      d.getMonth() === tomorrow.getMonth() &&
      d.getDate() === tomorrow.getDate();

    const timeStr = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

    if (isToday) {
      return `dzisiaj o godz. ${timeStr}`;
    }
    if (isTomorrow) {
      return `jutro o godz. ${timeStr}`;
    }

    const dateStr = d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });
    return `${dateStr} o godz. ${timeStr}`;
  } catch {
    return '';
  }
}

/**
 * Anulowanie zaplanowanego maila w Resend
 */
export async function cancelScheduledTaskEmail(emailId: string): Promise<boolean> {
  if (!emailId) return false;
  const apiKey = getStoredResendKey();
  if (!apiKey) return false;
  try {
    const res = await fetch(`https://api.resend.com/emails/${emailId}/cancel`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendTaskReminderEmail(
  task: SendTaskEmailParams
): Promise<{ success: boolean; id?: string; scheduledAt?: string; error?: string }> {
  const apiKey = getStoredResendKey();
  const recipient = getStoredRecipientEmail();

  if (!apiKey) {
    return { success: false, error: 'Brak skonfigurowanego klucza Resend API' };
  }

  // Sprawdź czy mail ma być zaplanowany na przyszłość
  let scheduledAtIso: string | undefined = undefined;
  if (task.forceImmediate) {
    scheduledAtIso = undefined;
  } else if (task.scheduledAt) {
    const scheduledTime = new Date(task.scheduledAt).getTime();
    if (scheduledTime > Date.now()) {
      scheduledAtIso = task.scheduledAt;
    }
  } else {
    // Oblicz z parametrów
    const targetDate = calculateReminderTimestamp({
      dueDate: task.dueDate,
      dueTime: task.dueTime,
      reminderTime: task.reminderTime,
      notes: task.notes || task.description,
    });
    if (targetDate && targetDate.getTime() > Date.now()) {
      scheduledAtIso = targetDate.toISOString();
    }
  }

  // Resend limit: scheduled_at cannot be more than 72 hours in advance.
  // If reminder is further in the future, defer it for local/cron dispatcher to send when the time arrives.
  if (scheduledAtIso) {
    const diffMs = new Date(scheduledAtIso).getTime() - Date.now();
    if (diffMs > 71 * 3600 * 1000) {
      return {
        success: true,
        scheduledAt: scheduledAtIso,
      };
    }
  }

  const formattedPrice =
    typeof task.price === 'number' && !isNaN(task.price)
      ? `${task.price.toLocaleString('pl-PL')} zł`
      : 'Nie określono';
  const formattedDueDate = task.dueDate ? `${task.dueDate}${task.dueTime ? ` godz. ${task.dueTime}` : ''}` : 'Dzisiaj';
  // Kolory i etykiety priorytetów spójne z panelem TaskHub
  const priorityStyles: Record<string, { bg: string; border: string; color: string; label: string }> = {
    urgent: { bg: '#351712', border: '#5a261e', color: '#f87171', label: '🚨 Pilne' },
    high: { bg: '#2e1c10', border: '#4a2e1c', color: '#d99b5a', label: '⚡ Wysoki' },
    medium: { bg: '#221b16', border: '#382c23', color: '#c7b8aa', label: '🔹 Średni' },
    low: { bg: '#1a1511', border: '#2e231c', color: '#8c7b6d', label: '☕ Niski' },
  };
  const priorityInfo = (task.priority && priorityStyles[task.priority]) || {
    bg: '#221b16',
    border: '#382c23',
    color: '#d99b5a',
    label: task.priority || 'Normalny',
  };

  const subtasksHtml =
    task.subtasks && task.subtasks.length > 0
      ? `
      <div style="margin-top: 20px; padding-top: 16px; border-top: 1px solid #2e231c;">
        <p style="margin: 0 0 10px 0; font-size: 11px; font-weight: 700; color: #8c7b6d; text-transform: uppercase; letter-spacing: 1px;">Kroki / Etapy:</p>
        <ul style="margin: 0; padding-left: 20px; color: #c7b8aa; font-size: 13px; line-height: 1.6;">
          ${task.subtasks.map((s) => `<li style="margin-bottom: 4px;">${s}</li>`).join('')}
        </ul>
      </div>
    `
      : '';

  const notesHtml = task.notes
    ? `
      <div style="background-color: #211710; border: 1px solid #2e231c; border-left: 4px solid #d99b5a; padding: 14px 18px; border-radius: 12px; margin: 20px 0;">
        <p style="margin: 0 0 4px 0; font-size: 11px; font-weight: 700; color: #d99b5a; text-transform: uppercase; letter-spacing: 0.8px;">
          💡 Uwagi / Szczegóły:
        </p>
        <p style="margin: 0; color: #f5ede4; font-size: 13px; line-height: 1.5;">
          ${task.notes}
        </p>
      </div>
    `
    : '';

  const descriptionHtml = task.description
    ? `
      <p style="color: #a8998b; font-size: 14px; line-height: 1.6; margin: 10px 0 18px 0;">
        ${task.description}
      </p>
    `
    : '';

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>Przypomnienie: ${task.title}</title>
      </head>
      <body style="margin: 0; padding: 24px 12px; background-color: #0b0806; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f5ede4;">
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 580px; margin: 0 auto; background-color: #140f0c; border: 1px solid #2e231c; border-radius: 20px; overflow: hidden; box-shadow: 0 20px 40px -5px rgba(0, 0, 0, 0.7);">
          <!-- Header -->
          <tr>
            <td style="padding: 26px 30px; background: linear-gradient(135deg, #24160c 0%, #140f0c 100%); border-bottom: 1px solid #2e231c;">
              <table border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td>
                    <span style="font-size: 10px; font-weight: 700; color: #d99b5a; text-transform: uppercase; letter-spacing: 1.5px; display: block; margin-bottom: 4px;">TaskHub • JC Studio</span>
                    <h1 style="margin: 0; font-size: 20px; font-weight: 600; color: #f5ede4; letter-spacing: -0.3px;">🔔 Przypomnienie o zadaniu</h1>
                  </td>
                  <td align="right" valign="middle">
                    <span style="background-color: ${priorityInfo.bg}; color: ${priorityInfo.color}; border: 1px solid ${priorityInfo.border}; padding: 5px 12px; border-radius: 9999px; font-size: 11px; font-weight: 600; white-space: nowrap;">${priorityInfo.label}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Content -->
          <tr>
            <td style="padding: 28px 30px;">
              <h2 style="margin: 0; font-size: 22px; font-weight: 600; color: #f5ede4; line-height: 1.35; letter-spacing: -0.3px;">
                ${task.title}
              </h2>
              ${descriptionHtml}

              <!-- Details Box -->
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #1a130e; border: 1px solid #2e231c; border-radius: 14px; margin: 20px 0; border-collapse: separate; overflow: hidden;">
                <tr>
                  <td style="padding: 16px 20px; border-bottom: 1px solid #2e231c; width: 50%;">
                    <span style="display: block; font-size: 10px; color: #8c7b6d; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px; margin-bottom: 4px;">Termin (Deadline)</span>
                    <span style="font-size: 15px; font-weight: 600; color: #f1c38e;">📅 ${formattedDueDate}</span>
                  </td>
                  <td style="padding: 16px 20px; border-bottom: 1px solid #2e231c; width: 50%;">
                    <span style="display: block; font-size: 10px; color: #8c7b6d; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px; margin-bottom: 4px;">Kwota zlecenia</span>
                    <span style="font-size: 15px; font-weight: 700; color: #7ec29a; font-family: monospace;">💰 ${formattedPrice}</span>
                  </td>
                </tr>
                ${task.category ? `
                <tr>
                  <td colspan="2" style="padding: 12px 20px; background-color: #140f0c;">
                    <span style="font-size: 10px; color: #8c7b6d; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Kategoria: </span>
                    <span style="font-size: 12px; color: #c7b8aa; font-weight: 500;">${task.category}</span>
                  </td>
                </tr>
                ` : ''}
              </table>

              ${notesHtml}
              ${subtasksHtml}

              <div style="margin-top: 32px; padding-top: 18px; border-top: 1px solid #221812; text-align: center;">
                <p style="color: #736356; font-size: 11px; margin: 0; font-weight: 400;">
                  Powiadomienie wygenerowane automatycznie przez <strong style="color: #d99b5a; font-weight: 600;">TaskHub</strong>
                </p>
              </div>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  // Bez prefiksu [Zaplanowane] - czysty, czytelny temat
  const defaultSubject = `🔔 Przypomnienie: ${task.title}${formattedDueDate ? ` (${formattedDueDate})` : ''}`;

  return sendRawEmail({
    to: recipient,
    subject: task.subject || defaultSubject,
    html,
    apiKey,
    scheduledAt: scheduledAtIso,
  });
}

export async function sendCustomEmail({
  to,
  subject,
  html,
}: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ success: boolean; id?: string; error?: string }> {
  const apiKey = getStoredResendKey();
  if (!apiKey) {
    return { success: false, error: 'Brak klucza Resend API' };
  }
  return sendRawEmail({
    to,
    subject,
    html,
    apiKey,
  });
}

export async function sendTestEmail(): Promise<{ success: boolean; id?: string; error?: string }> {
  const apiKey = getStoredResendKey();
  const recipient = getStoredRecipientEmail();

  if (!apiKey) {
    return { success: false, error: 'Brak skonfigurowanego klucza Resend API' };
  }

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #0b0806; color: #f5ede4; padding: 32px; border-radius: 20px; border: 1px solid #2e231c; max-width: 580px; margin: 0 auto; box-shadow: 0 20px 40px -5px rgba(0, 0, 0, 0.7);">
      <span style="font-size: 10px; font-weight: 700; color: #d99b5a; text-transform: uppercase; letter-spacing: 1.5px; display: block; margin-bottom: 6px;">TaskHub • JC Studio</span>
      <h2 style="color: #f5ede4; margin: 0 0 16px 0; font-size: 20px; font-weight: 600;">🚀 Test powiadomień TaskHub</h2>
      <p style="color: #c7b8aa; font-size: 14px; line-height: 1.6;">
        Gratulacje! Twój system powiadomień e-mail w TaskHub działa wzorowo.
      </p>
      <div style="background-color: #211710; border: 1px solid #2e231c; border-left: 4px solid #d99b5a; padding: 14px 18px; border-radius: 12px; margin: 20px 0;">
        <p style="margin: 0; color: #f5ede4; font-size: 13px; line-height: 1.5;">
          Gdy powiesz asystentowi AI np.: <em>"Dodaj projekt z montażem za 1000 zł, przypomnij mailem"</em>, otrzymasz powiadomienie w eleganckim stylu panelu TaskHub.
        </p>
      </div>
      <p style="color: #736356; font-size: 11px; margin: 0;">TaskHub • JC Studio</p>
    </div>
  `;

  return sendRawEmail({
    to: recipient,
    subject: '🔔 Test powiadomień TaskHub (JC Studio)',
    html,
    apiKey,
  });
}

export interface EmailAttachment {
  filename: string;
  content: string; // base64 string
}

export async function sendEmailWithAttachment({
  to,
  subject,
  html,
  attachments,
}: {
  to?: string;
  subject: string;
  html: string;
  attachments: EmailAttachment[];
}): Promise<{ success: boolean; id?: string; error?: string }> {
  const apiKey = getStoredResendKey();
  const recipient = to || getStoredRecipientEmail();
  if (!apiKey) {
    return { success: false, error: 'Brak skonfigurowanego klucza Resend API' };
  }
  return sendRawEmail({
    to: recipient,
    subject,
    html,
    apiKey,
    attachments,
  });
}

async function sendRawEmail({
  to,
  subject,
  html,
  apiKey,
  scheduledAt,
  attachments,
}: {
  to: string;
  subject: string;
  html: string;
  apiKey: string;
  scheduledAt?: string;
  attachments?: EmailAttachment[];
}): Promise<{ success: boolean; id?: string; scheduledAt?: string; error?: string }> {
  // Strategy 1: Try local or Vercel serverless endpoint `/api/send-email`
  try {
    const res = await fetch('/api/send-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to,
        subject,
        html,
        apiKey,
        scheduled_at: scheduledAt,
        attachments,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      return { success: true, id: data.id, scheduledAt };
    }
  } catch (e) {
    // Fall back to direct Resend call if /api/send-email is unreachable
  }

  // Strategy 2: Direct call to Resend API
  try {
    const payload: any = {
      from: 'TaskHub <onboarding@resend.dev>',
      to: [to],
      subject,
      html,
    };
    if (scheduledAt) {
      payload.scheduled_at = scheduledAt;
    }
    if (attachments && Array.isArray(attachments)) {
      payload.attachments = attachments;
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        error: err.message || `Błąd Resend API (${res.status})`,
      };
    }

    const data = await res.json();
    return { success: true, id: data.id, scheduledAt };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Nie udało się nawiązać połączenia z serwerem poczty.',
    };
  }
}
