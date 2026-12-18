export interface ParsedVoiceTaskDetails {
  price?: number;
  startDate?: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  title?: string;
}

const POLISH_MONTH_GENITIVE: Record<string, number> = {
  stycznia: 1,
  styczen: 1,
  lutego: 2,
  luty: 2,
  marca: 3,
  marzec: 3,
  kwietnia: 4,
  kwiecien: 4,
  maja: 5,
  maj: 5,
  czerwca: 6,
  czerwiec: 6,
  lipca: 7,
  lipiec: 7,
  sierpnia: 8,
  sierpien: 8,
  wrzesnia: 9,
  wrzesien: 9,
  pazdziernika: 10,
  pazdziernik: 10,
  listopada: 11,
  listopad: 11,
  grudnia: 12,
  grudzien: 12,
};

function stripDiacritics(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l');
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function addDays(base: Date, days: number): string {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return toIsoDate(next);
}

function resolveDayMonth(day: number, month: number, explicitYear: number | undefined, now: Date): string {
  let year = explicitYear || now.getFullYear();
  if (!explicitYear) {
    // Jeśli podany miesiąc jest już kilka miesięcy wcześniej w roku (np. w grudniu ktoś mówi „10 stycznia”), przeskocz na kolejny rok
    const candidate = new Date(year, month - 1, day);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (candidate.getTime() < today.getTime() - 1000 * 60 * 60 * 24 * 30) {
      year += 1;
    }
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function extractSingleDate(fragment: string, now: Date): string | undefined {
  const norm = stripDiacritics(fragment);
  if (/\bdzis(iaj)?\b/.test(norm)) return toIsoDate(now);
  if (/\bjutro\b|\bjutra\b/.test(norm)) return addDays(now, 1);
  if (/\bpojutrze\b/.test(norm)) return addDays(now, 2);

  const inDays = norm.match(/za\s+(\d{1,3})\s+dn/);
  if (inDays) {
    return addDays(now, parseInt(inDays[1], 10));
  }

  // DD.MM.YYYY or DD.MM
  const dm = norm.match(/\b(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\b/);
  if (dm) {
    const d = parseInt(dm[1], 10);
    const m = parseInt(dm[2], 10);
    let y = dm[3] ? parseInt(dm[3], 10) : undefined;
    if (y && y < 100) y += 2000;
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      return resolveDayMonth(d, m, y, now);
    }
  }

  // DD <miesiąc> [YYYY]
  const monthPattern = Object.keys(POLISH_MONTH_GENITIVE).join('|');
  const dmWord = norm.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})(?:\\s+(\\d{4}))?\\b`));
  if (dmWord) {
    const d = parseInt(dmWord[1], 10);
    const m = POLISH_MONTH_GENITIVE[dmWord[2]];
    const y = dmWord[3] ? parseInt(dmWord[3], 10) : undefined;
    if (d >= 1 && d <= 31 && m) {
      return resolveDayMonth(d, m, y, now);
    }
  }

  return undefined;
}

/**
 * Local zero-latency Polish parser fallback for price, startDate, and dueDate.
 */
export function parseVoiceTaskDetailsLocal(text: string): ParsedVoiceTaskDetails {
  const result: ParsedVoiceTaskDetails = {};
  const now = new Date();
  const norm = stripDiacritics(text);

  // 1. Price parsing: e.g. "cena to 1000 zł", "2 500 zl", "1,5 tys", "kwota 3200"
  const tysMatch = norm.match(/(\d+(?:[.,]\d+)?)\s*(?:tys|tysiac)/);
  if (tysMatch) {
    const n = parseFloat(tysMatch[1].replace(',', '.'));
    if (!isNaN(n) && n > 0) result.price = Math.round(n * 1000);
  } else {
    const zlMatch = norm.match(
      /(?:cena|kwota|budzet|wycena|za)?\s*(?:to|jest|:)?\s*(\d{1,3}(?:\s\d{3})+|\d{3,6})(?:[.,](\d{1,2}))?\s*(?:zl|zlot|pln)\b/
    );
    const keywordPriceMatch = norm.match(
      /(?:cena|kwota|budzet|wycena)\s*(?:to|jest|:)?\s*(\d{1,3}(?:\s\d{3})+|\d{2,6})(?:[.,](\d{1,2}))?\b/
    );
    const chosen = zlMatch || keywordPriceMatch;
    if (chosen) {
      const whole = chosen[1].replace(/\s+/g, '');
      const dec = chosen[2] ? `.${chosen[2]}` : '';
      const parsed = parseFloat(`${whole}${dec}`);
      if (!isNaN(parsed) && parsed > 0) {
        result.price = Math.round(parsed * 100) / 100;
      }
    }
  }

  // 2. Date range parsing: "od ... do ..."
  const rangeMatch = norm.match(/\bod\s+(.+?)\s+\bdo\s+(.+?)(?:$|,|;|\.)/);
  if (rangeMatch) {
    const sDate = extractSingleDate(rangeMatch[1], now);
    const eDate = extractSingleDate(rangeMatch[2], now);
    if (sDate) result.startDate = sDate;
    if (eDate) result.dueDate = eDate;
  } else {
    const startOnly = norm.match(/\b(?:od|start)\s+([^,;]+)/);
    if (startOnly) {
      const sDate = extractSingleDate(startOnly[1], now);
      if (sDate) result.startDate = sDate;
    }
    const endOnly = norm.match(/\b(?:do|termin|deadline|ddl|na)\s+([^,;]+)/);
    if (endOnly) {
      const eDate = extractSingleDate(endOnly[1], now);
      if (eDate) result.dueDate = eDate;
    }
    if (!result.dueDate && !result.startDate) {
      const anyDate = extractSingleDate(norm, now);
      if (anyDate) result.dueDate = anyDate;
    }
  }

  return result;
}

/**
 * Parses Polish voice dictation like "cena to 2500 zł, od jutra do 28 grudnia"
 * using OpenAI gpt-4o-mini (with automatic local Polish parser fallback).
 */
export async function parseVoiceTaskDetails(
  text: string,
  apiKey?: string
): Promise<ParsedVoiceTaskDetails> {
  const trimmed = text.trim();
  if (!trimmed) return {};

  const localFallback = parseVoiceTaskDetailsLocal(trimmed);
  const key = (apiKey || localStorage.getItem('openai_api_key') || '').trim();

  if (!key || key.length < 15) {
    return localFallback;
  }

  const now = new Date();
  const todayIso = toIsoDate(now);
  const weekday = now.toLocaleDateString('pl-PL', { weekday: 'long' });

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Jesteś parserem krótkich poleceń głosowych po polsku do uzupełnienia zlecenia w studiu wizualizacji 3D.
Dzisiejsza data: ${todayIso} (${weekday}).
Wyciągnij z wypowiedzi użytkownika wyłącznie podane dane i zwróć JSON:
{
  "price": number | null,        // cena / kwota w PLN (np. 1000, 2500)
  "startDate": "YYYY-MM-DD" | null, // data rozpoczęcia ("od dzisiaj", "od jutra", "od poniedziałku", "start 20 grudnia")
  "dueDate": "YYYY-MM-DD" | null    // termin zakończenia / deadline ("do 28 grudnia", "termin piątek", "na za tydzień", "do końca miesiąca")
}
Zasady:
- Jeśli użytkownik podał tylko jedną datę bez słowa "od/start" (np. "termin 24 grudnia" lub "na piątek"), ustaw ją jako "dueDate", a "startDate" zostaw null.
- Jeśli użytkownik powiedział "od X do Y", ustaw oba pola.
- Jeśli nie podano ceny lub daty, ustaw null. Nie wymyślaj danych.`,
          },
          {
            role: 'user',
            content: trimmed,
          },
        ],
      }),
    });

    if (!res.ok) return localFallback;
    const data = await res.json();
    const rawContent = data?.choices?.[0]?.message?.content;
    if (!rawContent) return localFallback;

    const parsed = JSON.parse(rawContent);
    const out: ParsedVoiceTaskDetails = {};

    if (typeof parsed.price === 'number' && !isNaN(parsed.price) && parsed.price > 0) {
      out.price = Math.round(parsed.price * 100) / 100;
    } else if (localFallback.price) {
      out.price = localFallback.price;
    }

    if (typeof parsed.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.startDate)) {
      out.startDate = parsed.startDate;
    } else if (localFallback.startDate) {
      out.startDate = localFallback.startDate;
    }

    if (typeof parsed.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDate)) {
      out.dueDate = parsed.dueDate;
    } else if (localFallback.dueDate) {
      out.dueDate = localFallback.dueDate;
    }

    return out;
  } catch {
    return localFallback;
  }
}
