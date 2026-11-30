import type { Priority, Status } from '../types';

export interface AiCommandResult {
  action: 'add_task' | 'todo' | 'add_cost' | 'add_note' | 'summary' | 'end_month' | 'unknown';
  name?: string;
  category?: 'work' | 'personal';
  startDate?: string;
  endDate?: string;
  dueTime?: string;
  reminderTime?: string;
  price?: number;
  type?: 'business' | 'private';
  cost?: number;
  taskName?: string;
  text?: string;
  remindByEmail?: boolean;
  status?: Status;
}

export interface ParsedAiTask {
  title: string;
  price?: number;
  category: string;
  priority: Priority;
  status: Status;
  startDate?: string;
  dueDate?: string;
  description?: string;
  notes?: string;
  subtasks: string[];
  remindByEmail?: boolean;
}

export function speakText(text: string, enabled: boolean = true) {
  if (!enabled) return;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pl-PL';
    const voices = window.speechSynthesis.getVoices();
    const plVoice = voices.find((v) => v.lang.includes('pl') || v.lang.includes('PL'));
    if (plVoice) utterance.voice = plVoice;
    window.speechSynthesis.speak(utterance);
  }
}

export async function executeAiCommand(
  rawText: string,
  apiKey: string
): Promise<AiCommandResult> {
  const todayStr = new Date().toISOString().split('T')[0];
  const dayName = new Date().toLocaleDateString('pl-PL', { weekday: 'long' });

  const systemPrompt = `Jesteś inteligentnym asystentem w aplikacji do zarządzania zadaniami, projektami i czasem JC Studio.
Dzisiejsza data: ${todayStr} (${dayName}).
Twoim zadaniem jest zamienienie komendy użytkownika w języku polskim na format JSON.
Nie dodawaj żadnego tekstu przed ani po JSON-ie. Odpowiedz TYLKO i wyłącznie obiektem JSON.

Dozwolone akcje (action) i struktury:
1. Dodanie nowego zadania / projektu / spotkania / sprawy codziennej:
   Obsługuj zarówno zlecenia graficzne/3D/architektoniczne, jak i wszelkie codzienne sprawy osobiste (np. fryzjer, lekarz, dentysta, zakupy, spotkanie, trening, przegląd auta, serwis).
   - Jeśli to zlecenie komercyjne/3D/architektoniczne -> "category": "work".
   - Jeśli to sprawa codzienna/prywatna (np. fryzjer, lekarz, zakupy) -> "category": "personal".
   - Jeśli podano termin relatywny (np. "za tydzień", "jutro", "w piątek", "za 3 dni"), precyzyjnie oblicz datę YYYY-MM-DD bazując na dzisiejszej dacie ${todayStr}.
   - Jeśli podano godzinę (np. "o 14:00", "na 11:30"), wyłuskaj "dueTime": "HH:MM".
   - Jeśli użytkownik wspomina o jakimkolwiek przypomnieniu (np. "przypomnij", "przypomnij mi godzinę przed", "powiadom mnie", "godzinę przed", "przypomnij mailem"), ZAWSZE ustaw "remindByEmail": true oraz wyłuskaj "reminderTime": np. "godzinę przed", "30 minut przed", "1h przed" lub inną podaną wartość.
   - Jeśli podano kwotę w zł -> "price": liczba.
   - Jeśli zadanie jest "do decyzji", "oczekujące na decyzję" lub "klient się zastanawia" -> "status": "todo", w przeciwnym razie domyślnie "in_progress".
   Format:
   {"action": "add_task", "name": "nazwa", "category": "work"|"personal", "status": "in_progress"|"todo", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "dueTime": "HH:MM", "reminderTime": "opis", "price": liczba, "remindByEmail": true/false}

2. Dodanie do To-Do / Szybkich Notatek (np. "dodaj do to do kupić mleko", "muszę zadzwonić do klienta"):
   {"action": "todo", "text": "treść zadania"}

3. Dodanie kosztu (business = firmowy/biuro/ZUS/podatki/licencje, private = prywatny/dom):
   {"action": "add_cost", "type": "business" lub "private", "name": "nazwa kosztu", "cost": liczba}

4. Dodanie uwagi do istniejącego projektu (np. "dodaj uwagę do projektu X treść Y"):
   {"action": "add_note", "taskName": "nazwa projektu", "text": "treść uwagi"}

5. Bilans finansowy / podsumowanie:
   {"action": "summary"}

6. Zamknięcie miesiąca (raport):
   {"action": "end_month"}`;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: rawText },
      ],
      temperature: 0.0,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || `Błąd OpenAI (${response.status})`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('Pusta odpowiedź z OpenAI.');
  }

  return JSON.parse(content) as AiCommandResult;
}

