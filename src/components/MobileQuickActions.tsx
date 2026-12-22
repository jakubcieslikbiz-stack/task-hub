import React, { useState, useRef, useEffect } from 'react';
import type { ViewMode, TaskRecurrence } from '../types';
import {
  Menu,
  Plus,
  Mic,
  Loader2,
  Calendar,
  CheckSquare,
  Timer,
  Clock,
  DollarSign,
  MailCheck,
  Image as ImageIcon,
  DraftingCompass,
  Globe,
  Sparkles,
  User,
  Users,
  Settings,
  Bell,
  Landmark,
  Eye,
  EyeOff,
  X,
} from 'lucide-react';
import { usePrivacyMode } from '../context/PrivacyContext';
import {
  executeAiCommands,
  speakText,
  type AiCommandResult,
  type AiQueryTopic,
  type AiTargetStatus,
} from '../lib/ai';
import {
  sendTaskReminderEmail,
  calculateReminderTimestamp,
  formatScheduledReminder,
} from '../lib/email';
import { triggerAiTaskAddedEffect } from '../lib/effects';

interface MobileQuickActionsProps {
  currentView: ViewMode;
  onOpenMobileMenu: () => void;
  onSelectView: (view: ViewMode) => void;
  onQuickAdd: () => void;
  apiKey: string;
  onAddTask: (task: {
    name: string;
    category?: string;
    price?: number;
    startDate?: string;
    endDate?: string;
    dueTime?: string;
    reminderTime?: string;
    remindByEmail?: boolean;
    recurrence?: TaskRecurrence;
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
  onQuery?: (topic: AiQueryTopic) => { text: string; spoken: string };
  onOpenCloseMonth?: () => void;
  autoStartVoice?: boolean;
  onAutoStartVoiceConsumed?: () => void;
}

interface RadialNavItem {
  id: ViewMode;
  label: string;
  shortLabel: string;
  ring: 'outer' | 'inner';
  accent?: string;
  icon: React.ReactNode;
}

const RADIAL_NAV_ITEMS: RadialNavItem[] = [
  // Outer arc (7 core daily views)
  { id: 'today', label: 'Mój Dzień', shortLabel: 'Dzień', ring: 'outer', icon: <Calendar className="w-4 h-4" /> },
  { id: 'all', label: 'Zlecenia & Projekty', shortLabel: 'Zlecenia', ring: 'outer', icon: <CheckSquare className="w-4 h-4" /> },
  { id: 'personal', label: 'Moje Sprawy', shortLabel: 'Sprawy', ring: 'outer', accent: 'text-[#7ec29a]', icon: <User className="w-4 h-4" /> },
  { id: 'finances', label: 'Finanse & Koszty', shortLabel: 'Finanse', ring: 'outer', accent: 'text-[#7ec29a]', icon: <DollarSign className="w-4 h-4" /> },
  { id: 'mortgage', label: 'Kredyt Mieszkaniowy', shortLabel: 'Kredyt', ring: 'outer', accent: 'text-[#d99b5a]', icon: <Landmark className="w-4 h-4" /> },
  { id: 'clients', label: 'Baza Klientów', shortLabel: 'Klienci', ring: 'outer', accent: 'text-[#7ec29a]', icon: <Users className="w-4 h-4" /> },
  { id: 'pomodoro', label: 'Stoper Sesji 1h', shortLabel: 'Stoper', ring: 'outer', icon: <Timer className="w-4 h-4" /> },
  // Inner arc (5 tools & settings — Harmonogram Powiadomień moved into Settings)
  { id: 'offers', label: 'Oferty & Umowy AI', shortLabel: 'Oferty', ring: 'inner', accent: 'text-[#d99b5a]', icon: <MailCheck className="w-3.5 h-3.5" /> },
  { id: 'converter', label: 'Konwerter Grafiki', shortLabel: 'Grafika', ring: 'inner', icon: <ImageIcon className="w-3.5 h-3.5" /> },
  { id: 'dwg_converter', label: 'Konwerter DWG → PDF', shortLabel: 'DWG', ring: 'inner', accent: 'text-[#d99b5a]', icon: <DraftingCompass className="w-3.5 h-3.5" /> },
  { id: 'portfolio_manager', label: 'Portfolio Klienta', shortLabel: 'Portfolio', ring: 'inner', icon: <Globe className="w-3.5 h-3.5" /> },
  { id: 'settings', label: 'Ustawienia', shortLabel: 'Opcje', ring: 'inner', accent: 'text-[#d99b5a]', icon: <Settings className="w-3.5 h-3.5" /> },
];

const VIEW_ICONS: Record<ViewMode, React.ReactNode> = {
  today: <Calendar className="w-4 h-4" />,
  all: <CheckSquare className="w-4 h-4" />,
  personal: <User className="w-4 h-4 text-[#7ec29a]" />,
  reminders: <Bell className="w-4 h-4 text-[#d99b5a]" />,
  pomodoro: <Timer className="w-4 h-4" />,
  timeline: <Clock className="w-4 h-4" />,
  finances: <DollarSign className="w-4 h-4 text-[#7ec29a]" />,
  clients: <Users className="w-4 h-4 text-[#7ec29a]" />,
  mortgage: <Landmark className="w-4 h-4 text-[#d99b5a]" />,
  offers: <MailCheck className="w-4 h-4 text-[#d99b5a]" />,
  converter: <ImageIcon className="w-4 h-4" />,
  dwg_converter: <DraftingCompass className="w-4 h-4 text-[#d99b5a]" />,
  portfolio_manager: <Globe className="w-4 h-4" />,
  settings: <Settings className="w-4 h-4 text-[#d99b5a]" />,
};

export const MobileQuickActions: React.FC<MobileQuickActionsProps> = ({
  currentView,
  onOpenMobileMenu,
  onSelectView,
  onQuickAdd,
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
  onQuery,
  onOpenCloseMonth,
  autoStartVoice,
  onAutoStartVoiceConsumed,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [voiceShortcutReady, setVoiceShortcutReady] = useState(false);
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();

  // Radial semi-circle navigation wheel (press & hold Menu button -> slide -> release)
  const [isRadialOpen, setIsRadialOpen] = useState(false);
  const [hoveredRadialView, setHoveredRadialView] = useState<ViewMode | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const radialOpenedViaHoldRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const hasDraggedWhileRadialRef = useRef(false);
  const hoveredRadialRef = useRef<ViewMode | null>(null);
  const isRadialOpenRef = useRef(false);
  const wheelCenterRef = useRef<HTMLDivElement | null>(null);

  // Prevent background page scroll on mobile while sliding over the radial semi-circle
  useEffect(() => {
    if (!isRadialOpen) return;
    const preventScroll = (e: TouchEvent) => {
      e.preventDefault();
    };
    window.addEventListener('touchmove', preventScroll, { passive: false });
    return () => {
      window.removeEventListener('touchmove', preventScroll);
    };
  }, [isRadialOpen]);

  // Compute polar coordinates for both rings relative to bottom-center of wheel
  const getRadialNodeOffsets = () => {
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390;
    const scale = Math.min(1, (viewportW - 24) / 348);
    const outerRadius = 144 * scale;
    const innerRadius = 83 * scale;

    const outerItems = RADIAL_NAV_ITEMS.filter((i) => i.ring === 'outer');
    const innerItems = RADIAL_NAV_ITEMS.filter((i) => i.ring === 'inner');

    const mapRing = (items: RadialNavItem[], radius: number, startDeg: number, endDeg: number) =>
      items.map((item, idx) => {
        const t = items.length > 1 ? idx / (items.length - 1) : 0.5;
        const deg = startDeg + t * (endDeg - startDeg);
        const rad = (deg * Math.PI) / 180;
        return {
          item,
          dx: Math.cos(rad) * radius,
          dy: Math.sin(rad) * radius, // negative = upwards
        };
      });

    return {
      scale,
      outerRadius,
      innerRadius,
      nodes: [
        ...mapRing(outerItems, outerRadius, -166, -14),
        ...mapRing(innerItems, innerRadius, -158, -22),
      ],
    };
  };

  const findNearestRadialItem = (clientX: number, clientY: number): ViewMode | null => {
    const wheelEl = wheelCenterRef.current;
    if (!wheelEl) return null;
    const rect = wheelEl.getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = rect.bottom - 18;

    const { nodes, scale } = getRadialNodeOffsets();
    let bestId: ViewMode | null = null;
    let bestDist = Infinity;
    const maxHitDist = 44 * Math.max(0.85, scale);

    for (const n of nodes) {
      const nx = originX + n.dx;
      const ny = originY + n.dy;
      const d = Math.hypot(clientX - nx, clientY - ny);
      if (d < bestDist) {
        bestDist = d;
        bestId = n.item.id;
      }
    }

    return bestDist <= maxHitDist ? bestId : null;
  };

  useEffect(() => {
    isRadialOpenRef.current = isRadialOpen;
  }, [isRadialOpen]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!isRadialOpenRef.current && pointerStartRef.current) {
        const moved = Math.hypot(
          e.clientX - pointerStartRef.current.x,
          e.clientY - pointerStartRef.current.y
        );
        // Cancel pending hold if user swiped away before hold triggered
        if (moved > 18 && holdTimerRef.current !== null) {
          window.clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        return;
      }

      if (!isRadialOpenRef.current || !radialOpenedViaHoldRef.current) return;

      if (pointerStartRef.current) {
        const distFromStart = Math.hypot(
          e.clientX - pointerStartRef.current.x,
          e.clientY - pointerStartRef.current.y
        );
        if (distFromStart > 16) {
          hasDraggedWhileRadialRef.current = true;
        }
      }

      const nearest = findNearestRadialItem(e.clientX, e.clientY);
      if (nearest !== hoveredRadialRef.current) {
        hoveredRadialRef.current = nearest;
        setHoveredRadialView(nearest);
        if (nearest && navigator.vibrate) {
          try {
            navigator.vibrate(6);
          } catch {
            // ignore
          }
        }
      }
    };

    const handlePointerUp = () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }

      if (isRadialOpenRef.current && radialOpenedViaHoldRef.current) {
        const chosen = hoveredRadialRef.current;
        if (chosen) {
          if (navigator.vibrate) {
            try {
              navigator.vibrate(10);
            } catch {
              // ignore
            }
          }
          onSelectView(chosen);
          setIsRadialOpen(false);
          setHoveredRadialView(null);
          hoveredRadialRef.current = null;
          radialOpenedViaHoldRef.current = false;
        } else if (hasDraggedWhileRadialRef.current) {
          // User dragged away and released on empty space -> dismiss
          setIsRadialOpen(false);
          setHoveredRadialView(null);
          hoveredRadialRef.current = null;
          radialOpenedViaHoldRef.current = false;
        } else {
          // User held in place & lifted without dragging -> keep wheel open for tap selection
          radialOpenedViaHoldRef.current = false;
        }
      }

      pointerStartRef.current = null;
      hasDraggedWhileRadialRef.current = false;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp, { passive: true });
    window.addEventListener('pointercancel', handlePointerUp, { passive: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [onSelectView]);

  const handleMenuPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    pointerStartRef.current = { x: e.clientX, y: e.clientY };
    hasDraggedWhileRadialRef.current = false;
    radialOpenedViaHoldRef.current = false;

    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
    }

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      radialOpenedViaHoldRef.current = true;
      suppressNextClickRef.current = true;
      isRadialOpenRef.current = true;
      hoveredRadialRef.current = null;
      setHoveredRadialView(null);
      setIsRadialOpen(true);
      if (navigator.vibrate) {
        try {
          navigator.vibrate(15);
        } catch {
          // ignore
        }
      }
    }, 220);
  };

  const handleMenuClick = () => {
    // If radial wheel was just opened via hold, suppress click so sidebar doesn't toggle
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (isRadialOpen || isRadialOpenRef.current) return;
    onOpenMobileMenu();
  };

  const radialLayout = isRadialOpen ? getRadialNodeOffsets() : null;
  const activeRadialMeta = hoveredRadialView
    ? RADIAL_NAV_ITEMS.find((i) => i.id === hoveredRadialView)
    : null;

  const recognitionRef = useRef<any>(null);
  const transcriptAccumulatorRef = useRef('');
  const isManuallyStoppedRef = useRef(false);

  // Initialize SpeechRecognition with continuous: true (user controls when to stop)
  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.lang = 'pl-PL';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsRecording(true);
      };

      recognition.onresult = (event: any) => {
        let currentInterim = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            transcriptAccumulatorRef.current += event.results[i][0].transcript + ' ';
          } else {
            currentInterim += event.results[i][0].transcript;
          }
        }
        const fullText = (transcriptAccumulatorRef.current + currentInterim).trim();
        setTranscript(fullText);
      };

      recognition.onerror = (event: any) => {
        console.warn('Speech recognition notice:', event.error);
        if (event.error !== 'no-speech') {
          setIsRecording(false);
        }
      };

      recognition.onend = () => {
        // If user didn't stop manually, we restart to keep listening until user taps stop
        if (!isManuallyStoppedRef.current && isRecording) {
          try {
            recognition.start();
          } catch {
            setIsRecording(false);
          }
        } else {
          setIsRecording(false);
        }
      };

      recognitionRef.current = recognition;
    }
  }, [apiKey]);

  // Handle voice command execution
  const processFinalSpeech = async (spokenText: string) => {
    if (!spokenText.trim()) return;

    if (!apiKey.trim()) {
      alert('Podaj klucz OpenAI API w ustawieniach Asystenta (ikona klucza 🔑)');
      return;
    }

    setIsProcessing(true);
    setFeedback('Przetwarzanie przez AI...');

    try {
      const commands = await executeAiCommands(spokenText.trim(), apiKey.trim());
      const isMulti = commands.length > 1;
      const replies: string[] = [];
      const feedbackParts: string[] = [];

      const executeSingle = async (result: AiCommandResult) => {
        switch (result.action) {
          case 'add_task': {
            const wantsEmail =
              Boolean(result.remindByEmail) ||
              Boolean(result.reminderTime) ||
              (!isMulti && /przypomnij|przypominaj|powiadom|mail|e-mail|poczt/i.test(spokenText));

            const taskCategory = result.category || (result.price ? 'work' : 'personal');
            const catName = taskCategory === 'personal' ? 'karteczkę' : 'zlecenie';
            const timeMsg = result.dueTime ? ` na ${result.dueTime}` : '';
            const dateMsg = result.endDate ? ` (${result.endDate})` : '';
            const recurrenceLabel =
              result.recurrence === 'daily'
                ? ' [codziennie]'
                : result.recurrence === 'weekly'
                ? ' [co tydzień]'
                : result.recurrence === 'monthly'
                ? ' [co miesiąc]'
                : '';

            let scheduledAtIso: string | undefined = undefined;
            let scheduledDateText: string | undefined = undefined;
            let emailReminderId: string | undefined = undefined;
            let resolvedEndDate = result.endDate;

            if (wantsEmail) {
              const reminderDate = calculateReminderTimestamp({
                dueDate: result.endDate || result.startDate,
                dueTime: result.dueTime,
                reminderTime: result.reminderTime,
                notes: isMulti ? undefined : spokenText,
              });

              if (reminderDate && reminderDate.getTime() > Date.now()) {
                scheduledAtIso = reminderDate.toISOString();
                scheduledDateText = formatScheduledReminder(reminderDate);
                if (!resolvedEndDate) {
                  const y = reminderDate.getFullYear();
                  const m = String(reminderDate.getMonth() + 1).padStart(2, '0');
                  const d = String(reminderDate.getDate()).padStart(2, '0');
                  resolvedEndDate = `${y}-${m}-${d}`;
                }

                const emailRes = await sendTaskReminderEmail({
                  title: result.name || 'Nowe zadanie',
                  dueDate: resolvedEndDate,
                  dueTime: result.dueTime,
                  reminderTime: result.reminderTime,
                  scheduledAt: scheduledAtIso,
                  price: result.price,
                  priority: 'high',
                  category: taskCategory,
                  notes: `Termin: ${resolvedEndDate || 'dzisiaj'}${timeMsg}${recurrenceLabel}`,
                });
                if (emailRes.success) {
                  emailReminderId = emailRes.id;
                }
              } else {
                const emailRes = await sendTaskReminderEmail({
                  title: result.name || 'Nowe zadanie',
                  dueDate: resolvedEndDate,
                  dueTime: result.dueTime,
                  reminderTime: result.reminderTime,
                  forceImmediate: true,
                  price: result.price,
                  priority: 'high',
                  category: taskCategory,
                  notes: `Termin: ${resolvedEndDate || 'dzisiaj'}${timeMsg}${recurrenceLabel}`,
                });
                if (emailRes.success) {
                  emailReminderId = emailRes.id;
                }
              }
            }

            onAddTask({
              name: result.name || 'Nowe zadanie',
              category: taskCategory,
              price: result.price,
              startDate: result.startDate,
              endDate: resolvedEndDate,
              dueTime: result.dueTime,
              reminderTime: result.reminderTime,
              remindByEmail: wantsEmail,
              recurrence: result.recurrence || undefined,
              emailReminderScheduledAt: scheduledAtIso,
              emailReminderSentAt: scheduledAtIso ? undefined : (wantsEmail ? new Date().toISOString() : undefined),
              emailReminderId,
            });

            triggerAiTaskAddedEffect();

            if (wantsEmail && scheduledDateText) {
              const r = `Dodałam ${catName}: "${result.name}"${recurrenceLabel} (mail: ${scheduledDateText})`;
              replies.push(r);
              feedbackParts.push(r);
            } else if (wantsEmail) {
              const r = `Dodałam ${catName}: "${result.name}"${recurrenceLabel} i wysłałam maila`;
              replies.push(r);
              feedbackParts.push(r);
            } else {
              const r = `Dodałam ${catName}: "${result.name}"${recurrenceLabel}${dateMsg}${timeMsg}`;
              replies.push(r);
              feedbackParts.push(r);
            }
            break;
          }

          case 'todo': {
            if (result.text) {
              onAddTodo(result.text);
              const r = `To-Do: "${result.text}"`;
              replies.push(`Dodałam "${result.text}" do listy To-Do`);
              feedbackParts.push(r);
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
              const r = `${res.label}${amtStr} (${statusStr})`;
              replies.push(`Zapisano: ${r}`);
              feedbackParts.push(r);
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
                const r = `Nadpłata kredytu: ${res.amount.toLocaleString('pl-PL')} zł (${res.billingMonth})`;
                replies.push(r);
                feedbackParts.push(r);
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
                const r = `${res.label}: ${res.detail}`;
                replies.push(r);
                feedbackParts.push(r);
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
                const r = `"${res.matchedTitle}" → ${statusPl[result.targetStatus] || result.targetStatus}`;
                replies.push(r);
                feedbackParts.push(r);
              } else {
                feedbackParts.push(`Nie znaleziono zadania "${result.taskName}"`);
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
                const r = `Zaktualizowano "${res.matchedTitle}" (${res.detail || 'zapisano'})`;
                replies.push(r);
                feedbackParts.push(r);
              } else {
                feedbackParts.push(`Nie znaleziono zadania "${result.taskName}"`);
              }
            }
            break;
          }

          case 'delete_task': {
            if (onDeleteTask && result.taskName) {
              const res = onDeleteTask(result.taskName);
              if (res.ok && res.matchedTitle) {
                const what = res.wasPersonal ? 'karteczkę' : 'zadanie';
                const r = `Usunięto ${what} "${res.matchedTitle}"`;
                replies.push(r);
                feedbackParts.push(r);
              } else {
                feedbackParts.push(`Nie znaleziono zadania "${result.taskName}"`);
              }
            }
            break;
          }

          case 'add_cost': {
            if (result.name && result.cost !== undefined) {
              if (onPayBill) {
                const res = onPayBill({ name: result.name, cost: result.cost, paid: true });
                const r = `Koszt: ${res.label} (${res.amount.toLocaleString('pl-PL')} zł)`;
                replies.push(`Zapisano ${r}`);
                feedbackParts.push(r);
              } else {
                onAddCost({
                  name: result.name,
                  cost: result.cost,
                  type: result.type || 'business',
                });
                const r = `Wydatek: "${result.name}" (${result.cost} zł)`;
                replies.push(`Zapisałam ${r}`);
                feedbackParts.push(r);
              }
            }
            break;
          }

          case 'add_note': {
            if (result.taskName && result.text) {
              const ok = onAddNoteToTask(result.taskName, result.text);
              if (ok) {
                const r = `Uwaga do "${result.taskName}"`;
                replies.push(`Dodałam uwagę do projektu "${result.taskName}"`);
                feedbackParts.push(r);
              } else {
                feedbackParts.push(`Nie znaleziono projektu "${result.taskName}"`);
              }
            }
            break;
          }

          case 'query':
          case 'summary': {
            if (onQuery) {
              const res = onQuery(result.action === 'query' && result.topic ? result.topic : 'summary');
              replies.push(res.spoken);
              feedbackParts.push(res.text);
            }
            break;
          }

          case 'navigate': {
            if (result.view) {
              onSelectView(result.view as ViewMode);
              const r = 'Otwieram zakładkę';
              replies.push(r);
              feedbackParts.push(r);
            }
            break;
          }

          case 'end_month': {
            if (onOpenCloseMonth) {
              onOpenCloseMonth();
              const r = 'Otwieram podsumowanie zamknięcia miesiąca';
              replies.push(r);
              feedbackParts.push(r);
            }
            break;
          }

          case 'unknown': {
            const r = result.text || 'Nie zrozumiałam polecenia. Spróbuj inaczej.';
            replies.push(r);
            feedbackParts.push(r);
            break;
          }
        }
      };

      for (const cmd of commands) {
        await executeSingle(cmd);
      }

      if (feedbackParts.length > 0) {
        const spokenSummary =
          isMulti && replies.length > 1
            ? `Wykonano ${replies.length} akcje. ${replies.join('. ')}.`
            : replies[0] || feedbackParts[0];
        speakText(spokenSummary);
        setFeedback(
          isMulti && feedbackParts.length > 1
            ? `✓ (${feedbackParts.length}) ${feedbackParts.join(' • ')}`
            : `✓ ${feedbackParts[0]}`
        );
      } else {
        setFeedback('Rozpoznano polecenie, ale nie dopasowano akcji.');
      }
    } catch (err: any) {
      console.error('Voice AI Error:', err);
      setFeedback(`Błąd: ${err.message || 'Spróbuj ponownie'}`);
    } finally {
      setIsProcessing(false);
      setTimeout(() => {
        setFeedback(null);
        setTranscript('');
      }, 5000);
    }
  };

  // Toggle Microphone (Start -> Record -> User taps again to Stop & Execute)
  const handleToggleMic = () => {
    if (!recognitionRef.current) {
      alert('Rozpoznawanie mowy nie jest obsługiwane w tej przeglądarce.');
      return;
    }

    if (isRecording) {
      // User tapped to stop recording!
      isManuallyStoppedRef.current = true;
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsRecording(false);

      const finalSpeech = transcriptAccumulatorRef.current.trim() || transcript.trim();
      if (finalSpeech) {
        processFinalSpeech(finalSpeech);
      } else {
        setTranscript('');
      }
    } else {
      // User tapped to start recording!
      isManuallyStoppedRef.current = false;
      transcriptAccumulatorRef.current = '';
      setTranscript('');
      setFeedback(null);

      try {
        recognitionRef.current.start();
        setIsRecording(true);
      } catch (err) {
        console.warn('Start recognition retry:', err);
        try {
          recognitionRef.current.stop();
          setTimeout(() => recognitionRef.current?.start(), 150);
          setIsRecording(true);
        } catch {
          setIsRecording(false);
        }
      }
    }
  };

  // Auto-trigger voice shortcut when launched via /?voice=1 (PWA shortcut / iOS Shortcut)
  useEffect(() => {
    if (!autoStartVoice) return;
    onAutoStartVoiceConsumed?.();
    if (!recognitionRef.current) {
      setVoiceShortcutReady(false);
      return;
    }
    try {
      isManuallyStoppedRef.current = false;
      transcriptAccumulatorRef.current = '';
      setTranscript('');
      setFeedback(null);
      recognitionRef.current.start();
      setIsRecording(true);
      setVoiceShortcutReady(false);
    } catch {
      // iOS Safari wymaga bezpośredniego stuknięcia użytkownika, aby otworzyć mikrofon
      setVoiceShortcutReady(true);
    }
  }, [autoStartVoice, onAutoStartVoiceConsumed]);

  return (
    <>
      {/* 1-tap Voice Shortcut Launcher (fallback when iOS requires user gesture for mic) */}
      {voiceShortcutReady && !isRecording && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-[#0c0907]/85 backdrop-blur-md px-6 animate-in fade-in">
          <div className="w-full max-w-xs rounded-3xl border border-[#3a2d22] bg-[#18120e] p-6 text-center shadow-2xl space-y-4">
            <button
              type="button"
              onClick={() => {
                setVoiceShortcutReady(false);
                handleToggleMic();
              }}
              className="mx-auto w-20 h-20 rounded-full bg-gradient-to-br from-[#d99b5a] to-[#b5783a] text-[#120e0a] flex items-center justify-center shadow-[0_0_40px_rgba(217,155,90,0.45)] active:scale-95 transition-transform"
            >
              <Mic className="w-9 h-9" />
            </button>
            <div>
              <h3 className="text-base font-medium text-[#f5ede4]">Szybkie polecenie głosowe</h3>
              <p className="text-xs text-[#9e8f82] mt-1">
                Stuknij mikrofon i powiedz, co zapisać lub przypomnieć.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setVoiceShortcutReady(false)}
              className="text-xs text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
            >
              Anuluj
            </button>
          </div>
        </div>
      )}

      {/* Radial Semi-Circle Navigation Wheel Overlay (Mobile Hold-to-Select) */}
      {isRadialOpen && radialLayout && (
        <div
          className="md:hidden fixed inset-0 z-50 touch-none select-none animate-in fade-in duration-150"
          onClick={() => {
            setIsRadialOpen(false);
            setHoveredRadialView(null);
            hoveredRadialRef.current = null;
          }}
        >
          {/* Dimmed frosted backdrop */}
          <div className="absolute inset-0 bg-black/65 backdrop-blur-[5px]" />

          {/* Active hovered tab floating indicator pill above the semi-circle */}
          <div
            className="fixed left-1/2 -translate-x-1/2 z-50 pointer-events-none transition-all duration-150"
            style={{ bottom: `${Math.round(202 * radialLayout.scale + 22)}px` }}
          >
            <div
              className={`px-4 py-2 rounded-full border backdrop-blur-2xl shadow-2xl flex items-center gap-2 whitespace-nowrap transition-all duration-150 ${
                activeRadialMeta
                  ? 'bg-[#241a13]/95 border-[#d99b5a]/60 text-[#f5ede4] scale-105 shadow-[0_0_25px_rgba(217,155,90,0.3)]'
                  : 'bg-[#140f0c]/90 border-[#382b20] text-[#9e8f82]'
              }`}
            >
              {activeRadialMeta ? (
                <>
                  <span className="text-[#d99b5a]">{activeRadialMeta.icon}</span>
                  <span className="text-xs font-medium tracking-wide">{activeRadialMeta.label}</span>
                </>
              ) : (
                <span className="text-[11px] font-mono">Przesuń na zakładkę</span>
              )}
            </div>
          </div>

          {/* Bottom Semi-Circle Dome */}
          <div
            ref={wheelCenterRef}
            onClick={(e) => e.stopPropagation()}
            className="fixed left-1/2 -translate-x-1/2 bottom-0 z-50 pointer-events-auto"
            style={{
              width: `${Math.round(356 * radialLayout.scale)}px`,
              height: `${Math.round(196 * radialLayout.scale)}px`,
            }}
          >
            {/* Outer frosted glass semi-circle */}
            <div
              className="absolute inset-x-0 bottom-0 rounded-t-full bg-gradient-to-t from-[#110c09]/98 via-[#1a130e]/95 to-[#251b14]/90 backdrop-blur-2xl border-t border-x border-[#d99b5a]/35 shadow-[0_-15px_50px_rgba(0,0,0,0.85)]"
              style={{ height: `${Math.round(186 * radialLayout.scale)}px` }}
            />

            {/* Subtle inner concentric guide arc */}
            <div
              className="absolute left-1/2 -translate-x-1/2 bottom-0 rounded-t-full border-t border-x border-[#3a2c22]/70 pointer-events-none"
              style={{
                width: `${Math.round(226 * radialLayout.scale)}px`,
                height: `${Math.round(113 * radialLayout.scale)}px`,
              }}
            />

            {/* Radial Navigation Nodes (Outer 7 + Inner 6) */}
            {radialLayout.nodes.map(({ item, dx, dy }) => {
              const isHovered = hoveredRadialView === item.id;
              const isCurrent = currentView === item.id;
              const isOuter = item.ring === 'outer';
              const sizePx = Math.round((isOuter ? 44 : 38) * Math.max(0.88, radialLayout.scale));

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    setIsRadialOpen(false);
                    setHoveredRadialView(null);
                    hoveredRadialRef.current = null;
                  }}
                  style={{
                    left: `calc(50% + ${dx}px)`,
                    bottom: `${18 - dy}px`,
                    width: `${sizePx}px`,
                    height: `${sizePx}px`,
                  }}
                  className={`absolute -translate-x-1/2 translate-y-1/2 rounded-full flex items-center justify-center transition-all duration-150 ${
                    isHovered
                      ? 'bg-[#d99b5a] text-[#120e0a] scale-125 z-20 shadow-[0_0_24px_rgba(217,155,90,0.75)] ring-2 ring-[#f5ede4]/70'
                      : isCurrent
                      ? 'bg-[#2e2117] text-[#f5ede4] border border-[#d99b5a]/65 shadow-[0_0_12px_rgba(217,155,90,0.25)]'
                      : `bg-[#18120e]/95 border border-[#382b20] ${item.accent || 'text-[#c4b5a5]'} hover:border-[#d99b5a]/50`
                  }`}
                >
                  {item.icon}
                  {isCurrent && !isHovered && (
                    <span className="absolute -bottom-0.5 w-1.5 h-1.5 rounded-full bg-[#d99b5a]" />
                  )}
                </button>
              );
            })}

            {/* Center bottom dismiss button */}
            <button
              type="button"
              onClick={() => {
                setIsRadialOpen(false);
                setHoveredRadialView(null);
                hoveredRadialRef.current = null;
              }}
              aria-label="Zamknij koło zakładek"
              className="absolute left-1/2 -translate-x-1/2 bottom-2.5 w-9 h-9 rounded-full bg-[#1a1410] border border-[#382b20] text-[#9e8f82] hover:text-[#f5ede4] flex items-center justify-center shadow-lg active:scale-90 transition-all"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="md:hidden fixed bottom-5 right-4 z-40 flex flex-col items-end gap-2 pointer-events-none select-none">
      {/* Live Voice Recording Floating Card / Result Toast */}
      {(isRecording || isProcessing || feedback || transcript) && (
        <div className="pointer-events-auto max-w-[280px] p-3 rounded-2xl bg-[#140f0c]/95 backdrop-blur-xl border border-[#382b20] shadow-2xl space-y-1.5 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#f5ede4]">
              {isRecording ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-[#e07a68] animate-ping" />
                  <span className="text-[#e07a68]">Rejestruję mowę...</span>
                </>
              ) : isProcessing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-[#d99b5a] animate-spin" />
                  <span className="text-[#d99b5a]">Asystent przetwarza...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-[#7ec29a]" />
                  <span className="text-[#7ec29a]">Asystent JC Studio</span>
                </>
              )}
            </div>

            {isRecording && (
              <span className="text-[10px] text-[#9e8f82] font-mono">
                Kliknij mikrofon aby zakończyć
              </span>
            )}
          </div>

          {/* Spoken transcript or feedback */}
          <div className="text-xs text-[#f5ede4] font-light max-h-24 overflow-y-auto scrollbar-none">
            {transcript ? (
              <span className="italic">„{transcript}”</span>
            ) : isRecording ? (
              <span className="text-[#7a6b5e]">Mów teraz: np. „Fryzjer za tydzień o 15”</span>
            ) : null}
            {feedback && <div className="font-medium text-[#7ec29a] mt-1">{feedback}</div>}
          </div>
        </div>
      )}

      {/* Main Floating Capsule Dock (Menu + Privacy + Plus + Mic) */}
      <div className="pointer-events-auto flex items-center gap-1.5 p-1.5 rounded-full bg-[#140f0c]/90 backdrop-blur-2xl border border-[#382b20] shadow-[0_10px_35px_rgba(0,0,0,0.8)]">
        {/* Menu / Sidebar Slide-out Trigger (Tap = Sidebar, Hold = Semi-Circle Radial Wheel) */}
        <button
          onPointerDown={handleMenuPointerDown}
          onClick={handleMenuClick}
          onContextMenu={(e) => e.preventDefault()}
          title="Kliknij: menu boczne • Przytrzymaj: półokrąg zakładek"
          className={`w-10 h-10 rounded-full flex items-center justify-center touch-none select-none active:scale-90 transition-all ${
            isRadialOpen
              ? 'bg-[#d99b5a]/25 text-[#f1c38e] ring-1 ring-[#d99b5a]/50'
              : 'text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14]'
          }`}
        >
          {VIEW_ICONS[currentView] || <Menu className="w-4 h-4" />}
        </button>

        {/* Divider */}
        <div className="w-[1px] h-5 bg-[#2e231c]" />

        {/* Privacy Toggle (Hide/Show amounts across all tabs) */}
        <button
          onClick={togglePrivacyMode}
          title={isPrivacyMode ? 'Pokaż kwoty (wyłącz tryb prywatności)' : 'Ukryj kwoty (tryb prywatności)'}
          className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-90 transition-all ${
            isPrivacyMode
              ? 'bg-[#2a1e16] text-[#f1c38e] border border-[#d99b5a]/50 shadow-[0_0_12px_rgba(217,155,90,0.3)]'
              : 'text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14]'
          }`}
        >
          {isPrivacyMode ? (
            <EyeOff className="w-4 h-4 text-[#d99b5a]" />
          ) : (
            <Eye className="w-4 h-4" />
          )}
        </button>

        {/* Divider */}
        <div className="w-[1px] h-5 bg-[#2e231c]" />

        {/* Quick Add (+) Button */}
        <button
          onClick={onQuickAdd}
          title="Dodaj nowe zlecenie"
          className="w-11 h-11 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] flex items-center justify-center shadow-lg active:scale-90 transition-transform"
        >
          <Plus className="w-5 h-5 stroke-[2.5]" />
        </button>

        {/* Divider */}
        <div className="w-[1px] h-5 bg-[#2e231c]" />

        {/* Quick Voice Mic Button (Click to start -> Speak -> Click to stop) */}
        <button
          onClick={handleToggleMic}
          disabled={isProcessing}
          title={isRecording ? 'Zatrzymaj nagrywanie i wykonaj' : 'Kliknij, powiedz polecenie i kliknij ponownie'}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition-all active:scale-90 ${
            isRecording
              ? 'bg-[#e07a68] text-white animate-pulse shadow-[0_0_20px_rgba(224,122,104,0.6)]'
              : 'bg-[#251b14] border border-[#382b20] text-[#d99b5a] hover:text-[#f5ede4] hover:bg-[#2e2016]'
          }`}
        >
          {isProcessing ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#d99b5a]" />
          ) : isRecording ? (
            <Mic className="w-5 h-5 stroke-[2.5]" />
          ) : (
            <Mic className="w-5 h-5" />
          )}
        </button>
      </div>
      </div>
    </>
  );
};
