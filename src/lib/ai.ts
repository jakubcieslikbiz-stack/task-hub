import type { Priority, Status } from '../types';

export type AiBillId =
  | 'rent'
  | 'electricity'
  | 'accounting'
  | 'mortgage_installment'
  | 'mortgage_overpayment'
  | 'taxes_zus'
  | 'custom';

export interface AiCommandResult {
  action:
    | 'add_task'
    | 'todo'
    | 'add_cost'
    | 'pay_bill'
    | 'add_mortgage_overpayment'
    | 'log_goal_2027'
    | 'update_task_status'
    | 'add_note'
    | 'summary'
    | 'end_month'
    | 'unknown';
  name?: string;
  category?: 'work' | 'personal';
  startDate?: string;
  endDate?: string;
  dueTime?: string;
  reminderTime?: string;
  price?: number;
  type?: 'business' | 'private';
  cost?: number;
  billId?: AiBillId;
  paid?: boolean;
  monthKey?: string; // YYYY-MM
  date?: string; // YYYY-MM-DD
  goalType?: 'ike' | 'cushion';
  units?: number;
  targetStatus?: 'paid' | 'done' | 'in_progress' | 'waiting_for_feedback';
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
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const currentYm = todayStr.slice(0, 7);
  const dayName = now.toLocaleDateString('pl-PL', { weekday: 'long' });