export async function parseTaskWithOpenAI(
  userInput: string,
  apiKey: string
): Promise<ParsedAiTask> {
  const today = new Date().toISOString().split('T')[0];
  const dayOfWeek = new Date().toLocaleDateString('pl-PL', { weekday: 'long' });

  const systemPrompt = `Jesteś inteligentnym asystentem zarządzania zleceniami dla studia JC Studio.
Dzisiejsza data: ${today} (${dayOfWeek}).
Przekształć opis użytkownika w JSON:
- "title": (string)
- "price": (number lub null, kwota w zł)
- "category": ("work" | "personal", gdzie "work" to Zlecenia 3D, a "personal" to Osobiste)
- "priority": ("low" | "medium" | "high" | "urgent")
- "status": ("in_progress" | "todo" | "done" | "paid")
- "startDate": (string YYYY-MM-DD, domyślnie ${today})
- "dueDate": (string YYYY-MM-DD)
- "description": (string)
- "notes": (string)
- "subtasks": (tablica stringów)
- "remindByEmail": (boolean, ustaw true jeśli użytkownik prosi o jakiekolwiek przypomnienie lub powiadomienie e-mail, np. "przypomnij mi godzinę przed")`;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userInput },
      ],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || `Błąd OpenAI (${response.status})`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Pusta odpowiedź.');

  const parsed = JSON.parse(content);
  return {
    title: parsed.title || userInput,
    price: typeof parsed.price === 'number' ? parsed.price : undefined,
    category: parsed.category || 'work',
    priority: parsed.priority || 'high',
    status: parsed.status || 'in_progress',
    startDate: parsed.startDate || today,
    dueDate: parsed.dueDate || undefined,
    description: parsed.description || undefined,
    notes: parsed.notes || undefined,
    subtasks: Array.isArray(parsed.subtasks) ? parsed.subtasks : [],
  };
}

export interface ParsedEmailTask {
  title: string;
  client?: string;
  price?: number;
  category: 'work' | 'personal';
  priority: Priority;
  status: Status;
  startDate: string;
  dueDate?: string;
  description: string;
  notes?: string;
  subtasks: string[];
  confidenceSummary: string;
}

