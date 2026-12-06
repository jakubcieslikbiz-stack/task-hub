import React, { useState, useEffect, useRef } from 'react';
import {
  executeAiCommand,
  speakText,
  type AiQueryTopic,
  type AiTargetStatus,
  type AiNavigateView,
} from '../lib/ai';
import {
  sendTaskReminderEmail,
  getStoredRecipientEmail,
  calculateReminderTimestamp,
  formatScheduledReminder,
} from '../lib/email';
import { triggerAiTaskAddedEffect } from '../lib/effects';
import {
  Mic,
  MicOff,
  Send,
  Sparkles,
  Loader2,
  Check,
  AlertCircle,
} from 'lucide-react';

interface AiAssistantBarProps {
  apiKey: string;
  onSaveApiKey?: (key: string) => void;
  onAddTask: (task: {
    name: string;
    category?: string;
    status?: 'todo' | 'in_progress' | 'done' | 'paid';
    price?: number;
    startDate?: string;
    endDate?: string;
    dueTime?: string;
    reminderTime?: string;
    remindByEmail?: boolean;
    emailReminderScheduledAt?: string;
    emailReminderSentAt?: string;
    emailReminderId?: string;
  }) => void;
  onAddTodo: (text: string) => void;
  onAddCost: (cost: { name: string; cost: number; type: 'business' | 'private' }) => void;
  onPayBill?: (bill: {
    billId?: string;
    name?: string;
    cost?: number;
    paid?: boolean;
    monthKey?: string;
  }) => { ok: boolean; label: string; amount: number; monthKey: string };
  onAddMortgageOverpayment?: (data: {
    amount: number;
    date?: string;
  }) => { ok: boolean; amount: number; billingMonth: string };
  onLogGoal2027?: (data: {
    goalType: 'ike' | 'cushion';
    units?: number;
    price?: number;
    monthKey?: string;
  }) => { ok: boolean; label: string; detail: string };
  onUpdateTaskStatus?: (data: {
    taskName: string;
    targetStatus: AiTargetStatus;
  }) => { ok: boolean; matchedTitle?: string };
  onUpdateTask?: (data: {
    taskName: string;
    price?: number;
    endDate?: string;
    dueTime?: string;
    reminderTime?: string;
    remindByEmail?: boolean;
  }) => Promise<{ ok: boolean; matchedTitle?: string; detail?: string }>;
  onDeleteTask?: (taskName: string) => { ok: boolean; matchedTitle?: string; wasPersonal?: boolean };
  onAddNoteToTask: (taskName: string, text: string) => boolean;
  onGetFinancialSummary: () => { income: number; paid: number; expenses: number; net: number };
  onQuery?: (topic: AiQueryTopic) => { text: string; spoken: string };
  onNavigate?: (view: AiNavigateView) => void;
  onOpenCloseMonth?: () => void;
}