  const systemPrompt = `Jesteś inteligentnym asystentem w aplikacji do zarządzania zadaniami, finansami i celami JC Studio.
Dzisiejsza data: ${todayStr} (${dayName}), aktualna godzina: ${currentTimeStr}, bieżący miesiąc: ${currentYm}.
Zamień polecenie użytkownika po polsku na TYLKO I WYŁĄCZNIE poprawny obiekt JSON (bez tekstu przed ani po).

Dozwolone akcje (action):
1. Opłacenie / zapisanie rachunku lub kosztu w Moich Sprawach i Finansach (np. "zapłaciłem 250 zł za prąd", "czynsz zapłacony", "podatki i ZUS 1850 zł", "księgowość opłacona", "zapłaciłem 120 zł za internet"):
   Dopasuj billId:
   - "electricity" (prąd, energia, Tauron)
   - "rent" (czynsz, mieszkanie)
   - "accounting" (księgowość, biuro rachunkowe)
   - "taxes_zus" (podatki, ZUS, PIT, VAT, skarbówka)
   - "mortgage_installment" (rata kredytu)
   - "mortgage_overpayment" (dyspozycja nadpłaty kredytu)
   - "custom" (każdy inny koszt/rachunek np. internet, telefon, oprogramowanie)
   Jeśli podano inny miesiąc (np. "za listopad"), ustaw "monthKey": "YYYY-MM", w przeciwnym razie "${currentYm}".
   Format:
   {"action": "pay_bill", "billId": "electricity"|"rent"|"accounting"|"taxes_zus"|"mortgage_installment"|"mortgage_overpayment"|"custom", "name": "krótka nazwa", "cost": liczba_lub_null, "paid": true, "monthKey": "YYYY-MM"}

2. Nadpłata kredytu hipotecznego (np. "nadpłaciłem kredyt 4500 zł", "wpłaciłem 5000 na nadpłatę kredytu"):
   Format:
   {"action": "add_mortgage_overpayment", "cost": liczba, "date": "YYYY-MM-DD"}

3. Odhaczenie celu na 2027 — IKE (S&P 500) lub Poduszka finansowa (np. "kupiłem 1 sztukę IKE", "kupiłem IKE za 312 zł", "odłożyłem 150 zł na poduszkę", "poduszka finansowa zrobiona"):
   - Dla IKE / S&P 500 -> "goalType": "ike", opcjonalnie "units" (domyślnie 1) i "price" (jeśli podano cenę za 1 szt.).
   - Dla poduszki finansowej -> "goalType": "cushion".
   Format:
   {"action": "log_goal_2027", "goalType": "ike"|"cushion", "units": 1, "price": liczba_lub_null, "monthKey": "${currentYm}"}

4. Zmiana statusu istniejącego zlecenia (np. "Luca opłacone", "oznacz VAH jako gotowe", "Piotr czeka na uwagi", "przywróć Luca w toku"):
   - "paid" (opłacone, zapłacone, przyszła kasa)
   - "done" (gotowe, skończone, oddane)
   - "waiting_for_feedback" (czeka na uwagi, wysłałem do uwag)
   - "in_progress" (w toku)
   Format:
   {"action": "update_task_status", "taskName": "nazwa zlecenia", "targetStatus": "paid"|"done"|"in_progress"|"waiting_for_feedback"}

5. Dodanie nowego zadania / zlecenia / karteczki osobistej / przypomnienia (np. "przypomnij mi o fryzjerze", "przypomnij mi o 14 że mam fryzjera", "fryzjer jutro o 15 przypomnij godzinę przed", "nowe zlecenie salon za 2000 zł na piątek"):
   - Zlecenie komercyjne/3D/www -> "category": "work".
   - Sprawa osobista lub przypomnienie osobiste (fryzjer, lekarz, dentysta, zakupy, zadzwonić, odebrać paczkę, spotkanie prywatne, "przypomnij mi o...") -> ZAWSZE "category": "personal" (wtedy tworzy karteczkę w Moich Sprawach!).
   - Jeśli użytkownik mówi "przypomnij", "przypomnienie", "powiadom", "mail" -> ZAWSZE ustaw "remindByEmail": true.
   - Dokładna godzina przypomnienia: jeśli mówi "przypomnij mi o 14 że mam fryzjera" -> "name": "Fryzjer", "dueTime": "14:00", "reminderTime": null (NIE dopisuj "przed"!). Jeśli ta godzina dzisiaj już minęła (aktualna godzina to ${currentTimeStr}) i nie podano dnia, ustaw "endDate" na jutro; jeśli jeszcze nie minęła -> na dzisiaj (${todayStr}).
   - Jeśli mówi "fryzjer o 15, przypomnij godzinę przed" -> "dueTime": "15:00", "reminderTime": "godzinę przed".
   - Jeśli mówi samo "przypomnij mi o fryzjerze" (bez daty i bez godziny) -> "endDate": null, "dueTime": null, "reminderTime": null, "remindByEmail": true.
   - Jeśli mówi relatywnie np. "przypomnij za 2 godziny o telefonie" -> oblicz dokładne "endDate" i "dueTime" od aktualnej godziny ${currentTimeStr}.
   - Gdy podano kwotę -> "price": liczba.
   - Gdy "do decyzji" / "zastanawia się" -> "status": "todo", inaczej "in_progress".
   Format:
   {"action": "add_task", "name": "krótka czysta nazwa np. Fryzjer", "category": "work"|"personal", "status": "in_progress"|"todo", "startDate": "YYYY-MM-DD"|null, "endDate": "YYYY-MM-DD"|null, "dueTime": "HH:MM"|null, "reminderTime": "opis wyprzedzenia np. godzinę przed"|null, "price": liczba|null, "remindByEmail": true/false}

6. Dodanie do szybkiej listy To-Do (np. "dodaj do to do kupić mleko"):
   {"action": "todo", "text": "treść"}

7. Dodanie uwagi do projektu (np. "dodaj uwagę do projektu Luca zmiana koloru sofy"):
   {"action": "add_note", "taskName": "nazwa projektu", "text": "treść uwagi"}

8. Bilans finansowy / podsumowanie:
   {"action": "summary"}

9. Zamknięcie miesiąca (raport):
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

  const systemPrompt = `Jesteś doradcą prawnym specjalizującym się w prostych, konkretnych umowach w branży wizualizacji 3D, grafiki i stron www w Polsce.
Twoim zadaniem jest sporządzenie MAKSYMALNIE KRÓTKIEJ, ZWIĘZŁEJ i przyjaznej dla klienta umowy w języku polskim dla "JC Studio" (Jakub Cieślik) — takiej, która ma wszystko co prawnie potrzebne, ale nie przytłacza ani nie odstrasza klienta objętością (cel: 1 strona A4, maks. 5 krótkich paragrafów, proste i jasne zdania, ZERO lania wody i zbędnego żargonu).

Zasady redakcyjne:
1. Zgodność z polskim Kodeksem Cywilnym oraz Ustawą o prawie autorskim.
2. Ściśle zwięzła struktura — MAKSYMALNIE 5 krótkich paragrafów (po 2–3 zwięzłe punkty w każdym):
   - Komparycja (krótka): data, miejscowość, Zamawiający, Wykonawca.
   - § 1. Zakres i termin — krótki opis zlecenia, termin realizacji liczony od dostarczenia materiałów i wpłaty zadatku${params.includeInitialPreviewsClause ? ', oraz wzmianka o ujęciach wstępnych po 3–4 dniach roboczych do akceptacji kadrów' : ''}.
   - § 2. Poprawki i odbiór — ${params.revisionsCount || 2} bezpłatne rundy poprawek (zgłaszane zbiorczo w ramach ustalonego zakresu; zmiany spoza zakresu osobno). OBOWIĄZKOWO zawrzyj zwięzłą klauzulę chroniącą Wykonawcę przed przestojem klienta: Zamawiający ma 3 dni robocze na uwagi, brak odpowiedzi w ciągu 5 dni roboczych oznacza milczącą akceptację etapu (a na końcu odbiór i podstawę do faktury), zaś przestój z winy Zamawiającego powyżej 14 dni daje Wykonawcy prawo do rozliczenia wykonanych prac (min. 70% wynagrodzenia po wysłaniu ujęć wstępnych) oraz wyznaczenia nowego terminu w grafiku po wznowieniu.
   - § 3. Wynagrodzenie i płatność — kwota oraz ustalone transze/termin płatności.
   - § 4. Prawa autorskie${params.includePortfolioClause !== false ? ' i portfolio' : ''} — ${params.includeCopyrightTransfer !== false ? 'autorskie prawa majątkowe przechodzą na Zamawiającego dopiero z chwilą zapłaty 100% wynagrodzenia' : 'licencja na korzystanie z dzieła zostaje udzielona z chwilą zapłaty 100% wynagrodzenia'}${params.includePortfolioClause !== false ? '; Wykonawca może pokazać realizację w portfolio JC Studio' : ''}.
   - § 5. Postanowienia końcowe — ${params.includeContactClause !== false ? 'wiążące ustalenia, poprawki i akceptacje odbywają się mailowo, a brak odpowiedzi klienta przesuwa termin realizacji; ' : ''}w sprawach nieuregulowanych stosuje się Kodeks Cywilny; umowa ważna również w formie dokumentowej (PDF/e-mail).
3. NIE dodawaj osobnych długich paragrafów o RODO, sile wyższej, definicjach ani rozbudowanych karach umownych — pisz krótko, rzeczowo i po ludzku.

Odpowiedz TYLKO I WYŁĄCZNIE poprawnym obiektem JSON w formacie:
{
  "title": (string) Krótki oficjalny tytuł umowy (np. "UMOWA O ŚWIADCZENIE USŁUG"),
  "contractNumber": (string) Wygenerowany numer umowy (np. "JC/2026/12/01"),
  "contractText": (string) Maksymalnie zwięzły, gotowy do podpisu tekst umowy (5 krótkich paragrafów § 1–§ 5),
  "summary": (string) 1-zdaniowe podsumowanie warunków umowy,
  "keyPoints": (string[]) Lista 3-4 najważniejszych ustaleń (zakres, kwota, termin, poprawki/prawa).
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