export async function parseEmailToTaskWithOpenAI(
  email: { sender?: string; subject?: string; body: string },
  apiKey: string
): Promise<ParsedEmailTask> {
  const today = new Date().toISOString().split('T')[0];
  const dayOfWeek = new Date().toLocaleDateString('pl-PL', { weekday: 'long' });

  const systemPrompt = `Jesteś inteligentnym asystentem pocztowym dla studia graficznego i architektonicznego JC Studio.
Dzisiejsza data: ${today} (${dayOfWeek}).
Twoim zadaniem jest przeanalizowanie otrzymanej wiadomości e-mail (od klienta, współpracownika lub prywatnej) i wyekstrahowanie konkretnego zadania/zlecenia do formatu JSON.

Zasady analizy:
1. "title": Zwięzły, konkretny tytuł projektu/zlecenia (np. "Wizualizacja wnętrz apartamentu — Mokotów", "Modelowanie 3D krzesła", "Wizyta u dentysty"). Jeśli to odpowiedź/przekazanie maila, usuń przedrostki typu "Fwd:", "Re:".
2. "client": Imię i nazwisko lub nazwa firmy klienta (wyciągnięte z pola Od/Sender lub podpisu na końcu maila).
3. "price": Budżet lub wycena w PLN jako liczba (np. 4200). Jeśli podano inną walutę (np. EUR), przelicz lub podaj wartość, a jeśli brak ceny -> null.
4. "category": "work" dla zleceń komercyjnych (3D, architektura, grafika, rendery) lub "personal" dla spraw prywatnych (fryzjer, lekarz, rachunki, zakupy).
5. "priority": "low" | "medium" | "high" | "urgent" (na podstawie tonu wiadomości, terminów i rangi sprawy).
6. "status": domyślnie "in_progress".
7. "startDate": "${today}".
8. "dueDate": Data końcowa w formacie YYYY-MM-DD. Jeśli w treści podano np. "do 28 listopada" lub "za 2 tygodnie", dokładnie oblicz datę YYYY-MM-DD bazując na ${today}. Jeśli brak terminu -> null.
9. "description": Zwięzłe 1-2 zdaniowe podsumowanie zakresu prac.
10. "notes": Kluczowe wytyczne, uwagi techniczne, linki lub ustalenia z maila (np. "Pliki DWG na dysku, 4 ujęcia w 4K, tonacja dzienna").
11. "subtasks": Tablica konkretnych kroków do wykonania (np. ["Sprawdzenie rzutów DWG", "Modelowanie bryły", "Oświetlenie i materiały", "Render próbny do akceptacji"]).
12. "confidenceSummary": 1 zdanie po polsku z krótkim wyjaśnieniem, co AI zrozumiało z maila.

Odpowiedz TYLKO i wyłącznie czystym obiektem JSON.`;

  const userContent = `OD (Nadawca): ${email.sender || 'Nieznany'}
TEMAT: ${email.subject || 'Brak tematu'}
TREŚĆ:
${email.body || '(Brak treści)'}`;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0.1,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || `Błąd OpenAI (${response.status})`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Pusta odpowiedź z OpenAI.');

  const parsed = JSON.parse(content);
  return {
    title: parsed.title || email.subject || 'Nowe zlecenie z poczty',
    client: parsed.client || undefined,
    price: typeof parsed.price === 'number' ? parsed.price : undefined,
    category: parsed.category === 'personal' ? 'personal' : 'work',
    priority: parsed.priority || 'high',
    status: 'in_progress',
    startDate: parsed.startDate || today,
    dueDate: parsed.dueDate || undefined,
    description: parsed.description || 'Zadanie utworzone z przekazanego e-maila.',
    notes: parsed.notes || undefined,
    subtasks: Array.isArray(parsed.subtasks) ? parsed.subtasks : [],
    confidenceSummary: parsed.confidenceSummary || 'Pomyślnie przetworzono wiadomość e-mail.',
  };
}

export interface DraftEmailParams {
  preset: string;
  clientMessage?: string;
  myNotes: string;
  tone: 'professional' | 'friendly' | 'concise';
  includeRevisions?: boolean;
  includeVat?: boolean;
  senderSignature?: string;
  adjustmentInstruction?: string;
}

export interface DraftEmailResult {
  subject: string;
  body: string;
  summary?: string;
}

export async function draftEmailWithOpenAI(
  params: DraftEmailParams,
  apiKey: string
): Promise<DraftEmailResult> {
  const toneMap = {
    professional: 'elegancki, wysoce profesjonalny, uprzejmy, biznesowy',
    friendly: 'nowoczesny, serdeczny, bezpośredni, partnerski',
    concise: 'maksymalnie zwięzły, konkretny, oszczędny w słowach, bez zbędnych wstępów',
  };

  const systemPrompt = `Jesteś doradcą klienta i ekspertem komunikacji biznesowej w studiu wizualizacji i grafiki 3D "JC Studio" (prowadzonym przez Jakuba Cieślika).
Twoim zadaniem jest stworzenie perfekcyjnej, gotowej do wysłania wiadomości e-mail w języku polskim.

Wytyczne stylu:
- Ton wiadomości: ${toneMap[params.tone] || 'profesjonalny'}.
- Podpis na końcu wiadomości: ${params.senderSignature || 'Jakub Cieślik | JC Studio'}.
${params.includeRevisions ? '- Wyraźnie zaznacz, że w cenie zawarte są 2 tury poprawek.' : ''}
${params.includeVat ? '- Zaznacz, że podane ceny są kwotami netto i wystawiasz fakturę VAT.' : ''}
- Formatuj treść czytelnie: używaj akapitów, a w przypadku wycen, etapów lub listy potrzebnych materiałów stosuj eleganckie punktorowanie (•).
- Pisz naturalną, nienaganną polszczyzną bez sztucznych kalk językowych.
- Odpowiedz TYLKO I WYŁĄCZNIE poprawnym obiektem JSON z polami:
  "subject": (string) krótki, profesjonalny temat e-maila,
  "body": (string) pełna treść maila od powitania po podpis,
  "summary": (string) 1 krótkie zdanie podsumowujące ofertę/odpowiedź.`;

  const userPrompt = `Typ wiadomości: ${params.preset}
${params.clientMessage ? `Wiadomość / zapytanie od klienta:\n"""\n${params.clientMessage}\n"""\n` : ''}
Moje wytyczne i ustalenia do uwzględnienia:\n"""\n${params.myNotes}\n"""
${params.adjustmentInstruction ? `Dodatkowa instrukcja poprawki: ${params.adjustmentInstruction}` : ''}`;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || `Błąd OpenAI (${response.status})`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Pusta odpowiedź z OpenAI.');

  const parsed = JSON.parse(content);
  return {
    subject: parsed.subject || 'Wiadomość od JC Studio',
    body: parsed.body || '',
    summary: parsed.summary,
  };
}