export const AiAssistantBar: React.FC<AiAssistantBarProps> = ({
  apiKey,
  onAddTask,
  onAddTodo,
  onAddCost,
  onPayBill,
  onAddMortgageOverpayment,
  onLogGoal2027,
  onUpdateTaskStatus,
  onUpdateTask,
  onDeleteTask,
  onAddNoteToTask,
  onGetFinancialSummary,
  onQuery,
  onNavigate,
  onOpenCloseMonth,
}) => {
  const [inputText, setInputText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    return localStorage.getItem('taskhub_voice_enabled') !== 'false';
  });
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError?: boolean } | null>(null);

  const recognitionRef = useRef<any>(null);

  // Sync voice preference from Settings
  useEffect(() => {
    const handleVoiceChange = () => {
      setVoiceEnabled(localStorage.getItem('taskhub_voice_enabled') !== 'false');
    };
    window.addEventListener('taskhub_voice_changed', handleVoiceChange);
    return () => window.removeEventListener('taskhub_voice_changed', handleVoiceChange);
  }, []);

  // Initialize Speech Recognition
  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.lang = 'pl-PL';
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => setIsListening(true);
      recognition.onend = () => setIsListening(false);
      recognition.onerror = () => setIsListening(false);

      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript;
        if (transcript) {
          setInputText(transcript);
          handleExecute(transcript);
        }
      };

      recognitionRef.current = recognition;
    }
  }, [apiKey, voiceEnabled]);

  const toggleMic = () => {
    if (!recognitionRef.current) {
      alert('Rozpoznawanie mowy nie jest obsługiwane w tej przeglądarce.');
      return;
    }

    if (isListening) {
      recognitionRef.current.stop();
    } else {
      try {
        recognitionRef.current.start();
      } catch (err) {
        recognitionRef.current.stop();
      }
    }
  };

  const handleExecute = async (commandText: string) => {
    if (!commandText.trim()) return;

    if (!apiKey.trim()) {
      setStatusMessage({ text: 'Podaj swój klucz OpenAI API w zakładce Ustawienia ⚙', isError: true });
      speakText('Brak klucza API. Uzupełnij go w zakładce Ustawienia.', voiceEnabled);
      return;
    }

    setIsLoading(true);
    setStatusMessage({ text: 'Asystent AI przetwarza polecenie...' });

    try {
      const result = await executeAiCommand(commandText.trim(), apiKey.trim());

      switch (result.action) {
        case 'add_task': {
          const wantsEmail =
            Boolean(result.remindByEmail) ||
            Boolean(result.reminderTime) ||
            /przypomnij|powiadom|mail|e-mail|poczt/i.test(commandText);

          const taskCategory = result.category || (result.price ? 'work' : 'personal');
          const categoryDesc = taskCategory === 'personal' ? 'karteczkę' : 'zlecenie';
          const timeDesc = result.dueTime ? ` na godz. ${result.dueTime}` : '';
          const dateDesc = result.endDate ? ` na ${result.endDate}` : '';
          const reminderDesc = result.reminderTime ? ` (${result.reminderTime})` : '';

          let scheduledAtIso: string | undefined = undefined;
          let scheduledTimeLabel: string | undefined = undefined;
          let emailReminderId: string | undefined = undefined;
          let resolvedEndDate = result.endDate;

          if (wantsEmail) {
            const reminderDate = calculateReminderTimestamp({
              dueDate: result.endDate || result.startDate,
              dueTime: result.dueTime,
              reminderTime: result.reminderTime,
              notes: commandText,
            });

            if (reminderDate && reminderDate.getTime() > Date.now()) {
              scheduledAtIso = reminderDate.toISOString();
              scheduledTimeLabel = formatScheduledReminder(reminderDate);
              if (!resolvedEndDate) {
                const y = reminderDate.getFullYear();
                const m = String(reminderDate.getMonth() + 1).padStart(2, '0');
                const d = String(reminderDate.getDate()).padStart(2, '0');
                resolvedEndDate = `${y}-${m}-${d}`;
              }

              // Zaplanuj w Resend na dokładną godzinę
              const emailRes = await sendTaskReminderEmail({
                title: result.name || 'Nowe zadanie',
                dueDate: resolvedEndDate,
                dueTime: result.dueTime,
                reminderTime: result.reminderTime,
                scheduledAt: scheduledAtIso,
                price: result.price,
                priority: 'high',
                category: taskCategory,
                notes: `Termin: ${resolvedEndDate || 'dzisiaj'}${timeDesc}${reminderDesc}`,
              });
              if (emailRes.success) {
                emailReminderId = emailRes.id;
              }
            } else {
              // Wyślij natychmiast jeśli brak przyszłej godziny lub termin już minął
              const emailRes = await sendTaskReminderEmail({
                title: result.name || 'Nowe zadanie',
                dueDate: resolvedEndDate,
                dueTime: result.dueTime,
                reminderTime: result.reminderTime,
                forceImmediate: true,
                price: result.price,
                priority: 'high',
                category: taskCategory,
                notes: `Termin: ${resolvedEndDate || 'dzisiaj'}${timeDesc}${reminderDesc}`,
              });
              if (emailRes.success) {
                emailReminderId = emailRes.id;
              }
            }
          }

          const isDecisionTask =
            /decyzj|zastanawia|oczekuj.*na decyzj|do decyzji/i.test(commandText) ||
            /decyzj|zastanawia|oczekuj.*na decyzj|do decyzji/i.test(result.name || '');

          onAddTask({
            name: result.name || 'Nowe zadanie',
            category: taskCategory,
            status: isDecisionTask ? 'todo' : 'in_progress',
            price: result.price,
            startDate: result.startDate,
            endDate: resolvedEndDate,
            dueTime: result.dueTime,
            reminderTime: result.reminderTime,
            remindByEmail: wantsEmail,
            emailReminderScheduledAt: scheduledAtIso,
            emailReminderSentAt: scheduledAtIso ? undefined : (wantsEmail ? new Date().toISOString() : undefined),
            emailReminderId,
          });

          triggerAiTaskAddedEffect();

          if (wantsEmail && scheduledTimeLabel) {
            const reply = `Dodałam ${categoryDesc}: "${result.name}"${dateDesc}${timeDesc} i zaplanowałam przypomnienie e-mail na ${scheduledTimeLabel}!`;
            speakText(reply, voiceEnabled);
            setStatusMessage({
              text: `✓ ${reply} (✉️ e-mail przyjdzie o ${scheduledTimeLabel})`,
            });
          } else if (wantsEmail) {
            const reply = `Dodałam ${categoryDesc}: "${result.name}"${dateDesc}${timeDesc} i wysłałam przypomnienie e-mail!`;
            speakText(reply, voiceEnabled);
            setStatusMessage({
              text: `✓ ${reply} (✉️ wysłano na ${getStoredRecipientEmail()})`,
            });
          } else {
            const reply = `Dodałam ${categoryDesc}: "${result.name}"${result.price ? ` za ${result.price} zł` : ''}${dateDesc}${timeDesc}.`;
            speakText(reply, voiceEnabled);
            setStatusMessage({ text: `✓ ${reply}` });
          }
          break;
        }

        case 'todo': {
          if (result.text) {
            onAddTodo(result.text);
            const reply = `Dodałam "${result.text}" do Twojej listy To-Do.`;
            speakText(reply, voiceEnabled);
            setStatusMessage({ text: `✓ ${reply}` });
          }
          break;
        }

        case 'pay_bill': {
          if (onPayBill) {
            const isPaid = result.paid !== false;
            const res = onPayBill({
              billId: result.billId,
              name: result.name,
              cost: typeof result.cost === 'number' ? result.cost : undefined,
              paid: isPaid,
              monthKey: result.monthKey,
            });
            const amtStr = res.amount > 0 ? ` — ${res.amount.toLocaleString('pl-PL')} zł` : '';
            const statusStr = isPaid ? 'opłacone' : 'cofnięto opłacenie';
            const reply = `Zapisano opłatę: ${res.label}${amtStr} (${statusStr}).`;
            speakText(reply, voiceEnabled);
            setStatusMessage({ text: `✓ ${reply}` });
          }
          break;
        }

        case 'add_mortgage_overpayment': {
          if (onAddMortgageOverpayment && typeof result.cost === 'number' && result.cost > 0) {
            const res = onAddMortgageOverpayment({
              amount: result.cost,
              date: result.date,
            });
            if (res.ok) {
              const reply = `Zaksięgowano nadpłatę kredytu: ${res.amount.toLocaleString('pl-PL')} zł (miesiąc ${res.billingMonth}).`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            }
          }
          break;
        }

        case 'log_goal_2027': {
          if (onLogGoal2027 && result.goalType) {
            const res = onLogGoal2027({
              goalType: result.goalType,
              units: typeof result.units === 'number' ? result.units : undefined,
              price: typeof result.price === 'number' ? result.price : undefined,
              monthKey: result.monthKey,
            });
            if (res.ok) {
              const reply = `Cel 2027 — ${res.label}: ${res.detail}.`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            }
          }
          break;
        }

        case 'update_task_status': {
          if (onUpdateTaskStatus && result.taskName && result.targetStatus) {
            const res = onUpdateTaskStatus({
              taskName: result.taskName,
              targetStatus: result.targetStatus,
            });
            if (res.ok && res.matchedTitle) {
              const statusPl: Record<string, string> = {
                paid: 'opłacone',
                unpaid: 'nieopłacone',
                done: 'gotowe',
                in_progress: 'w toku',
                todo: 'do decyzji',
                waiting_for_feedback: 'czeka na uwagi',
              };
              const reply = `Oznaczono "${res.matchedTitle}" jako ${statusPl[result.targetStatus] || result.targetStatus}.`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            } else {
              const reply = `Nie znaleziono zadania pasującego do "${result.taskName}".`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: reply, isError: true });
            }
          }
          break;
        }

        case 'update_task': {
          if (onUpdateTask && result.taskName) {
            const res = await onUpdateTask({
              taskName: result.taskName,
              price: typeof result.price === 'number' ? result.price : undefined,
              endDate: result.endDate || undefined,
              dueTime: result.dueTime || undefined,
              reminderTime: result.reminderTime,
              remindByEmail: result.remindByEmail,
            });
            if (res.ok && res.matchedTitle) {
              const reply = `Zaktualizowano "${res.matchedTitle}" (${res.detail || 'zapisano'}).`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            } else {
              const reply = `Nie znaleziono zadania pasującego do "${result.taskName}".`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: reply, isError: true });
            }
          }
          break;
        }

        case 'delete_task': {
          if (onDeleteTask && result.taskName) {
            const res = onDeleteTask(result.taskName);
            if (res.ok && res.matchedTitle) {
              const what = res.wasPersonal ? 'karteczkę' : 'zadanie';
              const reply = `Usunięto ${what} "${res.matchedTitle}".`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            } else {
              const reply = `Nie znaleziono zadania pasującego do "${result.taskName}".`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: reply, isError: true });
            }
          }
          break;
        }

        case 'add_cost': {
          if (result.name && result.cost !== undefined) {
            if (onPayBill) {
              const res = onPayBill({ name: result.name, cost: result.cost, paid: true });
              const reply = `Zapisano koszt: ${res.label} — ${res.amount.toLocaleString('pl-PL')} zł.`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            } else {
              onAddCost({
                name: result.name,
                cost: result.cost,
                type: result.type || 'business',
              });
              const typePl = result.type === 'business' ? 'firmowy' : 'prywatny';
              const reply = `Dodałam koszt ${typePl}: "${result.name}" (${result.cost} zł).`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            }
          }
          break;
        }

        case 'add_note': {
          if (result.taskName && result.text) {
            const found = onAddNoteToTask(result.taskName, result.text);
            if (found) {
              const reply = `Dodałam uwagę do projektu "${result.taskName}".`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: `✓ ${reply}` });
            } else {
              const reply = `Nie znalazłam projektu pasującego do "${result.taskName}".`;
              speakText(reply, voiceEnabled);
              setStatusMessage({ text: reply, isError: true });
            }
          }
          break;
        }

        case 'query':
        case 'summary': {
          if (onQuery) {
            const res = onQuery(result.action === 'query' && result.topic ? result.topic : 'summary');
            speakText(res.spoken, voiceEnabled);
            setStatusMessage({ text: res.text });
          } else {
            const s = onGetFinancialSummary();
            const reply = `Przychód w tym miesiącu to ${s.income.toFixed(0)} zł, opłacono ${s.paid.toFixed(0)} zł. Koszty to ${s.expenses.toFixed(0)} zł. Dochód na czysto wynosi ${s.net.toFixed(0)} zł.`;
            speakText(reply, voiceEnabled);
            setStatusMessage({
              text: `📊 Przychód: ${s.income} zł | Opłacono: ${s.paid} zł | Koszty: ${s.expenses} zł | Na czysto: ${s.net} zł`,
            });
          }
          break;
        }

        case 'navigate': {
          if (onNavigate && result.view) {
            const viewNames: Record<string, string> = {
              today: 'Mój Dzień',
              all: 'Zlecenia',
              personal: 'Moje Sprawy',
              finances: 'Finanse',
              mortgage: 'Kredyt hipoteczny',
              timeline: 'Timeline',
              pomodoro: 'Stoper',
              offers: 'Oferty',
              portfolio_manager: 'Portfolio',
              settings: 'Ustawienia',
            };
            onNavigate(result.view);
            const label = viewNames[result.view] || result.view;
            const reply = `Otwieram zakładkę ${label}.`;
            speakText(reply, voiceEnabled);
            setStatusMessage({ text: `✓ ${reply}` });
          }
          break;
        }

        case 'end_month': {
          if (onOpenCloseMonth) {
            onOpenCloseMonth();
            const reply = 'Otwieram podsumowanie do zamknięcia miesiąca.';
            speakText(reply, voiceEnabled);
            setStatusMessage({ text: `✓ ${reply}` });
          }
          break;
        }

        case 'unknown': {
          const reply = result.text || 'Nie zrozumiałam polecenia. Spróbuj inaczej, np. "zapłaciłem 250 zł za prąd" albo "przypomnij mi o 14 o fryzjerze".';
          speakText(reply, voiceEnabled);
          setStatusMessage({ text: reply, isError: true });
          break;
        }

        default:
          setStatusMessage({ text: 'Wykonano komendę.', isError: false });
      }

      setInputText('');
    } catch (err: any) {
      const errMsg = err?.message || 'Błąd wykonania komendy AI';
      speakText('Wystąpił problem z wykonaniem komendy.', voiceEnabled);
      setStatusMessage({ text: errMsg, isError: true });
    } finally {
      setIsLoading(false);
      setTimeout(() => {
        setStatusMessage(null);
      }, 6000);
    }
  };

  return (
    <div className="mb-4 sm:mb-6 relative">
      {/* Main AI Bar - single sleek row on mobile & desktop */}
      <div className="glass-panel border border-[#2b211a] rounded-2xl sm:rounded-3xl p-1.5 sm:p-2.5 shadow-xl flex items-center gap-1.5 sm:gap-3">
        {/* Left AI Badge */}
        <div className="flex items-center gap-2 pl-1 sm:pl-1.5 flex-shrink-0">
          <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#251b14] border border-[#382b20] flex items-center justify-center text-[#d99b5a] shadow-inner">
            <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
          <span className="text-xs font-medium text-[#f5ede4] hidden lg:inline whitespace-nowrap">
            Asystent JC Studio
          </span>
        </div>

        {/* Text Input + Mic Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleExecute(inputText);
          }}
          className="flex-1 flex items-center gap-1.5 sm:gap-2 min-w-0"
        >
          <div className="relative flex-1 min-w-0">
            <input
              type="text"
              placeholder="Polecenie AI: np. Dodaj fryzjer za tydzień..."
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isLoading}
              className="w-full pl-3 pr-8 sm:pl-4 sm:pr-9 py-2 sm:py-2.5 rounded-xl sm:rounded-2xl glass-input text-xs sm:text-sm placeholder-[#7a6b5e] transition-all"
            />

            {/* Mic Button */}
            <button
              type="button"
              onClick={toggleMic}
              className={`absolute right-1 sm:right-1.5 top-1/2 -translate-y-1/2 p-1 sm:p-1.5 rounded-lg transition-all ${
                isListening
                  ? 'bg-[#e07a68] text-white animate-pulse'
                  : 'text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14]'
              }`}
              title={isListening ? 'Słucham... kliknij aby zatrzymać' : 'Naciśnij i mów do mikrofonu'}
            >
              {isListening ? (
                <Mic className="w-3.5 h-3.5 text-white" />
              ) : (
                <MicOff className="w-3.5 h-3.5 text-[#9e8f82]" />
              )}
            </button>
          </div>

          {/* Send Button */}
          <button
            type="submit"
            disabled={isLoading || !inputText.trim()}
            className="p-2 sm:px-4 sm:py-2.5 rounded-xl sm:rounded-full bg-[#f5ede4] hover:bg-white disabled:opacity-40 text-[#120e0a] text-xs font-semibold shadow-md flex items-center justify-center gap-1.5 transition-all active:scale-95 flex-shrink-0"
            title="Wyślij polecenie"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin text-[#120e0a]" />
            ) : (
              <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#120e0a]" />
            )}
            <span className="hidden md:inline">Wyślij</span>
          </button>
        </form>
      </div>

      {/* Status Toast / Result Banner */}
      {statusMessage && (
        <div
          className={`mt-2 p-3 rounded-xl border text-xs flex items-center gap-2 animate-in fade-in duration-200 ${
            statusMessage.isError
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          }`}
        >
          {statusMessage.isError ? (
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
          ) : (
            <Check className="w-4 h-4 flex-shrink-0 text-emerald-400" />
          )}
          <span className="flex-1">{statusMessage.text}</span>
        </div>
      )}
    </div>
  );
};
