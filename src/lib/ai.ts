import type { Priority, Status, TaskRecurrence } from '../types';

export type AiBillId =
  | 'rent'
  | 'electricity'
  | 'accounting'
  | 'mortgage_installment'
  | 'mortgage_overpayment'
  | 'taxes_zus'
  | 'custom';

export type AiQueryTopic = 'summary' | 'today' | 'bills' | 'goals' | 'mortgage';

export type AiTargetStatus =
  | 'paid'
  | 'unpaid'
  | 'done'
  | 'in_progress'
  | 'todo'
  | 'waiting_for_feedback';

export type AiNavigateView =
  | 'today'
  | 'all'
  | 'personal'
  | 'finances'
  | 'mortgage'
  | 'timeline'
  | 'pomodoro'
  | 'offers'
  | 'portfolio_manager'
  | 'settings';

export interface AiCommandResult {
  action:
    | 'add_task'
    | 'todo'
    | 'add_cost'
    | 'pay_bill'
    | 'add_mortgage_overpayment'
    | 'log_goal_2027'
    | 'update_task_status'
    | 'update_task'
    | 'delete_task'
    | 'add_note'
    | 'query'
    | 'navigate'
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
  targetStatus?: AiTargetStatus;
  taskName?: string;
  topic?: AiQueryTopic;
  view?: AiNavigateView;
  text?: string;
  remindByEmail?: boolean;
  recurrence?: TaskRecurrence | null;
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

export async function executeAiCommands(
  rawText: string,
  apiKey: string
): Promise<AiCommandResult[]> {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const currentYm = todayStr.slice(0, 7);
  const dayName = now.toLocaleDateString('pl-PL', { weekday: 'long' });

  const systemPrompt = `Jesteś asystentem głosowym i tekstowym ekosystemu JC Studio (zlecenia 3D, karteczki osobiste, rachunki/koszty, kredyt hipoteczny, cele na 2027, powiadomienia e-mail).
Dzisiejsza data: ${todayStr} (${dayName}), aktualna godzina: ${currentTimeStr}, bieżący miesiąc: ${currentYm}.
Zwróć TYLKO I WYŁĄCZNIE poprawny JSON w formacie: {"actions": [ ... ]} (bez markdownu ani dodatkowego tekstu).
WAŻNE — WIELOPOLECENIA: Jeśli użytkownik łączy kilka poleceń w jednym zdaniu (np. "zapłaciłem 250 za prąd, kupiłem IKE za 312 i przypomnij mi jutro o 10 o dentyście"), zwróć WSZYSTKIE akcje po kolei w tablicy "actions"! Przy pojedynczym poleceniu zwróć tablicę z 1 elementem.

Dozwolone akcje (elementy tablicy "actions"):
1. "pay_bill" — opłacenie / wpisanie rachunku lub kosztu albo cofnięcie opłaty ("zapłaciłem 250 zł za prąd", "czynsz opłacony", "podatki i ZUS 1850 zł", "księgowość zapłacona", "rata kredytu opłacona", "wydałem 120 zł na internet", "cofnij opłacenie prądu" -> paid:false):
   billId: "electricity" (prąd/energia/Tauron), "rent" (czynsz/mieszkanie), "accounting" (księgowość), "taxes_zus" (podatki/ZUS/PIT/VAT/skarbówka), "mortgage_installment" (rata kredytu), "mortgage_overpayment" (dyspozycja nadpłaty bez kwoty), "custom" (inny koszt np. internet/paliwo/software).
   UWAGA: Jeśli użytkownik mówi o NADPŁACIE kredytu z kwotą ("nadpłaciłem kredyt 5000", "wpłaciłem 4500 na kredyt", "dyspozycja 5000"), użyj akcji #2 "add_mortgage_overpayment"!
   Format: {"action":"pay_bill","billId":"...","name":"krótka nazwa","cost":liczba|null,"paid":true|false,"monthKey":"YYYY-MM"}

2. "add_mortgage_overpayment" — nadpłata kredytu hipotecznego ("nadpłaciłem kredyt 4500 zł", "wpłaciłem 5000 na nadpłatę", "dyspozycja 5000 zł"):
   Format: {"action":"add_mortgage_overpayment","cost":liczba,"date":"YYYY-MM-DD"}

3. "log_goal_2027" — cele na 2027: IKE (S&P 500) lub Poduszka finansowa ("kupiłem 1 jednostkę IKE / SP500", "wpłaciłem na IKE 312 zł", "wrzuciłem w SP500", "wpłaciłem / odłożyłem na poduszkę finansową", "poduszka zrobiona"):
   - IKE / S&P 500 / ETF -> "goalType":"ike", "units":liczba (domyślnie 1), "price":cena_za_1_szt_lub_null
   - Poduszka finansowa -> "goalType":"cushion"
   Format: {"action":"log_goal_2027","goalType":"ike"|"cushion","units":1,"price":liczba|null,"monthKey":"${currentYm}"}

4. "update_task_status" — zmiana statusu istniejącego zlecenia lub karteczki ("Luca opłacone", "przyszła kasa od VAH", "cofnij opłacenie Luca", "oznacz fryzjera jako zrobione", "Piotr gotowe", "Piotr czeka na uwagi", "przenieś Luca do decyzji", "przywróć VAH w toku"):
   targetStatus: "paid" (opłacone/zapłacone/przyszła kasa), "unpaid" (nieopłacone/cofnij opłacenie), "done" (gotowe/zrobione/odhacz), "waiting_for_feedback" (czeka na uwagi/wysłałem do uwag), "todo" (do decyzji), "in_progress" (w toku).
   Format: {"action":"update_task_status","taskName":"nazwa","targetStatus":"paid"|"unpaid"|"done"|"in_progress"|"todo"|"waiting_for_feedback"}

5. "update_task" — edycja istniejącego zlecenia lub karteczki ("zmień cenę Luca na 4500 zł", "przełóż fryzjera na jutro na 16", "zmień termin VAH na piątek"):
   Format: {"action":"update_task","taskName":"nazwa","price":liczba|null,"endDate":"YYYY-MM-DD"|null,"dueTime":"HH:MM"|null,"reminderTime":string|null,"remindByEmail":true|false|null}

6. "delete_task" — usunięcie karteczki, zlecenia lub anulowanie przypomnienia ("usuń karteczkę fryzjer", "skasuj przypomnienie o fryzjerze", "usuń zadanie X"):
   Format: {"action":"delete_task","taskName":"nazwa"}

7. "add_task" — nowe zlecenie, karteczka osobista lub przypomnienie ("dodaj zlecenie salon za 2000 zł na piątek", "przypomnij mi o fryzjerze", "przypomnij mi o 14 że mam fryzjera", "przypominaj mi co piątek o 17 o backupie", "co miesiąc 1. przypomnij o przeglądzie", "codziennie o 9 przypomnij o witaminach"):
   - Zlecenie komercyjne/3D/wizualizacja/www/klient -> "category":"work".
   - Sprawa prywatna lub przypomnienie osobiste (fryzjer, lekarz, dentysta, zakupy, zadzwonić, odebrać paczkę, "przypomnij mi o...", cykliczne przypomnienie) -> ZAWSZE "category":"personal" (karteczka w Moich Sprawach).
   - Cykliczność ("codziennie", "co dzień" -> "recurrence":"daily"; "co tydzień", "co piątek/poniedziałek/..." -> "recurrence":"weekly" + ustaw "endDate" na najbliższy taki dzień tygodnia; "co miesiąc", "co 1. dnia miesiąca" -> "recurrence":"monthly" + najbliższa data; jednorazowe -> "recurrence":null).
   - Słowa "przypomnij", "przypominaj", "przypomnienie", "powiadom", "mail" -> ZAWSZE "remindByEmail":true.
   - Dokładna godzina ("przypomnij mi o 14 że mam fryzjera") -> "name":"Fryzjer","dueTime":"14:00","reminderTime":null. Jeśli godzina dzisiaj minęła (teraz ${currentTimeStr}) i nie podano dnia -> "endDate" na jutro, inaczej na dzisiaj (${todayStr}).
   - Wyprzedzenie ("o 15, przypomnij godzinę przed") -> "dueTime":"15:00","reminderTime":"godzinę przed".
   - Bez daty i godziny ("przypomnij mi o fryzjerze") -> "endDate":null,"dueTime":null,"reminderTime":null,"remindByEmail":true.
   - Relatywnie ("za 2 godziny", "za 30 minut") -> wylicz dokładne "endDate" i "dueTime" od ${currentTimeStr}.
   - Gdy "do decyzji" / "zastanawia się" -> "status":"todo", inaczej "in_progress".
   Format: {"action":"add_task","name":"krótka czysta nazwa","category":"work"|"personal","status":"in_progress"|"todo","startDate":"YYYY-MM-DD"|null,"endDate":"YYYY-MM-DD"|null,"dueTime":"HH:MM"|null,"reminderTime":string|null,"recurrence":"daily"|"weekly"|"monthly"|null,"price":liczba|null,"remindByEmail":true|false}

8. "todo" — szybka pozycja listy To-Do ("dodaj do to-do kupić mleko"):
   Format: {"action":"todo","text":"treść"}

9. "add_note" — uwaga do projektu ("dodaj uwagę do Luca zmiana koloru sofy"):
   Format: {"action":"add_note","taskName":"nazwa","text":"treść uwagi"}

10. "query" — pytanie o aktualny stan w aplikacji:
   - "summary" (bilans, ile zarobiłem, przychód, koszty w tym miesiącu)
   - "today" (co mam dzisiaj, jakie mam zadania/karteczki)
   - "bills" (jakie rachunki zostały do zapłaty w tym miesiącu)
   - "goals" (jak idą cele na 2027, ile mam na IKE / poduszce / średnia nadpłat / roczny przychód)
   - "mortgage" (ile zostało kredytu hipotecznego)
   Format: {"action":"query","topic":"summary"|"today"|"bills"|"goals"|"mortgage"}

11. "navigate" — przejście do zakładki ("otwórz finanse", "pokaż moje sprawy", "przejdź do kredytu", "otwórz zlecenia", "otwórz ustawienia", "pokaż harmonogram"):
   view: "today"|"all"|"personal"|"finances"|"mortgage"|"timeline"|"pomodoro"|"offers"|"portfolio_manager"|"settings"
   Format: {"action":"navigate","view":"..."}

12. "end_month" — zamknięcie miesiąca / raport miesięczny ("zamknij miesiąc", "podsumuj i zamknij miesiąc"):
   Format: {"action":"end_month"}

13. "unknown" — tylko jeśli polecenie nie pasuje do żadnej z powyższych:
   Format: {"action":"unknown","text":"krótka podpowiedź po polsku"}`;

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

  const parsed = JSON.parse(content);
  if (Array.isArray(parsed?.actions) && parsed.actions.length > 0) {
    return parsed.actions as AiCommandResult[];
  }
  if (parsed && typeof parsed.action === 'string') {
    return [parsed as AiCommandResult];
  }
  return [{ action: 'unknown', text: 'Nie rozpoznano polecenia.' }];
}

export async function executeAiCommand(
  rawText: string,
  apiKey: string
): Promise<AiCommandResult> {
  const list = await executeAiCommands(rawText, apiKey);
  return list[0] || { action: 'unknown' };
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