export interface GenerateContractParams {
  contractType: 'dzielo_prawa' | 'b2b_uslugi' | 'wizualizacje_3d';
  contractTitle?: string;
  scope: string;
  deadline: string;
  price: string;
  paymentTerms?: string;
  includeInitialPreviewsClause?: boolean;
  revisionsCount?: number;
  includeCopyrightTransfer?: boolean;
  includePortfolioClause?: boolean;
  includeContactClause?: boolean;
  clientName?: string;
  clientDetails?: string;
  contractorName?: string;
  contractorDetails?: string;
  city?: string;
  date?: string;
  additionalClauses?: string;
}

export interface GenerateContractResult {
  title: string;
  contractNumber: string;
  contractText: string;
  summary: string;
  keyPoints: string[];
}

export async function generateContractWithOpenAI(
  params: GenerateContractParams,
  apiKey: string
): Promise<GenerateContractResult> {
  const typeMap: Record<string, string> = {
    uslugi_ogolne: 'Umowa o świadczenie usług (wizualizacje 3D / strony www / grafika)',
    b2b_uslugi: 'Umowa o świadczenie usług (faktura VAT / B2B)',
    wizualizacje_3d: 'Umowa o wykonanie wizualizacji architektonicznych 3D',
    dzielo_prawa: 'Umowa o dzieło z prawami autorskimi',
  };

  const systemPrompt = `Jesteś radcą prawnym specjalizującym się w prawie autorskim, umowach B2B oraz umowach o dzieło w branży grafiki komputerowej, architektury i wizualizacji 3D w Polsce.
Twoim zadaniem jest sporządzenie kompletnej, profesjonalnej, w pełni sformatowanej i gotowej do druku oraz podpisu umowy w języku polskim dla studia "JC Studio" (Jakub Cieślik).

Kluczowe wymogi prawne i standardy branżowe:
1. Zgodność z polskim Kodeksem Cywilnym oraz Ustawą o prawie autorskim i prawach pokrewnych.
2. Struktura umowy:
   - Data i miejsce zawarcia (np. Kraków).
   - Oznaczenie Stron (Zamawiający oraz Wykonawca).
   - § 1. Przedmiot umowy (dokładne określenie zakresu prac, formatu, liczby ujęć).
   - § 2. Materiały wyjściowe i współdziałanie (dostarczenie rzutów DWG/modeli/wytycznych przez Zamawiającego).
   - § 3. Terminy i etapy realizacji${params.includeInitialPreviewsClause ? ' - uwzględnij etap ujęć wstępnych (tzw. próbnych kadrów/brył) po pierwszych 3-4 dniach roboczych w celu akceptacji kątów kamery' : ''}.
   - § 4. Procedura odbioru i poprawki (uwzględnij ${params.revisionsCount || 2} bezpłatne rundy poprawek w ramach pierwotnego zakresu; zmiany założeń projektowych płatne dodatkowo).
   - § 5. Wynagrodzenie i warunki płatności (zadatek/zaliczka, termin płatności).
   - § 6. Prawa autorskie i licencje (BARDZO WAŻNE: autorskie prawa majątkowe lub licencja przechodzą na Zamawiającego DOPIERO Z CHWILĄ ZAPŁATY 100% CAŁOŚCI WYNAGRODZENIA).
   - § 7. Komunikacja i forma kontaktu${params.includeContactClause !== false ? ' (BARDZO WAŻNE: oficjalnym i prawnie wiążącym kanałem kontaktu, zgłaszania rund poprawek oraz akceptacji etapów jest wyłącznie poczta elektroniczna e-mail na adresy podane w umowie; telefon i komunikatory mają charakter pomocniczy i wymagają potwierdzenia e-mail; termin odpowiedzi do 2 dni roboczych, a brak odpowiedzi wstrzymuje bieg terminu oddania dzieła)' : ''}.
   - § 8. Prawo do portfolio${params.includePortfolioClause !== false ? ' - Wykonawca ma prawo do umieszczenia dzieła w swoim portfolio JC Studio, na stronie www oraz w materiałach promocyjnych' : ''}.
   - § 9. Poufność i dane osobowe (RODO).
   - § 10. Postanowienia końcowe (właściwość sądu, forma pisemna/elektroniczna).
   - Miejsca na podpisy obu Stron.

Odpowiedz TYLKO I WYŁĄCZNIE poprawnym obiektem JSON w formacie:
{
  "title": (string) Oficjalny tytuł umowy (np. "UMOWA O ŚWIADCZENIE USŁUG"),
  "contractNumber": (string) Wygenerowany numer umowy (np. "JC/2026/11/01"),
  "contractText": (string) Pełny, sformatowany tekst całej umowy podzielony na paragrafy i ustępy, gotowy do druku i podpisania,
  "summary": (string) Krótkie 1-2 zdaniowe podsumowanie warunków umowy,
  "keyPoints": (string[]) Lista 3-5 kluczowych punktów umowy (np. zakres, cena, termin, prawa autorskie).
}`;

  const userPrompt = `
Typ umowy: ${typeMap[params.contractType] || params.contractType}
${params.contractTitle ? `Tytuł roboczy: ${params.contractTitle}` : ''}
Data: ${params.date || new Date().toLocaleDateString('pl-PL')}
Miejscowość: ${params.city || 'Kraków'}

WYKONAWCA:
${params.contractorName || 'Jakub Cieślik - JC Studio'}
${params.contractorDetails ? `Dane wykonawcy: ${params.contractorDetails}` : ''}

ZAMAWIAJĄCY (KLIENT):
${params.clientName ? `Klient: ${params.clientName}` : '[Do uzupełnienia: Imię i Nazwisko / Nazwa Firmy Zamawiającego]'}
${params.clientDetails ? `Dane klienta: ${params.clientDetails}` : '[Adres, NIP / PESEL Zamawiającego]'}

ZAKRES PRAC (PRZEDMIOT UMOWY):
"""
${params.scope}
"""

TERMIN REALIZACJI:
${params.deadline}

WYNAGRODZENIE I PŁATNOŚCI:
Kwota: ${params.price}
Warunki płatności: ${params.paymentTerms || 'Płatność w 2 transzach: 30% zadatku przed rozpoczęciem prac, 70% po akceptacji renderów poglądowych przed przekazaniem ujęć w pełnej rozdzielczości.'}

DODATKOWE KLAUZULE I USTALENIA:
- Etap ujęć wstępnych: ${params.includeInitialPreviewsClause ? 'TAK (po 3-4 dniach roboczych)' : 'Standardowy'}
- Rundy poprawek w cenie: ${params.revisionsCount || 2}
- Przejście praw autorskich: ${params.includeCopyrightTransfer !== false ? 'TAK (wyłącznie po 100% zapłacie)' : 'Licencja niewyłączna'}
- Oficjalna forma kontaktu: ${params.includeContactClause !== false ? 'TAK (wiążące ustalenia, akceptacje i uwagi wyłącznie e-mail w formie dokumentowej)' : 'Dowolna'}
- Prawo do portfolio JC Studio: ${params.includePortfolioClause !== false ? 'TAK' : 'NIE'}
${params.additionalClauses ? `Dodatkowe instrukcje: ${params.additionalClauses}` : ''}
`;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || `Błąd OpenAI (${response.status})`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Pusta odpowiedź z OpenAI.');

  const parsed = JSON.parse(content);
  return {
    title: parsed.title || 'UMOWA O ŚWIADCZENIE USŁUG',
    contractNumber: parsed.contractNumber || `JC/${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, '0')}/01`,
    contractText: parsed.contractText || '',
    summary: parsed.summary || 'Umowa sporządzona pomyślnie.',
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
  };
}
