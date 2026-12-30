import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Task, Note, ViewMode, Status, MonthlyCosts, PortfolioProject, MonthlyReport, TaskRecurrence, ClientReviewIndexItem, SalesInvoice, ClientRecord } from './types';
import confetti from 'canvas-confetti';
import { isTaskPaid } from './types';
import { INITIAL_TASKS, INITIAL_NOTES } from './data/initialData';
import { INITIAL_PORTFOLIO_PROJECTS } from './data/initialPortfolio';
import { Sidebar } from './components/Sidebar';
import { MobileQuickActions } from './components/MobileQuickActions';
import { Header } from './components/Header';
import { TaskCard } from './components/TaskCard';
import { TaskTable } from './components/TaskTable';
import { TimelineView } from './components/TimelineView';
import { FinancesView } from './components/FinancesView';
import { ClientsView } from './components/ClientsView';
import { PublicPortfolioView } from './components/PublicPortfolioView';
import { PortfolioManagerView } from './components/PortfolioManagerView';
import { TaskModal } from './components/TaskModal';
import { ClientReviewModal } from './components/ClientReviewModal';
import { ClientUploadModal } from './components/ClientUploadModal';
import {
  CLIENT_REVIEWS_INDEX_KEY,
  createClientReviewForTask,
  createStandaloneClientReview,
  deleteClientReviewByToken,
  fetchReviewsIndexFromCloud,
  getLocalReviewsIndex,
  saveLocalReviewsIndex,
} from './lib/clientReview';
import {
  CLIENT_UPLOADS_INDEX_KEY,
  createClientUploadRequest,
  deleteClientUpload,
  fetchUploadsIndexFromCloud,
  formatFileSize,
  getLocalUploadsIndex,
  saveLocalUploadsIndex,
} from './lib/clientUpload';
import { getUnpaidCompletedOrders } from './lib/paymentReminders';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AiTaskModal } from './components/AiTaskModal';
import { ConnectPhoneModal } from './components/ConnectPhoneModal';
import { FinanceSummaryBoxes } from './components/FinanceSummaryBoxes';
import { LockScreen } from './components/LockScreen';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { SettingsView } from './components/SettingsView';
import { PersonalErrandsView } from './components/PersonalErrandsView';
import { MortgageView } from './components/MortgageView';
import { AiTaskPulseOverlay } from './components/AiTaskPulseOverlay';
import {
  triggerAiTaskAddedEffect,
  triggerBusinessGoalFireworks,
  BUSINESS_GOAL_TARGET,
} from './lib/effects';
import { getInitialPreviewsInfo } from './utils/initialPreviews';
import {
  sendTaskReminderEmail,
  calculateReminderTimestamp,
  cancelScheduledTaskEmail,
  formatScheduledReminder,
  syncEmailSettingsToCloud,
} from './lib/email';
import type { AiQueryTopic, AiTargetStatus } from './lib/ai';
import {
  getStoredFixedBills,
  saveStoredFixedBills,
  getStoredMonthlyBills,
  saveStoredMonthlyBills,
  getBillStatus,
  normalizeFixedBills,
  buildDefaultMonthBills,
} from './data/fixedBills';
import {
  getStoredMortgageConfig,
  getStoredMortgagePayments,
  getOverpaymentBillingMonth,
  saveStoredMortgageConfig,
  saveStoredMortgagePayments,
} from './lib/mortgage';
import {
  syncMonthlyBillToMortgagePayment,
  autoAlignMortgageAndBillsOnLoad,
  MORTGAGE_OVERPAYMENT_BILL_ID,
} from './lib/mortgageSync';
import type { FixedBillItem, MonthlyBillEntry, MonthlyBillsData, StickyNoteColor, MortgageConfig, MortgagePaymentRecord, YearlyGoal, Goals2027Tracker, ClientUploadIndexItem } from './types';
import {
  getStoredCredentials,
  saveStoredCredentials,
  isSessionAuthenticated,
  clearSessionAuthentication,
  backendCheckAuthStatus,
  DEFAULT_LOGIN_HASH,
  type AuthCredentials,
} from './lib/auth';
import {
  fetchAllPrivateState,
  fetchPrivateStateKeys,
  getAuthHeaders,
  upsertPrivateState,
  upsertPrivateStateBatch,
} from './lib/cloudState';
import { Cloud, CloudOff, RefreshCw, Lock, Loader2, Settings, Bell } from 'lucide-react';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import {
  generateMonthlyReport,
  saveMonthlyReport,
  getStoredMonthlyReports,
  saveAllMonthlyReportsLocal,
  POLISH_MONTH_NAMES,
} from './lib/monthlyReport';
import { sendBackupEmail } from './lib/backupService';
import { sortTasksByClosestDeadline } from './utils/taskSort';
import { CloseMonthModal } from './components/CloseMonthModal';

const LEGACY_SEEDED_GOAL_IDS = new Set([
  'goal-2027-revenue-300k',
  'goal-2027-ike-200',
  'goal-2027-mortgage-avg-5000',
  'goal-2027-cushion-150',
]);

const DEFAULT_GOALS_2027_TRACKER: Goals2027Tracker = {
  ikeCheckedMonths: [],
  cushionCheckedMonths: [],
  ikeUnits: 2,
  ikeInvestedCost: 590,
  ikeLastPrice: 311.6,
};

const normalizeGoals2027Tracker = (raw: any): Goals2027Tracker => ({
  ikeCheckedMonths: Array.isArray(raw?.ikeCheckedMonths) ? raw.ikeCheckedMonths : [],
  cushionCheckedMonths: Array.isArray(raw?.cushionCheckedMonths) ? raw.cushionCheckedMonths : [],
  ikeUnits:
    typeof raw?.ikeUnits === 'number' && !isNaN(raw.ikeUnits)
      ? raw.ikeUnits
      : DEFAULT_GOALS_2027_TRACKER.ikeUnits,
  ikeInvestedCost:
    typeof raw?.ikeInvestedCost === 'number' && !isNaN(raw.ikeInvestedCost)
      ? raw.ikeInvestedCost
      : DEFAULT_GOALS_2027_TRACKER.ikeInvestedCost,
  ikeLastPrice:
    typeof raw?.ikeLastPrice === 'number' && !isNaN(raw.ikeLastPrice) && raw.ikeLastPrice > 0
      ? raw.ikeLastPrice
      : DEFAULT_GOALS_2027_TRACKER.ikeLastPrice,
  ikeLastUpdatedAt: typeof raw?.ikeLastUpdatedAt === 'string' ? raw.ikeLastUpdatedAt : undefined,
  ikeMonthPrices:
    raw?.ikeMonthPrices && typeof raw.ikeMonthPrices === 'object' ? raw.ikeMonthPrices : {},
});

const DEFAULT_API_KEY = (import.meta.env.VITE_OPENAI_API_KEY as string) || '';

const cleanAiNotes = (notes?: string): string | undefined => {
  if (!notes) return undefined;
  const cleaned = notes
    .replace(/(^|\s*•\s*|\s*\|\s*)Dodane przez Asystenta AI\s*(✨)?/gi, '')
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
};

const sanitizeTasks = (tasksList: Task[]): Task[] => {
  return tasksList.map((t) =>
    t.notes && /Dodane przez Asystenta AI/i.test(t.notes)
      ? { ...t, notes: cleanAiNotes(t.notes) }
      : t
  );
};

function cloneMonthlyBills(data: MonthlyBillsData | null | undefined): MonthlyBillsData {
  const out: MonthlyBillsData = {};
  if (!data || typeof data !== 'object') return out;
  for (const [ym, entries] of Object.entries(data)) {
    if (entries && typeof entries === 'object') {
      out[ym] = {};
      for (const [billId, entry] of Object.entries(entries)) {
        if (entry && typeof entry === 'object') {
          out[ym][billId] = { ...entry };
        }
      }
    }
  }
  return out;
}

function getBillEntryTimestamp(entry?: MonthlyBillEntry): number {
  if (!entry) return 0;
  const ts = entry.updatedAt || entry.paidAt;
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function mergeMonthlyBillsSafe(
  remote: MonthlyBillsData | null | undefined,
  local: MonthlyBillsData | null | undefined,
  pendingMutations?: Map<string, MonthlyBillEntry>
): {
  merged: MonthlyBillsData;
  needsCloudUpload: boolean;
  recoveredKeys: Map<string, MonthlyBillEntry>;
} {
  const merged = cloneMonthlyBills(remote);
  const recoveredKeys = new Map<string, MonthlyBillEntry>();
  let needsCloudUpload = false;

  // 1. Zachowaj wpisy z localStorage, których brakuje w chmurze (lub mają nowszy znacznik updatedAt)
  if (local && typeof local === 'object') {
    for (const [ym, localEntries] of Object.entries(local)) {
      if (!localEntries || typeof localEntries !== 'object') continue;
      for (const [billId, localEntry] of Object.entries(localEntries)) {
        if (!localEntry || typeof localEntry !== 'object') continue;
        const remoteEntry = merged[ym]?.[billId];
        if (!remoteEntry) {
          if (localEntry.paid || (Number(localEntry.amount) || 0) > 0) {
            if (!merged[ym]) merged[ym] = {};
            merged[ym][billId] = { ...localEntry };
            recoveredKeys.set(`${ym}::${billId}`, { ...localEntry });
            needsCloudUpload = true;
          }
        } else {
          const localTs = getBillEntryTimestamp(localEntry);
          const remoteTs = getBillEntryTimestamp(remoteEntry);
          if (localTs > remoteTs) {
            merged[ym][billId] = { ...localEntry };
            recoveredKeys.set(`${ym}::${billId}`, { ...localEntry });
            needsCloudUpload = true;
          }
        }
      }
    }
  }

  // 2. Świeże niezsynchronizowane mutacje z tej sesji zawsze wygrywają (w tym odznaczenie paid: false)
  if (pendingMutations && pendingMutations.size > 0) {
    for (const [compoundKey, entry] of pendingMutations.entries()) {
      const sepIdx = compoundKey.indexOf('::');
      if (sepIdx <= 0) continue;
      const ym = compoundKey.slice(0, sepIdx);
      const billId = compoundKey.slice(sepIdx + 2);
      if (!merged[ym]) merged[ym] = {};
      merged[ym][billId] = { ...entry };
      needsCloudUpload = true;
    }
  }

  return { merged, needsCloudUpload, recoveredKeys };
}

const computeNextRecurringDate = (
  currentDateStr: string | undefined,
  recurrence: TaskRecurrence
): string => {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let base = todayStart;
  if (currentDateStr && /^\d{4}-\d{2}-\d{2}$/.test(currentDateStr)) {
    const [y, m, d] = currentDateStr.split('-').map(Number);
    const parsed = new Date(y, m - 1, d);
    if (!isNaN(parsed.getTime())) base = parsed;
  }

  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const stepOnce = (dt: Date) => {
    if (recurrence === 'daily') {
      dt.setDate(dt.getDate() + 1);
    } else if (recurrence === 'weekly') {
      dt.setDate(dt.getDate() + 7);
    } else {
      const origDay = dt.getDate();
      dt.setMonth(dt.getMonth() + 1, 1);
      const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
      dt.setDate(Math.min(origDay, lastDay));
    }
  };

  stepOnce(next);
  while (next.getTime() < todayStart.getTime()) {
    stepOnce(next);
  }

  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
};

export function App() {
  // Tasks state
  const [tasks, setTasks] = useState<Task[]>(() => {
    try {
      const saved = localStorage.getItem('taskhub_tasks');
      const loaded = saved ? JSON.parse(saved) : INITIAL_TASKS;
      return sanitizeTasks(loaded);
    } catch {
      return sanitizeTasks(INITIAL_TASKS);
    }
  });

  // Notes state
  const [notes, setNotes] = useState<Note[]>(() => {
    try {
      const saved = localStorage.getItem('taskhub_notes');
      return saved ? JSON.parse(saved) : INITIAL_NOTES;
    } catch {
      return INITIAL_NOTES;
    }
  });

  // Extra custom Yearly Goals 2027 state (4 core goals have dedicated live tracker cards)
  const [goals2027, setGoals2027] = useState<YearlyGoal[]>(() => {
    try {
      const saved = localStorage.getItem('taskhub_goals_2027');
      const parsed: YearlyGoal[] = saved ? JSON.parse(saved) : [];
      const cleaned = parsed.filter((g) => !LEGACY_SEEDED_GOAL_IDS.has(g.id));
      if (cleaned.length !== parsed.length) {
        localStorage.setItem('taskhub_goals_2027', JSON.stringify(cleaned));
      }
      return cleaned;
    } catch {
      return [];
    }
  });

  // Live monthly checkmark tracker for 2027 fixed goals (IKE 200 zł/mc + ETFSP500 + Poduszka 150 zł/mc)
  const [goals2027Tracker, setGoals2027Tracker] = useState<Goals2027Tracker>(() => {
    try {
      const saved = localStorage.getItem('taskhub_goals_2027_tracker');
      if (saved) {
        return normalizeGoals2027Tracker(JSON.parse(saved));
      }
    } catch {}
    return DEFAULT_GOALS_2027_TRACKER;
  });

  // Costs state (from JC Studio)
  const [costs, setCosts] = useState<MonthlyCosts>(() => {
    try {
      const costsVer = localStorage.getItem('taskhub_costs_version');
      if (costsVer !== '2026-11-30-v1-zero-costs-on-close') {
        localStorage.setItem('taskhub_costs_version', '2026-11-30-v1-zero-costs-on-close');
        localStorage.setItem('taskhub_costs', JSON.stringify({ zus: 0, tax: 0 }));
        return { zus: 0, tax: 0 };
      }
      const saved = localStorage.getItem('taskhub_costs');
      return saved ? JSON.parse(saved) : { zus: 0, tax: 0 };
    } catch {
      return { zus: 0, tax: 0 };
    }
  });

  // Client Portfolio projects state
  const [portfolioProjects, setPortfolioProjects] = useState<PortfolioProject[]>(() => {
    try {
      const saved = localStorage.getItem('taskhub_portfolio');
      return saved ? JSON.parse(saved) : INITIAL_PORTFOLIO_PROJECTS;
    } catch {
      return INITIAL_PORTFOLIO_PROJECTS;
    }
  });

  // Personal recurring fixed bills & monthly records
  const [fixedBills, setFixedBills] = useState<FixedBillItem[]>(() => getStoredFixedBills());
  const [monthlyBills, setMonthlyBills] = useState<MonthlyBillsData>(() => getStoredMonthlyBills());

  // Mortgage / Kredyt state (do dwukierunkowej synchronizacji z Moimi Sprawami)
  const [mortgageConfig, setMortgageConfig] = useState<MortgageConfig>(() => getStoredMortgageConfig());
  const [mortgagePayments, setMortgagePayments] = useState<MortgagePaymentRecord[]>(() => getStoredMortgagePayments());
  const lastMortgageWriteAtRef = useRef<number>(0);

  // Sales Invoices (inFakt via MCP / FinancesView)
  const [invoices, setInvoices] = useState<SalesInvoice[]>(() => {
    try {
      const saved = localStorage.getItem('taskhub_invoices');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Clients CRM database (auto-built from inFakt invoices + manual/MCP edits)
  const [clients, setClients] = useState<ClientRecord[]>(() => {
    try {
      const saved = localStorage.getItem('taskhub_clients');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // UWAGA: Wyrównywanie nadpłat kredytu i domyślnych kwot rachunków odbywa się WYŁĄCZNIE po pobraniu danych z chmury (w loadRemoteData),
  // aby świeże urządzenie / ekran blokady NIGDY nie nadpisało opłaconych rachunków w Supabase pustym localStorage!

  // OpenAI API Key
  const [apiKey, setApiKey] = useState<string>(() => {
    const saved = localStorage.getItem('openai_api_key');
    if (saved && saved.trim().length > 15) {
      return saved.trim();
    }
    if (DEFAULT_API_KEY) {
      localStorage.setItem('openai_api_key', DEFAULT_API_KEY);
    }
    return DEFAULT_API_KEY;
  });

  useEffect(() => {
    const current = localStorage.getItem('openai_api_key');
    if (!current || current.trim().length < 15) {
      localStorage.setItem('openai_api_key', DEFAULT_API_KEY);
      setApiKey(DEFAULT_API_KEY);
    }
  }, []);

  const [cloudSynced, setCloudSynced] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [monthlyReportsState, setMonthlyReportsState] = useState<MonthlyReport[]>(() => getStoredMonthlyReports());

  // Navigation and Filter state (sessionStorage zachowuje aktywną zakładkę przy F5/odświeżeniu, a nowe otwarcie karty startuje od „Mój Dzień”)
  const [currentView, setCurrentView] = useState<ViewMode>(() => {
    try {
      const saved = sessionStorage.getItem('taskhub_active_view') as ViewMode | null;
      const validViews: ViewMode[] = [
        'today',
        'all',
        'personal',
        'mortgage',
        'reminders',
        'finances',
        'clients',
        'portfolio_manager',
        'settings',
      ];
      if (saved && validViews.includes(saved)) {
        return saved;
      }
    } catch {}
    return 'today';
  });

  useEffect(() => {
    try {
      sessionStorage.setItem('taskhub_active_view', currentView);
    } catch {}
  }, [currentView]);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_progress' | 'todo' | 'done' | 'paid'>('all');

  // Modals state
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [clientReviewsIndex, setClientReviewsIndex] = useState<ClientReviewIndexItem[]>(() =>
    getLocalReviewsIndex()
  );
  const [reviewModalState, setReviewModalState] = useState<{
    task: Task;
    token?: string | null;
  } | null>(null);
  const [seenClientReviewsMap, setSeenClientReviewsMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('taskhub_seen_client_reviews');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [clientUploadsIndex, setClientUploadsIndex] = useState<ClientUploadIndexItem[]>(() =>
    getLocalUploadsIndex()
  );
  const [activeUploadModalToken, setActiveUploadModalToken] = useState<string | null>(null);
  const [seenClientUploadsMap, setSeenClientUploadsMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('taskhub_seen_client_uploads');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [dismissedOverdueBannerDate, setDismissedOverdueBannerDate] = useState<string>(() => {
    try {
      return localStorage.getItem('taskhub_dismissed_overdue_banner_date') || '';
    } catch {
      return '';
    }
  });
  const [isPhoneModalOpen, setIsPhoneModalOpen] = useState(false);
  const [defaultStatusForNewTask, setDefaultStatusForNewTask] = useState<Status>('in_progress');
  const [defaultCategoryForNewTask, setDefaultCategoryForNewTask] = useState<string>('work');
  const [autoReportNotice, setAutoReportNotice] = useState<string | null>(null);
  const [isCloseMonthModalOpen, setIsCloseMonthModalOpen] = useState(false);
  const [pendingAutoVoice, setPendingAutoVoice] = useState(false);

  // Authentication & Security state (Haszowane hasło PBKDF2)
  const [authCredentials, setAuthCredentials] = useState<AuthCredentials | null>(() => getStoredCredentials());
  const [isInitialAuthChecked, setIsInitialAuthChecked] = useState<boolean>(() => {
    return !isSupabaseConfigured || getStoredCredentials() !== null;
  });
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    const creds = getStoredCredentials();
    if (!creds) return false;
    return isSessionAuthenticated();
  });

  // Deep-link shortcuts from PWA / iOS Home Screen (/?voice=1 lub /?view=personal)
  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const voiceParam = params.get('voice');
    const viewParam = params.get('view') as ViewMode | null;
    const validViews: ViewMode[] = [
      'today',
      'all',
      'personal',
      'finances',
      'mortgage',
      'timeline',
      'portfolio_manager',
      'settings',
    ];

    let touched = false;
    if (viewParam && validViews.includes(viewParam)) {
      setCurrentView(viewParam);
      touched = true;
    }
    if (voiceParam === '1' || voiceParam === 'true') {
      setPendingAutoVoice(true);
      touched = true;
    }
    if (touched) {
      params.delete('voice');
      params.delete('view');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, [isAuthenticated]);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);

  const handleLockApp = () => {
    clearSessionAuthentication();
    setIsAuthenticated(false);
  };

  const handleAuthenticated = useCallback(() => {
    setIsAuthenticated(true);
  }, []);

  // Automatic end-of-month closing now runs server-side via Vercel Cron (/api/cron-close-month)
  // at 23:59 Europe/Warsaw on the last day of every month (CET 22:59 UTC / CEST 21:59 UTC).

  // Check and update scheduled email reminder statuses (bookkeeping & recurring tasks only —
  // browser-triggered emails for bills, mortgage overpayment, initial previews and task fallbacks
  // were moved to Meta Muse so opening TaskHub never fires delayed emails; server-side Resend
  // scheduled emails, client upload emails, Client Review emails, Morning Brief & Cron Backup remain active)
  useEffect(() => {
    const checkReminders = () => {
      const now = new Date();
      setTasks((prevTasks) => {
        let changed = false;
        const updated = prevTasks.map((t) => {
          if (t.remindByEmail && !t.emailReminderSentAt && t.status !== 'todo') {
            let schedDate = t.emailReminderScheduledAt ? new Date(t.emailReminderScheduledAt) : null;
            if (!schedDate && (t.dueDate || t.dueTime || t.notes)) {
              schedDate = calculateReminderTimestamp({
                dueDate: t.dueDate,
                dueTime: t.dueTime,
                reminderTime: t.reminderTime,
                notes: t.notes || t.description,
              });
            }

            if (schedDate && now >= schedDate) {
              changed = true;
              // Jeśli karteczka jest cykliczna, przesuń ją na następny termin i zaplanuj kolejny e-mail w Resend
              if (t.recurrence) {
                const nextDueDate = computeNextRecurringDate(t.dueDate, t.recurrence);
                const nextReminder = calculateReminderTimestamp({
                  dueDate: nextDueDate,
                  dueTime: t.dueTime,
                  reminderTime: t.reminderTime,
                });
                const nextScheduledIso =
                  nextReminder && nextReminder.getTime() > now.getTime()
                    ? nextReminder.toISOString()
                    : undefined;
                if (nextScheduledIso) {
                  sendTaskReminderEmail({
                    title: t.title,
                    dueDate: nextDueDate,
                    dueTime: t.dueTime,
                    reminderTime: t.reminderTime,
                    notes: t.notes,
                    description: t.description,
                    priority: t.priority,
                    category: t.category,
                    scheduledAt: nextScheduledIso,
                  })
                    .then((res) => {
                      if (res.id) {
                        setTasks((cur) =>
                          cur.map((item) =>
                            item.id === t.id ? { ...item, emailReminderId: res.id } : item
                          )
                        );
                      }
                    })
                    .catch(() => {});
                }
                return {
                  ...t,
                  dueDate: nextDueDate,
                  status: 'in_progress' as Status,
                  emailReminderScheduledAt: nextScheduledIso,
                  emailReminderSentAt: undefined,
                  emailReminderId: undefined,
                };
              }

              return {
                ...t,
                emailReminderSentAt: now.toISOString(),
              };
            } else if (schedDate && !t.emailReminderScheduledAt) {
              changed = true;
              return {
                ...t,
                emailReminderScheduledAt: schedDate.toISOString(),
              };
            }
          }
          return t;
        });
        if (changed) {
          syncTasksToCloud(updated);
        }
        return changed ? updated : prevTasks;
      });
    };

    checkReminders();
    const interval = setInterval(checkReminders, 20000);
    return () => clearInterval(interval);
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const isInitialRemoteLoad = useRef(true);
  const monthlyBillsRef = useRef<MonthlyBillsData>(monthlyBills);
  const monthlyBillsSyncTimerRef = useRef<number | null>(null);
  const monthlyBillsInFlightRef = useRef<boolean>(false);
  const pendingBillMutationsRef = useRef<Map<string, MonthlyBillEntry>>(new Map());
  const flushMonthlyBillsRef = useRef<() => Promise<void>>(async () => {});
  const lastLocalMonthlyBillsEditAtRef = useRef<number>(0);
  const lastLocalCoreEditAtRef = useRef<number>(0);
  const lastCoreRefreshAtRef = useRef<number>(0);

  useEffect(() => {
    monthlyBillsRef.current = monthlyBills;
  }, [monthlyBills]);

  // Local storage persistence
  useEffect(() => {
    localStorage.setItem('taskhub_tasks', JSON.stringify(tasks));
  }, [tasks]);

  useEffect(() => {
    localStorage.setItem('taskhub_notes', JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    localStorage.setItem('taskhub_goals_2027', JSON.stringify(goals2027));
  }, [goals2027]);

  useEffect(() => {
    localStorage.setItem('taskhub_goals_2027_tracker', JSON.stringify(goals2027Tracker));
  }, [goals2027Tracker]);

  useEffect(() => {
    localStorage.setItem('taskhub_costs', JSON.stringify(costs));
  }, [costs]);

  useEffect(() => {
    localStorage.setItem('taskhub_portfolio', JSON.stringify(portfolioProjects));
  }, [portfolioProjects]);

  useEffect(() => {
    if (apiKey) {
      localStorage.setItem('openai_api_key', apiKey);
    }
  }, [apiKey]);

  // Step 1: When locked, check ONLY boolean isConfigured via /api/auth (never fetch password hash/salt or private data!)
  useEffect(() => {
    if (isAuthenticated) {
      setIsInitialAuthChecked(true);
      return;
    }

    let mounted = true;
    (async () => {
      const status = await backendCheckAuthStatus();
      if (!mounted) return;
      if (status.ok) {
        if (status.isConfigured && !getStoredCredentials()) {
          // Placeholder marker so LockScreen shows Login (never Setup); real verification happens on /api/auth
          setAuthCredentials({
            loginHash: DEFAULT_LOGIN_HASH,
            hash: 'server-verified',
            salt: 'server-verified',
            updatedAt: new Date().toISOString(),
          });
        }
        setIsInitialAuthChecked(true);
        return;
      }

      // Offline / local Vite dev fallback only
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from('taskhub_state')
            .select('data')
            .eq('key', 'auth')
            .maybeSingle();
          if (mounted && !error && data?.data?.hash && data?.data?.salt) {
            setAuthCredentials(data.data);
            saveStoredCredentials(data.data);
          }
        } catch {}
      }
      if (mounted) setIsInitialAuthChecked(true);
    })();

    return () => {
      mounted = false;
    };
  }, [isAuthenticated]);

  // Step 2: Load private TaskHub data via JWT-authenticated /api/state ONLY after user is authenticated
  useEffect(() => {
    if (!isAuthenticated) return;

    async function loadRemoteData() {
      isInitialRemoteLoad.current = true;
      setIsSyncing(true);
      try {
        const { rows: data, error, unauthorized } = await fetchAllPrivateState();
        if (unauthorized) {
          clearSessionAuthentication();
          setIsAuthenticated(false);
          return;
        }

        if (!error && data && data.length > 0) {
          const tasksRow = data.find((r) => r.key === 'tasks');
          const notesRow = data.find((r) => r.key === 'notes');
          const costsRow = data.find((r) => r.key === 'costs');
          const portfolioRow = data.find((r) => r.key === 'portfolio');
          const authRow = data.find((r) => r.key === 'auth');
          const fixedBillsRow = data.find((r) => r.key === 'fixed_bills');
          const monthlyBillsRow = data.find((r) => r.key === 'monthly_bills');
          const goals2027Row = data.find((r) => r.key === 'goals_2027');
          const goals2027TrackerRow = data.find((r) => r.key === 'goals_2027_tracker');
          const monthlyReportsRow = data.find((r) => r.key === 'monthly_reports');
          const clientReviewsRow = data.find((r) => r.key === CLIENT_REVIEWS_INDEX_KEY);
          const clientUploadsRow = data.find((r) => r.key === CLIENT_UPLOADS_INDEX_KEY);
          const invoicesRow = data.find((r) => r.key === 'invoices');
          if (invoicesRow && Array.isArray(invoicesRow.data)) {
            setInvoices(invoicesRow.data);
            try { localStorage.setItem('taskhub_invoices', JSON.stringify(invoicesRow.data)); } catch {}
          }
          const clientsRow = data.find((r) => r.key === 'clients');
          if (clientsRow && Array.isArray(clientsRow.data)) {
            setClients(clientsRow.data);
            try { localStorage.setItem('taskhub_clients', JSON.stringify(clientsRow.data)); } catch {}
          }
          const emailSettingsRow = data.find((r) => r.key === 'email_settings');
          const mortgageConfigRow = data.find((r) => r.key === 'mortgage_config');
          const mortgagePaymentsRow = data.find((r) => r.key === 'mortgage_payments');

          let effectiveMortgagePayments = mortgagePayments;
          if (mortgageConfigRow?.data && typeof mortgageConfigRow.data === 'object') {
            setMortgageConfig(mortgageConfigRow.data);
            saveStoredMortgageConfig(mortgageConfigRow.data, false);
          }
          if (mortgagePaymentsRow && Array.isArray(mortgagePaymentsRow.data)) {
            effectiveMortgagePayments = mortgagePaymentsRow.data;
            setMortgagePayments(mortgagePaymentsRow.data);
            saveStoredMortgagePayments(mortgagePaymentsRow.data, false);
          }

          if (emailSettingsRow?.data?.resendApiKey) {
            localStorage.setItem('resend_api_key', String(emailSettingsRow.data.resendApiKey));
            if (emailSettingsRow.data.recipientEmail) {
              localStorage.setItem('resend_recipient_email', String(emailSettingsRow.data.recipientEmail));
            }
            if (typeof emailSettingsRow.data.morningBriefEnabled === 'boolean') {
              localStorage.setItem(
                'taskhub_morning_brief_enabled',
                String(emailSettingsRow.data.morningBriefEnabled)
              );
            }
          } else if (localStorage.getItem('resend_api_key')) {
            syncEmailSettingsToCloud();
          }

          if (clientReviewsRow && Array.isArray(clientReviewsRow.data)) {
            setClientReviewsIndex(clientReviewsRow.data);
            saveLocalReviewsIndex(clientReviewsRow.data);
          }

          if (clientUploadsRow && Array.isArray(clientUploadsRow.data)) {
            setClientUploadsIndex(clientUploadsRow.data);
            saveLocalUploadsIndex(clientUploadsRow.data);
          }

          if (tasksRow && Array.isArray(tasksRow.data)) {
            const sanitized = sanitizeTasks(tasksRow.data);
            setTasks(sanitized);
            // Jeśli któreś miały starą notatkę AI, zaktualizuj też w chmurze
            if (JSON.stringify(sanitized) !== JSON.stringify(tasksRow.data)) {
              syncTasksToCloud(sanitized);
            }
          }
          if (notesRow && Array.isArray(notesRow.data)) {
            setNotes(notesRow.data);
          }
          if (costsRow && costsRow.data) {
            const costsVer = localStorage.getItem('taskhub_costs_version');
            if (costsVer === '2026-11-30-v1-zero-costs-on-close' && !localStorage.getItem('taskhub_costs_cloud_synced')) {
              // Nowy miesiąc po zamknięciu - wyzeruj koszty również w chmurze
              setCosts({ zus: 0, tax: 0 });
              localStorage.setItem('taskhub_costs_cloud_synced', 'true');
              syncCostsToCloud({ zus: 0, tax: 0 });
            } else {
              setCosts(costsRow.data);
            }
          }
          if (portfolioRow && Array.isArray(portfolioRow.data)) {
            setPortfolioProjects(portfolioRow.data);
          }
          if (fixedBillsRow && Array.isArray(fixedBillsRow.data)) {
            const normalizedBills = normalizeFixedBills(fixedBillsRow.data);
            setFixedBills(normalizedBills);
            saveStoredFixedBills(normalizedBills);
            if (JSON.stringify(normalizedBills) !== JSON.stringify(fixedBillsRow.data)) {
              await upsertPrivateState('fixed_bills', normalizedBills);
            }
          }
          {
            const remoteBills =
              monthlyBillsRow && monthlyBillsRow.data && typeof monthlyBillsRow.data === 'object'
                ? (monthlyBillsRow.data as MonthlyBillsData)
                : {};
            const { merged: mergedBills, recoveredKeys } = mergeMonthlyBillsSafe(
              remoteBills,
              monthlyBillsRef.current,
              pendingBillMutationsRef.current
            );

            // Bezpieczne wyrównanie nadpłat kredytu DOPIERO po pobraniu i zmergowaniu stanu z chmury
            const { bills: alignedBills, hasChanges: mortgageAligned } = autoAlignMortgageAndBillsOnLoad(
              mergedBills,
              effectiveMortgagePayments
            );
            const finalBills = mortgageAligned ? alignedBills : mergedBills;

            // Kolejkujemy do zapisu w chmurze WYŁĄCZNIE konkretne odzyskane/wyrównane wpisy (nigdy pustego obiektu)
            for (const [k, entry] of recoveredKeys.entries()) {
              if (!pendingBillMutationsRef.current.has(k)) {
                pendingBillMutationsRef.current.set(k, entry);
              }
            }
            if (mortgageAligned) {
              for (const [ym, entries] of Object.entries(alignedBills)) {
                const alignedOverpay = entries?.[MORTGAGE_OVERPAYMENT_BILL_ID];
                const prevOverpay = mergedBills[ym]?.[MORTGAGE_OVERPAYMENT_BILL_ID];
                if (
                  alignedOverpay &&
                  JSON.stringify(alignedOverpay) !== JSON.stringify(prevOverpay)
                ) {
                  const k = `${ym}::${MORTGAGE_OVERPAYMENT_BILL_ID}`;
                  if (!pendingBillMutationsRef.current.has(k)) {
                    pendingBillMutationsRef.current.set(k, alignedOverpay);
                  }
                }
              }
            }

            monthlyBillsRef.current = finalBills;
            setMonthlyBills(finalBills);
            saveStoredMonthlyBills(finalBills);
          }
          if (goals2027Row && Array.isArray(goals2027Row.data)) {
            const cleanedRemote = goals2027Row.data.filter(
              (g: YearlyGoal) => !LEGACY_SEEDED_GOAL_IDS.has(g.id)
            );
            setGoals2027(cleanedRemote);
            if (cleanedRemote.length !== goals2027Row.data.length) {
              await upsertPrivateState('goals_2027', cleanedRemote);
            }
          }
          if (goals2027TrackerRow && goals2027TrackerRow.data) {
            setGoals2027Tracker(normalizeGoals2027Tracker(goals2027TrackerRow.data));
          }
          if (monthlyReportsRow && Array.isArray(monthlyReportsRow.data)) {
            // Merge cloud & local reports by id so no archived month is ever lost
            const localReps = getStoredMonthlyReports();
            const byId = new Map<string, MonthlyReport>();
            for (const r of localReps) byId.set(r.id, r);
            for (const r of monthlyReportsRow.data as MonthlyReport[]) byId.set(r.id, r);
            const mergedReports = Array.from(byId.values()).sort((a, b) =>
              a.year !== b.year ? b.year - a.year : b.month - a.month
            );
            saveAllMonthlyReportsLocal(mergedReports);
            setMonthlyReportsState(mergedReports);
          } else {
            const localReps = getStoredMonthlyReports();
            if (localReps.length > 0) {
              await upsertPrivateState('monthly_reports', localReps);
            }
          }
          if (authRow && authRow.data && authRow.data.hash && authRow.data.salt) {
            setAuthCredentials(authRow.data);
            saveStoredCredentials(authRow.data);
          }
          setCloudSynced(true);
        } else if (data && data.length === 0) {
          await upsertPrivateStateBatch([
            { key: 'tasks', data: tasks },
            { key: 'notes', data: notes },
            { key: 'costs', data: costs },
            { key: 'portfolio', data: portfolioProjects },
            { key: 'fixed_bills', data: fixedBills },
            { key: 'monthly_bills', data: monthlyBills },
            { key: 'goals_2027', data: goals2027 },
            { key: 'goals_2027_tracker', data: goals2027Tracker },
          ]);
          setCloudSynced(true);
        }
      } catch (err) {
        console.warn('Supabase sync notice:', err);
      } finally {
        setIsSyncing(false);
        setIsInitialAuthChecked(true);
        isInitialRemoteLoad.current = false;
        // Jeśli użytkownik zdążył coś kliknąć przed końcem ładowania lub odzyskaliśmy lokalne wpisy — od razu zapisz do chmury!
        if (pendingBillMutationsRef.current.size > 0) {
          void flushMonthlyBillsRef.current();
        }
      }
    }

    loadRemoteData();

    if (!supabase) return;

    // Listen to real-time updates from other devices (e.g. phone <-> pc)
    const channel = supabase
      .channel('schema-db-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'taskhub_state' },
        (payload: any) => {
          if (payload.new && payload.new.key === 'tasks' && Array.isArray(payload.new.data)) {
            setTasks(payload.new.data);
          }
          if (payload.new && payload.new.key === 'notes' && Array.isArray(payload.new.data)) {
            setNotes(payload.new.data);
          }
          if (payload.new && payload.new.key === 'costs' && payload.new.data) {
            setCosts(payload.new.data);
          }
          if (payload.new && payload.new.key === 'portfolio' && Array.isArray(payload.new.data)) {
            setPortfolioProjects(payload.new.data);
          }
          if (payload.new && payload.new.key === 'fixed_bills' && Array.isArray(payload.new.data)) {
            const normalizedBills = normalizeFixedBills(payload.new.data);
            setFixedBills(normalizedBills);
            saveStoredFixedBills(normalizedBills);
          }
          if (payload.new && payload.new.key === 'monthly_bills' && payload.new.data && typeof payload.new.data === 'object') {
            // Ignoruj echa własnych zapisów w locie / świeżo po edycji lokalnej, aby starszy event nigdy nie odznaczył rachunku
            const msSinceLocalEdit = Date.now() - lastLocalMonthlyBillsEditAtRef.current;
            if (
              !monthlyBillsInFlightRef.current &&
              monthlyBillsSyncTimerRef.current === null &&
              pendingBillMutationsRef.current.size === 0 &&
              msSinceLocalEdit > 3000
            ) {
              const incoming = cloneMonthlyBills(payload.new.data as MonthlyBillsData);
              monthlyBillsRef.current = incoming;
              setMonthlyBills(incoming);
              saveStoredMonthlyBills(incoming);
            }
          }
          if (payload.new && payload.new.key === 'goals_2027' && Array.isArray(payload.new.data)) {
            setGoals2027(
              payload.new.data.filter((g: YearlyGoal) => !LEGACY_SEEDED_GOAL_IDS.has(g.id))
            );
          }
          if (payload.new && payload.new.key === 'goals_2027_tracker' && payload.new.data) {
            setGoals2027Tracker(normalizeGoals2027Tracker(payload.new.data));
          }
          if (payload.new && payload.new.key === 'monthly_reports' && Array.isArray(payload.new.data)) {
            saveAllMonthlyReportsLocal(payload.new.data);
            setMonthlyReportsState(payload.new.data);
          }
          if (payload.new && payload.new.key === CLIENT_REVIEWS_INDEX_KEY && Array.isArray(payload.new.data)) {
            setClientReviewsIndex(payload.new.data);
            saveLocalReviewsIndex(payload.new.data);
          }
          if (payload.new && payload.new.key === CLIENT_UPLOADS_INDEX_KEY && Array.isArray(payload.new.data)) {
            setClientUploadsIndex(payload.new.data);
            saveLocalUploadsIndex(payload.new.data);
          }
          if (payload.new && payload.new.key === 'auth' && payload.new.data?.hash) {
            setAuthCredentials(payload.new.data);
            saveStoredCredentials(payload.new.data);
          }
          if (payload.new && payload.new.key === 'mortgage_config' && payload.new.data) {
            setMortgageConfig(payload.new.data);
            saveStoredMortgageConfig(payload.new.data);
          }
          if (payload.new && payload.new.key === 'mortgage_payments' && Array.isArray(payload.new.data)) {
            setMortgagePayments(payload.new.data);
            saveStoredMortgagePayments(payload.new.data);
          }
          if (payload.new && payload.new.key === 'invoices' && Array.isArray(payload.new.data)) {
            setInvoices(payload.new.data);
            try { localStorage.setItem('taskhub_invoices', JSON.stringify(payload.new.data)); } catch {}
          }
          if (payload.new && payload.new.key === 'clients' && Array.isArray(payload.new.data)) {
            setClients(payload.new.data);
            try { localStorage.setItem('taskhub_clients', JSON.stringify(payload.new.data)); } catch {}
          }
        }
      )
      .subscribe();

    return () => {
      if (supabase) {
        supabase.removeChannel(channel);
      }
    };
  }, [isAuthenticated]);

  // Sync helpers (routed through JWT-authenticated /api/state)
  const syncFixedBillsToCloud = useCallback(async (updatedBills: FixedBillItem[]) => {
    if (isInitialRemoteLoad.current) return;
    try {
      const res = await upsertPrivateState('fixed_bills', updatedBills);
      if (res.ok) setCloudSynced(true);
    } catch {}
  }, []);

  const flushMonthlyBillsToCloud = useCallback(async () => {
    if (isInitialRemoteLoad.current) return;
    if (monthlyBillsInFlightRef.current) return;
    if (pendingBillMutationsRef.current.size === 0) return;

    monthlyBillsInFlightRef.current = true;
    try {
      while (pendingBillMutationsRef.current.size > 0) {
        const batch = new Map(pendingBillMutationsRef.current);
        pendingBillMutationsRef.current.clear();

        try {
          const remoteMap = await fetchPrivateStateKeys(['monthly_bills']);
          const remoteRaw = remoteMap.get('monthly_bills');
          const remoteData =
            remoteRaw && typeof remoteRaw === 'object'
              ? (remoteRaw as MonthlyBillsData)
              : monthlyBillsRef.current;

          const { merged } = mergeMonthlyBillsSafe(remoteData, monthlyBillsRef.current, batch);

          const saveRes = await upsertPrivateState('monthly_bills', merged);
          if (!saveRes.ok) {
            throw new Error(saveRes.error || 'Błąd zapisu rachunków');
          }

          const { merged: latestLocal } = mergeMonthlyBillsSafe(
            merged,
            null,
            pendingBillMutationsRef.current
          );
          monthlyBillsRef.current = latestLocal;
          setMonthlyBills(latestLocal);
          saveStoredMonthlyBills(latestLocal);
          setCloudSynced(true);
        } catch (err) {
          console.warn('Nie udało się zapisać opłat do chmury — ponowię automatycznie:', err);
          for (const [k, v] of batch.entries()) {
            if (!pendingBillMutationsRef.current.has(k)) {
              pendingBillMutationsRef.current.set(k, v);
            }
          }
          break;
        }
      }
    } finally {
      monthlyBillsInFlightRef.current = false;
    }
  }, []);

  flushMonthlyBillsRef.current = flushMonthlyBillsToCloud;

  const syncMonthlyBillsToCloud = useCallback(
    (_updatedData: MonthlyBillsData, immediate = false) => {
      lastLocalMonthlyBillsEditAtRef.current = Date.now();
      if (isInitialRemoteLoad.current) return;

      if (monthlyBillsSyncTimerRef.current !== null) {
        window.clearTimeout(monthlyBillsSyncTimerRef.current);
        monthlyBillsSyncTimerRef.current = null;
      }

      if (immediate) {
        void flushMonthlyBillsToCloud();
      } else {
        monthlyBillsSyncTimerRef.current = window.setTimeout(() => {
          monthlyBillsSyncTimerRef.current = null;
          void flushMonthlyBillsToCloud();
        }, 350);
      }
    },
    [flushMonthlyBillsToCloud]
  );

  // Flush any pending debounced or offline bill edits immediately on tab hide, close, or network reconnect
  useEffect(() => {
    const flushPendingBills = () => {
      if (monthlyBillsSyncTimerRef.current !== null) {
        window.clearTimeout(monthlyBillsSyncTimerRef.current);
        monthlyBillsSyncTimerRef.current = null;
      }
      if (pendingBillMutationsRef.current.size > 0) {
        void flushMonthlyBillsToCloud();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPendingBills();
    };
    window.addEventListener('pagehide', flushPendingBills);
    window.addEventListener('online', flushPendingBills);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushPendingBills);
      window.removeEventListener('online', flushPendingBills);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushMonthlyBillsToCloud]);

  const syncGoals2027ToCloud = useCallback(async (updatedGoals: YearlyGoal[]) => {
    if (isInitialRemoteLoad.current) return;
    try {
      const res = await upsertPrivateState('goals_2027', updatedGoals);
      if (res.ok) setCloudSynced(true);
    } catch {}
  }, []);

  const handleUpdateGoals2027 = useCallback(
    (updatedGoals: YearlyGoal[]) => {
      setGoals2027(updatedGoals);
      syncGoals2027ToCloud(updatedGoals);
    },
    [syncGoals2027ToCloud]
  );

  const syncGoals2027TrackerToCloud = useCallback(async (updatedTracker: Goals2027Tracker) => {
    if (isInitialRemoteLoad.current) return;
    try {
      const res = await upsertPrivateState('goals_2027_tracker', updatedTracker);
      if (res.ok) setCloudSynced(true);
    } catch {}
  }, []);

  const handleUpdateGoals2027Tracker = useCallback(
    (updatedTracker: Goals2027Tracker) => {
      setGoals2027Tracker(updatedTracker);
      syncGoals2027TrackerToCloud(updatedTracker);
    },
    [syncGoals2027TrackerToCloud]
  );
  const syncTasksToCloud = useCallback(async (updatedTasks: Task[]) => {
    if (isInitialRemoteLoad.current) return;
    lastLocalCoreEditAtRef.current = Date.now();
    try {
      const res = await upsertPrivateState('tasks', updatedTasks);
      if (res.ok) setCloudSynced(true);
    } catch {
      // fallback to local
    }
  }, []);

  const syncNotesToCloud = useCallback(async (updatedNotes: Note[]) => {
    if (isInitialRemoteLoad.current) return;
    lastLocalCoreEditAtRef.current = Date.now();
    try {
      const res = await upsertPrivateState('notes', updatedNotes);
      if (res.ok) setCloudSynced(true);
    } catch {
      // fallback to local
    }
  }, []);

  const syncCostsToCloud = useCallback(async (updatedCosts: MonthlyCosts) => {
    if (isInitialRemoteLoad.current) return;
    lastLocalCoreEditAtRef.current = Date.now();
    try {
      const res = await upsertPrivateState('costs', updatedCosts);
      if (res.ok) setCloudSynced(true);
    } catch {
      // fallback to local
    }
  }, []);

  const syncPortfolioToCloud = useCallback(async (updatedPortfolio: PortfolioProject[]) => {
    if (isInitialRemoteLoad.current) return;
    try {
      const res = await upsertPrivateState('portfolio', updatedPortfolio);
      if (res.ok) setCloudSynced(true);
    } catch {
      // fallback to local
    }
  }, []);

  const handleSavePortfolio = (updated: PortfolioProject[]) => {
    setPortfolioProjects(updated);
    syncPortfolioToCloud(updated);
  };

  // Financial summary calculation with automatic rollover for uncompleted tasks
  const currentYm = new Date().toISOString().slice(0, 7);
  const currentMonthTasks = tasks.filter((t) => {
    if (t.category === 'personal') return false;
    const ym = t.createdAt ? t.createdAt.slice(0, 7) : '';
    const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
    const startYm = t.startDate ? t.startDate.slice(0, 7) : '';
    if (ym === currentYm || dueYm === currentYm || startYm === currentYm) return true;

    // Automatyczny rollover: nieskończone zlecenia z ubiegłych miesięcy automatycznie przechodzą na nowy miesiąc
    const isUnfinished = t.status !== 'done';
    const originYm = dueYm || ym || startYm;
    if (isUnfinished && originYm && originYm < currentYm) return true;

    return false;
  });

  const monthlyIncome = currentMonthTasks.reduce((sum, t) => sum + (t.price || 0), 0);
  const monthlyPaid = currentMonthTasks
    .filter((t) => t.isPaid || t.status === 'paid')
    .reduce((sum, t) => sum + (t.price || 0), 0);
  const monthlyTotalCosts = (costs.zus || 0) + (costs.tax || 0);
  const monthlyNet = monthlyPaid - monthlyTotalCosts;

  // AI Command Handlers (From JC Studio)
  const handleAiAddTask = (taskData: {
    name: string;
    category?: string;
    status?: Status;
    price?: number;
    startDate?: string;
    endDate?: string;
    dueDate?: string;
    dueTime?: string;
    reminderTime?: string;
    remindByEmail?: boolean;
    recurrence?: TaskRecurrence;
    emailReminderScheduledAt?: string;
    emailReminderSentAt?: string;
    emailReminderId?: string;
    description?: string;
    notes?: string;
    subtasks?: string[];
    stickyColor?: StickyNoteColor;
  }) => {
    const todayStr = new Date().toISOString().split('T')[0];
    const category = taskData.category || (taskData.price ? 'work' : 'personal');
    const resolvedEndDate = taskData.endDate || taskData.dueDate;

    const notesParts: string[] = [];
    if (taskData.notes) notesParts.push(taskData.notes);
    if (taskData.dueTime) notesParts.push(`Godzina: ${taskData.dueTime}`);
    if (taskData.reminderTime) notesParts.push(`Przypomnienie: ${taskData.reminderTime}`);

    const hasReminderIntent =
      Boolean(taskData.remindByEmail) ||
      Boolean(taskData.emailReminderScheduledAt) ||
      /przypom/i.test(taskData.notes || '') ||
      /przypom/i.test(taskData.name || '');

    let scheduledAt = taskData.emailReminderScheduledAt;
    let reminderId = taskData.emailReminderId;

    if (hasReminderIntent && !scheduledAt && !taskData.emailReminderSentAt) {
      const targetDate = calculateReminderTimestamp({
        dueDate: resolvedEndDate || taskData.startDate || todayStr,
        dueTime: taskData.dueTime,
        reminderTime: taskData.reminderTime,
        notes: taskData.notes || taskData.name,
      });
      if (targetDate && targetDate.getTime() > Date.now()) {
        scheduledAt = targetDate.toISOString();
      }
    }

    const isDecision =
      taskData.status === 'todo' ||
      /decyzj|zastanawia|oczekuj.*na decyzj|do decyzji/i.test(taskData.name || '') ||
      /decyzj|zastanawia|oczekuj.*na decyzj|do decyzji/i.test(taskData.notes || '') ||
      /decyzj|zastanawia|oczekuj.*na decyzj|do decyzji/i.test(taskData.description || '');

    const taskStatus: Status = isDecision ? 'todo' : (taskData.status || 'in_progress');
    const uniqueId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const newTask: Task = {
      id: uniqueId,
      title: taskData.name,
      description: taskData.description,
      price: taskData.price,
      startDate: taskData.startDate || todayStr,
      dueDate: resolvedEndDate || todayStr,
      dueTime: taskData.dueTime,
      reminderTime: taskData.reminderTime,
      category,
      priority: 'high',
      status: taskStatus,
      subtasks: (taskData.subtasks || []).map((st, i) => ({
        id: `${uniqueId}-${i}`,
        title: st,
        completed: false,
      })),
      notes: notesParts.length > 0 ? notesParts.join(' • ') : undefined,
      remindByEmail: hasReminderIntent,
      recurrence: taskData.recurrence,
      emailReminderScheduledAt: scheduledAt,
      emailReminderSentAt: taskData.emailReminderSentAt,
      emailReminderId: reminderId,
      createdAt: new Date().toISOString(),
      stickyColor: taskData.stickyColor,
    };

    if (hasReminderIntent && scheduledAt && !taskData.emailReminderSentAt && !reminderId) {
      sendTaskReminderEmail({
        title: taskData.name,
        dueDate: resolvedEndDate || todayStr,
        dueTime: taskData.dueTime,
        reminderTime: taskData.reminderTime,
        notes: notesParts.join(' • '),
        scheduledAt,
        category,
      }).then((res) => {
        if (res.id) {
          setTasks((prev) =>
            prev.map((t) => (t.id === newTask.id ? { ...t, emailReminderId: res.id } : t))
          );
        }
      }).catch((err) => console.error('Błąd auto-harmonogramu powiadomień:', err));
    }
    setTasks((prev) => {
      const updated = [newTask, ...prev];
      syncTasksToCloud(updated);
      return updated;
    });
    triggerAiTaskAddedEffect();
  };

  const handleAiAddTodo = (text: string) => {
    const newNote: Note = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `To-Do (${new Date().toLocaleDateString('pl-PL')})`,
      content: `• ${text}`,
      updatedAt: new Date().toISOString(),
    };
    setNotes((prev) => {
      const updated = [newNote, ...prev];
      syncNotesToCloud(updated);
      return updated;
    });
    triggerAiTaskAddedEffect();
  };

  const handleAiPayBill = (billData: {
    billId?: string;
    name?: string;
    cost?: number;
    paid?: boolean;
    monthKey?: string;
  }): { ok: boolean; label: string; amount: number; monthKey: string } => {
    const now = new Date();
    const targetMonthKey =
      billData.monthKey && /^\d{4}-\d{2}$/.test(billData.monthKey)
        ? billData.monthKey
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const rawName = (billData.name || '').trim();
    const norm = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    const nName = norm(rawName);

    let matchedBill =
      (billData.billId && billData.billId !== 'custom'
        ? fixedBills.find((b) => b.id === billData.billId)
        : undefined) ||
      fixedBills.find((b) => nName && norm(b.title).includes(nName));

    if (!matchedBill && nName) {
      if (/prad|energi|tauron|pge|enea|elektry/.test(nName)) {
        matchedBill = fixedBills.find((b) => b.id === 'electricity');
      } else if (/czynsz|mieszk|wspolnot/.test(nName)) {
        matchedBill = fixedBills.find((b) => b.id === 'rent');
      } else if (/ksiegow|biuro rach|faktur.*ksieg/.test(nName)) {
        matchedBill = fixedBills.find((b) => b.id === 'accounting');
      } else if (/podat|zus|pit|vat|skarbow|urzad/.test(nName)) {
        matchedBill = fixedBills.find((b) => b.id === 'taxes_zus');
      } else if (/nadplat|dyspozycj/.test(nName)) {
        matchedBill = fixedBills.find((b) => b.id === 'mortgage_overpayment');
      } else if (/rata.*kredyt|kredyt.*rat/.test(nName)) {
        matchedBill = fixedBills.find((b) => b.id === 'mortgage_installment');
      }
    }

    const isPaid = billData.paid !== false;

    if (matchedBill) {
      const effectiveMonthKey =
        matchedBill.id === MORTGAGE_OVERPAYMENT_BILL_ID && !billData.monthKey
          ? getOverpaymentBillingMonth(now.toISOString().split('T')[0])
          : targetMonthKey;

      const existingEntry = monthlyBillsRef.current[effectiveMonthKey]?.[matchedBill.id];
      const finalAmount =
        typeof billData.cost === 'number' && !isNaN(billData.cost) && billData.cost > 0
          ? Math.round(billData.cost * 100) / 100
          : existingEntry?.amount && existingEntry.amount > 0
          ? existingEntry.amount
          : matchedBill.defaultAmount || 0;

      handleUpdateMonthlyBill(effectiveMonthKey, matchedBill.id, {
        amount: finalAmount,
        paid: isPaid,
        paidAt: isPaid ? new Date().toISOString() : undefined,
      });

      const displayLabel = matchedBill.id === 'mortgage_overpayment' ? 'Dyspozycja' : matchedBill.title;
      return { ok: true, label: displayLabel, amount: finalAmount, monthKey: effectiveMonthKey };
    }

    // Nieznany rachunek/wydatek -> sprawdź czy nie istnieje już o podobnej nazwie, inaczej dodaj do kosztów miesiąca
    const fallbackLabel = rawName || 'Wydatek';
    const finalAmount =
      typeof billData.cost === 'number' && !isNaN(billData.cost) && billData.cost > 0
        ? Math.round(billData.cost * 100) / 100
        : 0;
    const customId = `ai_cost_${norm(fallbackLabel).replace(/[^a-z0-9]+/g, '_').slice(0, 24)}_${Date.now()}`;
    const newBill: FixedBillItem = {
      id: customId,
      title: fallbackLabel,
      dueDayDescription: `Dodane przez AI (${targetMonthKey})`,
      reminderDayDescription: 'Koszt jednorazowy / dodany głosowo',
      dueDay: now.getDate(),
      reminderDay: now.getDate(),
      category: 'other',
      iconName: 'Receipt',
    };
    handleAddFixedBill(newBill);
    handleUpdateMonthlyBill(targetMonthKey, customId, {
      amount: finalAmount,
      paid: isPaid,
      paidAt: isPaid ? new Date().toISOString() : undefined,
    });
    return { ok: true, label: fallbackLabel, amount: finalAmount, monthKey: targetMonthKey };
  };

  const handleAiAddCost = (costData: { name: string; cost: number; type: 'business' | 'private' }) => {
    handleAiPayBill({
      name: costData.name,
      cost: costData.cost,
      paid: true,
    });
  };

  const handleAiAddMortgageOverpayment = (data: {
    amount: number;
    date?: string;
  }): { ok: boolean; amount: number; billingMonth: string } => {
    const amount = Math.round((Number(data.amount) || 0) * 100) / 100;
    if (amount <= 0) return { ok: false, amount: 0, billingMonth: '' };

    const todayStr = new Date().toISOString().split('T')[0];
    const effectiveDate = data.date && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : todayStr;
    const billingMonth = getOverpaymentBillingMonth(effectiveDate);

    // handleUpdateMonthlyBill automatycznie synchronizuje Kredyt Hipoteczny (payments + capital) i Supabase!
    handleUpdateMonthlyBill(billingMonth, MORTGAGE_OVERPAYMENT_BILL_ID, {
      amount,
      paid: true,
      paidAt: new Date().toISOString(),
    });

    confetti({
      particleCount: 55,
      spread: 65,
      origin: { y: 0.78 },
      colors: ['#f5ede4', '#d99b5a', '#7ec29a', '#b49be2'],
    });

    return { ok: true, amount, billingMonth };
  };

  const handleAiLogGoal2027 = (data: {
    goalType: 'ike' | 'cushion';
    units?: number;
    price?: number;
    monthKey?: string;
  }): { ok: boolean; label: string; detail: string } => {
    const now = new Date();
    const targetYm =
      data.monthKey && /^\d{4}-\d{2}$/.test(data.monthKey)
        ? data.monthKey
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    confetti({
      particleCount: 50,
      spread: 60,
      origin: { y: 0.78 },
      colors: ['#f5ede4', '#d99b5a', '#7ec29a', '#fbbf24'],
    });

    if (data.goalType === 'ike') {
      const addUnits = typeof data.units === 'number' && data.units > 0 ? data.units : 1;
      const unitPrice =
        typeof data.price === 'number' && data.price > 0
          ? data.price
          : goals2027Tracker.ikeLastPrice || 311.6;
      let nextUnitsOut = Math.round(((goals2027Tracker.ikeUnits ?? 2) + addUnits) * 10000) / 10000;

      setGoals2027Tracker((prev) => {
        const currentUnits = prev.ikeUnits ?? 2;
        const currentCost = prev.ikeInvestedCost ?? 590;
        const checkedMonths = prev.ikeCheckedMonths || [];
        const updatedMonths = checkedMonths.includes(targetYm)
          ? checkedMonths
          : [...checkedMonths, targetYm].sort();
        const monthPrices = { ...(prev.ikeMonthPrices || {}) };
        if (!monthPrices[targetYm]) {
          monthPrices[targetYm] = unitPrice;
        }
        const nextUnits = Math.round((currentUnits + addUnits) * 10000) / 10000;
        const nextCost = Math.round((currentCost + addUnits * unitPrice) * 100) / 100;
        nextUnitsOut = nextUnits;
        const updatedTracker: Goals2027Tracker = {
          ...prev,
          ikeCheckedMonths: updatedMonths,
          ikeUnits: nextUnits,
          ikeInvestedCost: nextCost,
          ikeLastPrice: unitPrice,
          ikeMonthPrices: monthPrices,
        };
        syncGoals2027TrackerToCloud(updatedTracker);
        return updatedTracker;
      });

      return {
        ok: true,
        label: 'IKE (S&P 500)',
        detail: `+${addUnits} szt. po ${unitPrice.toFixed(2)} zł (razem ${nextUnitsOut} szt.)`,
      };
    }

    let totalCushionCount = (goals2027Tracker.cushionCheckedMonths || []).includes(targetYm)
      ? (goals2027Tracker.cushionCheckedMonths || []).length
      : (goals2027Tracker.cushionCheckedMonths || []).length + 1;

    setGoals2027Tracker((prev) => {
      const checkedCushion = prev.cushionCheckedMonths || [];
      const updatedCushion = checkedCushion.includes(targetYm)
        ? checkedCushion
        : [...checkedCushion, targetYm].sort();
      totalCushionCount = updatedCushion.length;
      const updatedTracker: Goals2027Tracker = {
        ...prev,
        cushionCheckedMonths: updatedCushion,
      };
      syncGoals2027TrackerToCloud(updatedTracker);
      return updatedTracker;
    });

    return {
      ok: true,
      label: 'Poduszka finansowa',
      detail: `odhaczono ${targetYm} (razem ${(totalCushionCount * 150).toLocaleString('pl-PL')} zł)`,
    };
  };

  const findTaskByFuzzyName = (rawQuery: string): Task | undefined => {
    const norm = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/k/g, 'c')
        .trim();

    const q = norm(rawQuery || '');
    if (!q) return undefined;

    const orderedCandidates = [
      ...tasks.filter((t) => t.status !== 'done'),
      ...tasks.filter((t) => t.status === 'done'),
    ];

    // 1. Bezpośrednie zawieranie
    const direct = orderedCandidates.find((t) => {
      const nt = norm(t.title);
      return nt.includes(q) || q.includes(nt);
    });
    if (direct) return direct;

    // 2. Dopasowanie rdzenia dla polskich odmian (np. "fryzjera" -> "fryzj" pasuje do "Fryzjer")
    const qWords = q.split(/\s+/).filter((w) => w.length >= 3);
    return orderedCandidates.find((t) => {
      const tWords = norm(t.title).split(/\s+/).filter((w) => w.length >= 3);
      return qWords.some((qw) => {
        const qStem = qw.slice(0, Math.min(qw.length, 5));
        return tWords.some((tw) => {
          const tStem = tw.slice(0, Math.min(tw.length, 5));
          return tw.startsWith(qStem) || qw.startsWith(tStem);
        });
      });
    });
  };

  const handleAiUpdateTaskStatus = (data: {
    taskName: string;
    targetStatus: AiTargetStatus;
  }): { ok: boolean; matchedTitle?: string } => {
    const match = findTaskByFuzzyName(data.taskName);
    if (!match) return { ok: false };

    if (data.targetStatus === 'paid') {
      if (!match.isPaid && match.status !== 'paid') {
        handleTogglePaid(match.id);
      }
      confetti({
        particleCount: 55,
        spread: 65,
        origin: { y: 0.78 },
        colors: ['#f5ede4', '#d99b5a', '#7ec29a'],
      });
    } else if (data.targetStatus === 'unpaid') {
      if (match.isPaid || match.status === 'paid') {
        handleTogglePaid(match.id);
      }
    } else if (data.targetStatus === 'done') {
      if (match.category === 'personal' && match.recurrence) {
        handleToggleStatus(match.id);
      } else {
        handleUpdateStatus(match.id, 'done');
        confetti({
          particleCount: 45,
          spread: 55,
          origin: { y: 0.78 },
          colors: ['#f5ede4', '#7ec29a', '#d99b5a'],
        });
      }
    } else if (data.targetStatus === 'in_progress') {
      handleUpdateStatus(match.id, 'in_progress');
    } else if (data.targetStatus === 'todo') {
      handleUpdateStatus(match.id, 'todo');
    } else if (data.targetStatus === 'waiting_for_feedback') {
      if (!match.isWaitingForFeedback) {
        handleToggleWaitingForFeedback(match.id);
      }
    }

    return { ok: true, matchedTitle: match.title };
  };

  const handleAiUpdateTask = async (data: {
    taskName: string;
    price?: number;
    endDate?: string;
    dueTime?: string;
    reminderTime?: string;
    remindByEmail?: boolean;
  }): Promise<{ ok: boolean; matchedTitle?: string; detail?: string }> => {
    const match = findTaskByFuzzyName(data.taskName);
    if (!match) return { ok: false };

    const nextPrice = typeof data.price === 'number' && !isNaN(data.price) ? data.price : match.price;
    const nextDueDate = data.endDate || match.dueDate;
    const nextDueTime = data.dueTime || match.dueTime;
    const nextReminderTime = data.reminderTime !== undefined ? data.reminderTime : match.reminderTime;
    const wantsReminder =
      data.remindByEmail === true ||
      Boolean(match.remindByEmail) ||
      Boolean(data.dueTime && match.category === 'personal');

    let nextScheduledAt = match.emailReminderScheduledAt;
    let nextReminderId = match.emailReminderId;
    let nextSentAt = match.emailReminderSentAt;
    const details: string[] = [];

    if (typeof data.price === 'number' && !isNaN(data.price)) {
      details.push(`cena ${data.price.toLocaleString('pl-PL')} zł`);
    }
    if (data.endDate) details.push(`termin ${data.endDate}`);
    if (data.dueTime) details.push(`godz. ${data.dueTime}`);

    if (wantsReminder && (data.endDate || data.dueTime || data.reminderTime || data.remindByEmail)) {
      if (match.emailReminderId) {
        cancelScheduledTaskEmail(match.emailReminderId).catch(() => {});
      }
      const reminderDate = calculateReminderTimestamp({
        dueDate: nextDueDate,
        dueTime: nextDueTime,
        reminderTime: nextReminderTime,
      });
      if (reminderDate && reminderDate.getTime() > Date.now()) {
        nextScheduledAt = reminderDate.toISOString();
        nextSentAt = undefined;
        const emailRes = await sendTaskReminderEmail({
          title: match.title,
          dueDate: nextDueDate,
          dueTime: nextDueTime,
          reminderTime: nextReminderTime,
          scheduledAt: nextScheduledAt,
          price: nextPrice,
          priority: match.priority || 'high',
          category: match.category,
          notes: match.notes,
        });
        if (emailRes.success) {
          nextReminderId = emailRes.id;
        }
        details.push(`mail ${formatScheduledReminder(reminderDate)}`);
      }
    }

    setTasks((prev) => {
      const updated = prev.map((t) =>
        t.id === match.id
          ? {
              ...t,
              price: nextPrice,
              dueDate: nextDueDate,
              dueTime: nextDueTime,
              reminderTime: nextReminderTime,
              remindByEmail: wantsReminder,
              emailReminderScheduledAt: nextScheduledAt,
              emailReminderSentAt: nextSentAt,
              emailReminderId: nextReminderId,
            }
          : t
      );
      syncTasksToCloud(updated);
      return updated;
    });
    return {
      ok: true,
      matchedTitle: match.title,
      detail: details.length > 0 ? details.join(', ') : 'zaktualizowano',
    };
  };

  const handleAiDeleteTask = (taskName: string): { ok: boolean; matchedTitle?: string; wasPersonal?: boolean } => {
    const match = findTaskByFuzzyName(taskName);
    if (!match) return { ok: false };

    if (match.emailReminderId) {
      cancelScheduledTaskEmail(match.emailReminderId).catch(() => {});
    }
    setTasks((prev) => {
      const updated = prev.filter((t) => t.id !== match.id);
      syncTasksToCloud(updated);
      return updated;
    });
    return { ok: true, matchedTitle: match.title, wasPersonal: match.category === 'personal' };
  };

  const handleAiAddNoteToTask = (taskName: string, text: string): boolean => {
    const taskMatch = findTaskByFuzzyName(taskName);
    if (!taskMatch) return false;

    setTasks((prev) => {
      const updated = prev.map((t) =>
        t.id === taskMatch.id
          ? {
              ...t,
              notes: (t.notes ? `${t.notes} | ` : '') + text,
            }
          : t
      );
      syncTasksToCloud(updated);
      return updated;
    });
    return true;
  };

  const handleAiQuery = (topic: AiQueryTopic): { text: string; spoken: string } => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    if (topic === 'bills') {
      const curEntries = monthlyBills[ym] || {};
      const unpaid = fixedBills.filter((b) => !curEntries[b.id]?.paid);
      if (unpaid.length === 0) {
        return {
          text: '✅ Wszystkie rachunki w tym miesiącu są już opłacone!',
          spoken: 'Wszystkie rachunki w tym miesiącu są już opłacone.',
        };
      }
      const names = unpaid.map((b) => (b.id === 'mortgage_overpayment' ? 'Dyspozycja' : b.title)).join(', ');
      return {
        text: `💳 Do opłacenia (${unpaid.length}): ${names}`,
        spoken: `W tym miesiącu zostało ${unpaid.length} nieopłaconych rachunków: ${names}.`,
      };
    }

    if (topic === 'today') {
      const activeWork = tasks.filter((t) => t.category !== 'personal' && t.status === 'in_progress');
      const activePersonal = tasks.filter((t) => t.category === 'personal' && t.status !== 'done');
      const workList = activeWork.slice(0, 4).map((t) => t.title).join(', ');
      const personalList = activePersonal.slice(0, 4).map((t) => t.title).join(', ');
      const parts: string[] = [];
      if (activeWork.length > 0) parts.push(`Zlecenia w toku (${activeWork.length}): ${workList}`);
      if (activePersonal.length > 0) parts.push(`Karteczki (${activePersonal.length}): ${personalList}`);
      if (parts.length === 0) {
        return {
          text: '✨ Brak zaległych spraw ani zleceń w toku.',
          spoken: 'Nie masz teraz żadnych aktywnych spraw ani zleceń w toku.',
        };
      }
      const joined = parts.join(' • ');
      return { text: `📋 ${joined}`, spoken: joined };
    }

    if (topic === 'goals') {
      const ikeUnits = goals2027Tracker.ikeUnits ?? 2;
      const ikePrice = goals2027Tracker.ikeLastPrice ?? 311.6;
      const ikeValue = Math.round(ikeUnits * ikePrice);
      const cushionSum = (goals2027Tracker.cushionCheckedMonths?.length || 0) * 150;
      const overpayments = mortgagePayments.filter((p) => (p.overpayment || 0) > 0);
      const avgOverpay =
        overpayments.length > 0
          ? Math.round(overpayments.reduce((s, p) => s + (p.overpayment || 0), 0) / overpayments.length)
          : 0;
      const msg = `IKE: ${ikeUnits} szt. (~${ikeValue.toLocaleString('pl-PL')} zł), Poduszka: ${cushionSum.toLocaleString('pl-PL')} zł, Śr. nadpłata: ${avgOverpay.toLocaleString('pl-PL')} zł/mies.`;
      return { text: `🎯 Cele 2027 — ${msg}`, spoken: `Cele na 2027. ${msg}` };
    }

    if (topic === 'mortgage') {
      const totalOverpaid = mortgagePayments.reduce((s, p) => s + (p.overpayment || 0), 0);
      const remaining = Math.round(mortgageConfig.currentRemainingCapital ?? mortgageConfig.originalAmount);
      const msg = `Pozostały kapitał kredytu: ${remaining.toLocaleString('pl-PL')} zł (łącznie nadpłacono ${totalOverpaid.toLocaleString('pl-PL')} zł).`;
      return { text: `🏠 ${msg}`, spoken: msg };
    }

    // default: summary
    const spoken = `Przychód w tym miesiącu to ${Math.round(monthlyIncome)} zł, opłacono ${Math.round(monthlyPaid)} zł, koszty ${Math.round(monthlyTotalCosts)} zł, na czysto ${Math.round(monthlyNet)} zł.`;
    const text = `📊 Przychód: ${Math.round(monthlyIncome).toLocaleString('pl-PL')} zł | Opłacono: ${Math.round(monthlyPaid).toLocaleString('pl-PL')} zł | Koszty: ${Math.round(monthlyTotalCosts).toLocaleString('pl-PL')} zł | Na czysto: ${Math.round(monthlyNet).toLocaleString('pl-PL')} zł`;
    return { text, spoken };
  };

  // Task Actions
  const handleToggleStatus = (id: string) => {
    setTasks((prev) => {
      const updated = prev.map((t) => {
        if (t.id === id) {
          // Cykliczna karteczka osobista: odhaczenie automatycznie przesuwa na kolejny termin i planuje następny e-mail
          if (t.category === 'personal' && t.recurrence && t.status !== 'done') {
            const nextDueDate = computeNextRecurringDate(t.dueDate, t.recurrence);
            if (t.emailReminderId) {
              cancelScheduledTaskEmail(t.emailReminderId).catch(() => {});
            }
            let nextScheduledIso: string | undefined = undefined;
            if (t.remindByEmail) {
              const nextReminder = calculateReminderTimestamp({
                dueDate: nextDueDate,
                dueTime: t.dueTime,
                reminderTime: t.reminderTime,
              });
              if (nextReminder && nextReminder.getTime() > Date.now()) {
                nextScheduledIso = nextReminder.toISOString();
                sendTaskReminderEmail({
                  title: t.title,
                  dueDate: nextDueDate,
                  dueTime: t.dueTime,
                  reminderTime: t.reminderTime,
                  notes: t.notes,
                  description: t.description,
                  priority: t.priority,
                  category: t.category,
                  scheduledAt: nextScheduledIso,
                })
                  .then((res) => {
                    if (res.id) {
                      setTasks((cur) =>
                        cur.map((item) =>
                          item.id === t.id ? { ...item, emailReminderId: res.id } : item
                        )
                      );
                    }
                  })
                  .catch(() => {});
              }
            }
            confetti({
              particleCount: 40,
              spread: 55,
              origin: { y: 0.78 },
              colors: ['#f5ede4', '#7ec29a', '#d99b5a'],
            });
            return {
              ...t,
              dueDate: nextDueDate,
              status: 'in_progress' as Status,
              emailReminderScheduledAt: nextScheduledIso,
              emailReminderSentAt: undefined,
              emailReminderId: undefined,
            };
          }

          // Przełączanie statusu realizacji: jeśli gotowe -> w toku; w przeciwnym razie -> gotowe
          const isDone = t.status === 'done';
          const newStatus: Status = isDone ? 'in_progress' : 'done';
          const isPaid = isTaskPaid(t);
          return {
            ...t,
            status: newStatus,
            isPaid,
            completedAt: newStatus === 'done' ? (t.completedAt || new Date().toISOString()) : undefined,
          };
        }
        return t;
      });
      syncTasksToCloud(updated);
      return updated;
    });
  };

  const checkBusinessGoalCelebration = (prevTasksList: Task[], nextTasksList: Task[]) => {
    const sumPaid = (list: Task[]) =>
      list
        .filter((t) => t.category !== 'personal' && isTaskPaid(t))
        .reduce((sum, t) => sum + (Number(t.price) || 0), 0);

    const prevPaid = sumPaid(prevTasksList);
    const nextPaid = sumPaid(nextTasksList);

    if (prevPaid < BUSINESS_GOAL_TARGET && nextPaid >= BUSINESS_GOAL_TARGET) {
      triggerBusinessGoalFireworks(nextPaid);
      const surplus = nextPaid - BUSINESS_GOAL_TARGET;
      setAutoReportNotice(
        surplus > 0
          ? `🎆 Cel biznesowy ${BUSINESS_GOAL_TARGET.toLocaleString('pl-PL')} zł rozbity! Zrealizowano ${nextPaid.toLocaleString('pl-PL')} zł (+${surplus.toLocaleString('pl-PL')} zł ponad cel)!`
          : `🎆 Cel biznesowy ${BUSINESS_GOAL_TARGET.toLocaleString('pl-PL')} zł został osiągnięty! Gratulacje!`
      );
    }
  };

  const handleTogglePaid = (id: string) => {
    setTasks((prev) => {
      const updated = prev.map((t) => {
        if (t.id === id) {
          const currentlyPaid = isTaskPaid(t);
          const nextPaid = !currentlyPaid;
          // Płatność jest w 100% niezależna od statusu realizacji
          let currentExecutionStatus: Status = t.status;
          if (t.status === 'paid') {
            currentExecutionStatus = t.completedAt ? 'done' : 'in_progress';
          }
          return {
            ...t,
            status: currentExecutionStatus,
            isPaid: nextPaid,
            paidAt: nextPaid ? (t.paidAt || new Date().toISOString()) : undefined,
          };
        }
        return t;
      });
      checkBusinessGoalCelebration(prev, updated);
      syncTasksToCloud(updated);
      return updated;
    });
  };

  const handleUpdateStatus = (id: string, status: Status) => {
    setTasks((prev) => {
      const updated = prev.map((t) => {
        if (t.id === id) {
          const isPaid = isTaskPaid(t);
          return {
            ...t,
            status,
            isPaid,
            completedAt: status === 'done' ? (t.completedAt || new Date().toISOString()) : undefined,
          };
        }
        return t;
      });
      syncTasksToCloud(updated);
      return updated;
    });
  };

  const handleToggleWaitingForFeedback = (id: string) => {
    setTasks((prev) => {
      const updated = prev.map((t) =>
        t.id === id ? { ...t, isWaitingForFeedback: !t.isWaitingForFeedback } : t
      );
      syncTasksToCloud(updated);
      return updated;
    });
  };

  const handleToggleSubtask = (taskId: string, subtaskId: string) => {
    const updated = tasks.map((t) => {
      if (t.id === taskId) {
        const updatedSubtasks = t.subtasks.map((st) =>
          st.id === subtaskId ? { ...st, completed: !st.completed } : st
        );
        return { ...t, subtasks: updatedSubtasks };
      }
      return t;
    });
    setTasks(updated);
    syncTasksToCloud(updated);
  };

  const handleSaveTask = (taskData: Omit<Task, 'id' | 'createdAt'> & { id?: string }) => {
    let updated: Task[];
    if (taskData.id) {
      updated = tasks.map((t) => {
        if (t.id === taskData.id) {
          const isNewlyCompleted =
            taskData.status === 'done' && (!t.completedAt || t.status !== 'done');
          const isPaid = taskData.isPaid !== undefined ? taskData.isPaid : Boolean(t.isPaid || t.status === 'paid');
          const resolvedPrice = taskData.price !== undefined ? taskData.price : t.price;
          const resolvedDue = taskData.dueDate !== undefined ? taskData.dueDate : t.dueDate;
          const stillNeedsDetails =
            taskData.needsDetails !== undefined
              ? taskData.needsDetails
              : t.needsDetails && !resolvedPrice && !resolvedDue;
          return {
            ...t,
            ...taskData,
            needsDetails: stillNeedsDetails ? true : undefined,
            isPaid,
            paidAt: isPaid ? (t.paidAt || new Date().toISOString()) : undefined,
            completedAt: isNewlyCompleted ? new Date().toISOString() : taskData.completedAt || t.completedAt,
          };
        }
        return t;
      });
    } else {
      const isPaid = Boolean(taskData.isPaid || taskData.status === 'paid');
      const newTask: Task = {
        id: Date.now().toString(),
        title: taskData.title,
        description: taskData.description,
        price: taskData.price,
        startDate: taskData.startDate,
        dueDate: taskData.dueDate,
        category: taskData.category,
        priority: taskData.priority,
        status: defaultStatusForNewTask || taskData.status || 'in_progress',
        isPaid,
        paidAt: isPaid ? new Date().toISOString() : undefined,
        isWaitingForFeedback: Boolean(taskData.isWaitingForFeedback),
        notes: taskData.notes,
        remindByEmail: taskData.remindByEmail,
        emailReminderSentAt: taskData.emailReminderSentAt,
        emailReminderScheduledAt: taskData.emailReminderScheduledAt,
        emailReminderId: taskData.emailReminderId,
        subtasks: taskData.subtasks || [],
        createdAt: new Date().toISOString(),
        completedAt: taskData.status === 'done' ? new Date().toISOString() : undefined,
        stickyColor: taskData.stickyColor,
      };
      updated = [newTask, ...tasks];
    }
    checkBusinessGoalCelebration(tasks, updated);
    setTasks(updated);
    syncTasksToCloud(updated);
  };

  const handleQuickUpdateTaskDetails = (
    taskId: string,
    updates: { price?: number; startDate?: string; dueDate?: string; needsDetails?: boolean }
  ) => {
    setTasks((prev) => {
      const updated = prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              ...(updates.price !== undefined ? { price: updates.price } : {}),
              ...(updates.startDate !== undefined ? { startDate: updates.startDate } : {}),
              ...(updates.dueDate !== undefined ? { dueDate: updates.dueDate } : {}),
              needsDetails: updates.needsDetails === false ? undefined : t.needsDetails,
            }
          : t
      );
      syncTasksToCloud(updated);
      return updated;
    });
  };

  const handleDeleteTask = (id: string) => {
    const updated = tasks.filter((t) => t.id !== id);
    setTasks(updated);
    syncTasksToCloud(updated);
  };

  const handleOpenEdit = (task: Task) => {
    if (!task) return;
    setEditingTask(task);
    setIsTaskModalOpen(true);
  };

  const handleOpenNew = (status: Status = 'in_progress', category?: string) => {
    setDefaultStatusForNewTask(status);
    setDefaultCategoryForNewTask(category || (currentView === 'personal' ? 'personal' : 'work'));
    setEditingTask(null);
    setIsTaskModalOpen(true);
  };

  // Costs Save
  const handleSaveCosts = (newCosts: MonthlyCosts) => {
    setCosts(newCosts);
    syncCostsToCloud(newCosts);
  };

  // Zakończenie miesiąca (awaryjny tryb ręczny — wywołuje ten sam idempotentny endpoint serwerowy co Vercel Cron)
  const handleCloseMonth = useCallback(
    async (year: number, month: number): Promise<MonthlyReport | null> => {
      const ym = `${year}-${String(month).padStart(2, '0')}`;
      let nextYear = year;
      let nextMonth = month + 1;
      if (nextMonth > 12) {
        nextMonth = 1;
        nextYear += 1;
      }
      const nextYm = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;

      // 1. Prefer authoritative server-side idempotent close (/api/cron-close-month) — writes month_closed event too
      try {
        const res = await fetch('/api/cron-close-month', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ year, month, source: 'manual' }),
        });

        if (res.ok) {
          const json = await res.json();
          if (json?.alreadyClosed) {
            const existing = json.report || monthlyReportsState.find((r) => r.id === `report-${ym}`) || null;
            setAutoReportNotice(
              `Miesiąc ${POLISH_MONTH_NAMES[month - 1]} ${year} był już wcześniej zamknięty — nie utworzono duplikatu raportu.`
            );
            return existing;
          }

          if (json?.closed && json.report) {
            lastLocalCoreEditAtRef.current = Date.now();
            if (Array.isArray(json.tasks)) {
              setTasks(json.tasks);
              try { localStorage.setItem('taskhub_tasks', JSON.stringify(json.tasks)); } catch {}
            }
            if (json.costs) {
              setCosts(json.costs);
              try { localStorage.setItem('taskhub_costs', JSON.stringify(json.costs)); } catch {}
            }
            if (json.monthlyBills) {
              monthlyBillsRef.current = json.monthlyBills;
              setMonthlyBills(json.monthlyBills);
              saveStoredMonthlyBills(json.monthlyBills);
            }
            if (Array.isArray(json.monthlyReports)) {
              saveAllMonthlyReportsLocal(json.monthlyReports);
              setMonthlyReportsState(json.monthlyReports);
            }

            confetti({
              particleCount: 90,
              spread: 80,
              origin: { y: 0.6 },
              colors: ['#d99b5a', '#7ec29a', '#f5ede4', '#c084fc'],
            });

            setAutoReportNotice(
              `Miesiąc ${json.report.monthName} został zamknięty! Zarchiwizowano ${json.cleanedCount ?? 0} ukończonych zleceń, a ${json.carriedCount ?? 0} aktywnych przeszło na ${POLISH_MONTH_NAMES[nextMonth - 1]} ${nextYear} z zachowaniem terminów i statusów. 📑`
            );
            return json.report as MonthlyReport;
          }
        }
      } catch {
        // Fallback below only for offline/local Vite dev without Vercel serverless routes
      }

      // Local fallback (idempotent, preserves active task deadlines & statuses)
      const existingClosed = getStoredMonthlyReports().find(
        (r) => r.id === `report-${ym}` && (r.isClosedMonth === true || r.isAutoGenerated === true)
      );
      if (existingClosed) {
        setAutoReportNotice(
          `Miesiąc ${POLISH_MONTH_NAMES[month - 1]} ${year} był już wcześniej zamknięty — nie utworzono duplikatu raportu.`
        );
        return existingClosed;
      }

      const report: MonthlyReport = {
        ...generateMonthlyReport(year, month, tasks, costs, true),
        isClosedMonth: true,
        closedBy: 'manual',
      };
      const updatedReports = saveMonthlyReport(report);
      setMonthlyReportsState(updatedReports);

      const updatedTasks: Task[] = [];
      let cleanedCount = 0;
      let carriedCount = 0;

      for (const t of tasks) {
        if (t.category === 'personal') {
          updatedTasks.push(t);
          continue;
        }

        const isFinished = t.status === 'done' || t.status === 'paid';
        const createdYm = t.createdAt ? t.createdAt.slice(0, 7) : '';
        const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
        const startYm = t.startDate ? t.startDate.slice(0, 7) : '';
        const compYm = t.completedAt ? t.completedAt.slice(0, 7) : '';
        const originYm = dueYm || createdYm || startYm || compYm;
        const isBelongingToClosedMonthOrPrior = originYm ? originYm <= ym : true;

        if (isBelongingToClosedMonthOrPrior) {
          if (isFinished) {
            cleanedCount++;
            continue;
          }
          carriedCount++;
          updatedTasks.push({
            ...t,
            isCarriedOver: true,
            carriedOverFromMonth: t.carriedOverFromMonth || ym,
            originalDueDate: t.originalDueDate || t.dueDate,
          });
          continue;
        }

        updatedTasks.push(t);
      }

      setTasks(updatedTasks);
      await syncTasksToCloud(updatedTasks);

      const zeroedCosts: MonthlyCosts = { zus: 0, tax: 0 };
      setCosts(zeroedCosts);
      localStorage.setItem('taskhub_costs', JSON.stringify(zeroedCosts));
      await syncCostsToCloud(zeroedCosts);

      const nowIso = new Date().toISOString();
      const defaultNextMonthBills = buildDefaultMonthBills(fixedBills);
      const existingNext = monthlyBillsRef.current[nextYm] || {};
      const mergedNextMonthBills: Record<string, MonthlyBillEntry> = { ...existingNext };
      for (const [bId, bEntry] of Object.entries(defaultNextMonthBills)) {
        if (!mergedNextMonthBills[bId]) {
          const stamped: MonthlyBillEntry = { ...bEntry, updatedAt: nowIso };
          mergedNextMonthBills[bId] = stamped;
          pendingBillMutationsRef.current.set(`${nextYm}::${bId}`, stamped);
        }
      }
      const nextBillsState: MonthlyBillsData = {
        ...monthlyBillsRef.current,
        [nextYm]: mergedNextMonthBills,
      };
      monthlyBillsRef.current = nextBillsState;
      setMonthlyBills(nextBillsState);
      saveStoredMonthlyBills(nextBillsState);
      syncMonthlyBillsToCloud(nextBillsState, true);

      confetti({
        particleCount: 90,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#d99b5a', '#7ec29a', '#f5ede4', '#c084fc'],
      });

      setAutoReportNotice(
        `Miesiąc ${report.monthName} został zamknięty! Zarchiwizowano ${cleanedCount} ukończonych zleceń, a ${carriedCount} aktywnych przeszło na ${POLISH_MONTH_NAMES[nextMonth - 1]} ${nextYear} z zachowaniem terminów i statusów. 📑`
      );

      return report;
    },
    [tasks, costs, fixedBills, monthlyReportsState, syncTasksToCloud, syncCostsToCloud, syncMonthlyBillsToCloud]
  );

  // Fixed Monthly Bills Actions
  const handleUpdateMonthlyBill = useCallback(
    (
      monthKey: string,
      billId: string,
      entry: { amount?: number; paid?: boolean; paidAt?: string; notes?: string }
    ) => {
      const prev = monthlyBillsRef.current;
      const monthData = prev[monthKey] || {};
      const existingEntry = monthData[billId] || { amount: 0, paid: false };
      const updatedEntry: MonthlyBillEntry = {
        ...existingEntry,
        ...entry,
        updatedAt: new Date().toISOString(),
      };
      const updatedMonth = {
        ...monthData,
        [billId]: updatedEntry,
      };
      const updated: MonthlyBillsData = {
        ...prev,
        [monthKey]: updatedMonth,
      };

      pendingBillMutationsRef.current.set(`${monthKey}::${billId}`, updatedEntry);
      monthlyBillsRef.current = updated;
      setMonthlyBills(updated);
      saveStoredMonthlyBills(updated);
      // Natychmiastowy zapis w chmurze przy kliknięciu "Opłacono", a debounce przy wpisywaniu kwoty
      syncMonthlyBillsToCloud(updated, entry.paid !== undefined);

      // Dwukierunkowa synchronizacja: Moje Sprawy -> Kredyt Hipoteczny
      if (billId === MORTGAGE_OVERPAYMENT_BILL_ID) {
        const syncRes = syncMonthlyBillToMortgagePayment(monthKey, updatedEntry, mortgagePayments, mortgageConfig);
        if (syncRes.changed) {
          setMortgagePayments(syncRes.payments);
          setMortgageConfig(syncRes.config);
        }
      }
    },
    [syncMonthlyBillsToCloud, mortgagePayments, mortgageConfig]
  );

  const handleAddFixedBill = useCallback(
    (newBill: FixedBillItem) => {
      setFixedBills((prev) => {
        const updated = [...prev, newBill];
        saveStoredFixedBills(updated);
        syncFixedBillsToCloud(updated);
        return updated;
      });
    },
    [syncFixedBillsToCloud]
  );

  const handleDeleteFixedBill = useCallback(
    (billId: string) => {
      setFixedBills((prev) => {
        const updated = prev.filter((b) => b.id !== billId);
        saveStoredFixedBills(updated);
        syncFixedBillsToCloud(updated);
        return updated;
      });
    },
    [syncFixedBillsToCloud]
  );

  // Export / Import
  const handleExportData = () => {
    const backup = {
      tasks,
      notes,
      costs,
      fixedBills,
      monthlyBills,
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jc-studio-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        if (Array.isArray(data.tasks)) {
          setTasks(data.tasks);
          syncTasksToCloud(data.tasks);
        }
        if (Array.isArray(data.notes)) {
          setNotes(data.notes);
          syncNotesToCloud(data.notes);
        }
        if (data.costs) {
          setCosts(data.costs);
          syncCostsToCloud(data.costs);
        }
        if (Array.isArray(data.fixedBills)) {
          const normalizedBills = normalizeFixedBills(data.fixedBills);
          setFixedBills(normalizedBills);
          saveStoredFixedBills(normalizedBills);
          syncFixedBillsToCloud(normalizedBills);
        }
        if (data.monthlyBills && typeof data.monthlyBills === 'object') {
          const importedBills = cloneMonthlyBills(data.monthlyBills as MonthlyBillsData);
          const nowIso = new Date().toISOString();
          for (const [ym, entries] of Object.entries(importedBills)) {
            for (const [bId, bEntry] of Object.entries(entries)) {
              const stamped: MonthlyBillEntry = { ...bEntry, updatedAt: bEntry.updatedAt || nowIso };
              importedBills[ym][bId] = stamped;
              pendingBillMutationsRef.current.set(`${ym}::${bId}`, stamped);
            }
          }
          monthlyBillsRef.current = importedBills;
          setMonthlyBills(importedBills);
          saveStoredMonthlyBills(importedBills);
          syncMonthlyBillsToCloud(importedBills, true);
        }
        alert('Kopia zapasowa została pomyślnie zaimportowana!');
      } catch {
        alert('Błąd podczas odczytu pliku kopii zapasowej.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Filtering and sorting for views (domyślnie sortowane od najbliższego terminu DDL)
  const todayStr = new Date().toISOString().split('T')[0];
  const todayTasks = sortTasksByClosestDeadline(
    tasks.filter((t) => t.dueDate === todayStr || t.status === 'in_progress')
  );
  const completedToday = todayTasks.filter((t) => t.status === 'done').length;

  const filteredTasks = sortTasksByClosestDeadline(
    tasks.filter((task) => {
      if (currentView === 'today') {
        const isDueToday = task.dueDate === todayStr;
        const isInProgress = task.status === 'in_progress';
        if (!isDueToday && !isInProgress) return false;
      }

      if (currentView === 'all') {
        // Tylko zlecenia i projekty komercyjne - wykluczamy sprawy osobiste
        if (task.category === 'personal') return false;
      }

      if (currentView === 'personal') {
        // Tylko sprawy osobiste
        if (task.category !== 'personal') return false;
      }

      if (selectedCategory && task.category !== selectedCategory) {
        return false;
      }

      if (statusFilter === 'in_progress' && task.status !== 'in_progress') return false;
      if (statusFilter === 'todo' && task.status !== 'todo') return false;
      if (statusFilter === 'done' && task.status !== 'done') return false;
      if (statusFilter === 'paid' && !(task.isPaid || task.status === 'paid')) return false;

      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchTitle = task.title.toLowerCase().includes(query);
        const matchDesc = task.description?.toLowerCase().includes(query);
        const matchNotes = task.notes?.toLowerCase().includes(query);
        const matchPrice = task.price?.toString().includes(query);
        const matchDate = task.dueDate?.includes(query);
        return matchTitle || matchDesc || matchNotes || matchPrice || matchDate;
      }

      return true;
    })
  );

  const clientReviewsByTaskId = React.useMemo(() => {
    const map: Record<string, ClientReviewIndexItem> = {};
    for (const item of clientReviewsIndex) {
      map[item.taskId] = item;
    }
    return map;
  }, [clientReviewsIndex]);

  const unreadClientReviewAlerts = React.useMemo(() => {
    return clientReviewsIndex.filter((rev) => {
      if (!rev.lastClientActivityAt) return false;
      if (rev.status !== 'approved' && rev.status !== 'changes_requested') return false;
      return seenClientReviewsMap[rev.token] !== rev.lastClientActivityAt;
    });
  }, [clientReviewsIndex, seenClientReviewsMap]);

  const markClientReviewSeen = (rev: ClientReviewIndexItem) => {
    if (!rev.lastClientActivityAt) return;
    setSeenClientReviewsMap((prev) => {
      if (prev[rev.token] === rev.lastClientActivityAt) return prev;
      const next = { ...prev, [rev.token]: rev.lastClientActivityAt! };
      try {
        localStorage.setItem('taskhub_seen_client_reviews', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const openClientReviewByIndex = (rev: ClientReviewIndexItem) => {
    markClientReviewSeen(rev);
    const matchedTask =
      tasks.find((t) => t.id === rev.taskId) || {
        id: rev.taskId,
        title: rev.projectTitle,
        category: 'work',
        priority: 'medium',
        status: 'in_progress',
        subtasks: [],
        createdAt: rev.updatedAt,
      };
    setReviewModalState({ task: matchedTask, token: rev.token });
  };

  const unreadClientUploadAlerts = React.useMemo(() => {
    return clientUploadsIndex.filter((up) => {
      if (!up.lastUploadAt || up.status !== 'received') return false;
      return seenClientUploadsMap[up.token] !== up.lastUploadAt;
    });
  }, [clientUploadsIndex, seenClientUploadsMap]);

  const markClientUploadSeen = (up: ClientUploadIndexItem) => {
    if (!up.lastUploadAt) return;
    setSeenClientUploadsMap((prev) => {
      if (prev[up.token] === up.lastUploadAt) return prev;
      const next = { ...prev, [up.token]: up.lastUploadAt! };
      try {
        localStorage.setItem('taskhub_seen_client_uploads', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Refresh client reviews & uploads index (and auto-pull new renders from Google Drive folders!) whenever tab regains focus or entering Portfolio Manager
  const lastDriveAutoSyncAtRef = useRef<number>(0);
  const triggerDriveAutoSync = useCallback(() => {
    if (!isAuthenticated) return;
    const nowMs = Date.now();
    if (nowMs - lastDriveAutoSyncAtRef.current < 20000) return;
    lastDriveAutoSyncAtRef.current = nowMs;

    fetch('/api/drive-bridge', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ action: 'sync_all_from_drive' }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok && Array.isArray(data.index) && data.totalAdded > 0) {
          setClientReviewsIndex(data.index);
          saveLocalReviewsIndex(data.index);
        }
      })
      .catch(() => {});
  }, [isAuthenticated]);

  // Live authenticated refresh via /api/state (keeps panel in sync with Muse MCP & other devices even with strict Supabase RLS!)
  const refreshCoreStateFromCloud = useCallback(async (force = false) => {
    if (!isAuthenticated || isInitialRemoteLoad.current) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastCoreRefreshAtRef.current < 4000) return;
    if (nowMs - lastLocalCoreEditAtRef.current < 4000) return;
    lastCoreRefreshAtRef.current = nowMs;

    try {
      const map = await fetchPrivateStateKeys([
        'tasks',
        'invoices',
        'clients',
        'monthly_bills',
        'costs',
        'notes',
        'mortgage_config',
        'mortgage_payments',
      ]);
      // Re-check after network fetch so we never clobber an edit made while the request was in flight
      if (Date.now() - lastLocalCoreEditAtRef.current < 4000) return;

      const remoteTasks = map.get('tasks');
      if (Array.isArray(remoteTasks)) {
        const sanitized = sanitizeTasks(remoteTasks);
        setTasks((prev) =>
          JSON.stringify(prev) === JSON.stringify(sanitized) ? prev : sanitized
        );
      }

      const remoteInvoices = map.get('invoices');
      if (Array.isArray(remoteInvoices)) {
        setInvoices((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(remoteInvoices)) return prev;
          try { localStorage.setItem('taskhub_invoices', JSON.stringify(remoteInvoices)); } catch {}
          return remoteInvoices;
        });
      }

      const remoteClients = map.get('clients');
      if (Array.isArray(remoteClients)) {
        setClients((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(remoteClients)) return prev;
          try { localStorage.setItem('taskhub_clients', JSON.stringify(remoteClients)); } catch {}
          return remoteClients;
        });
      }

      const remoteCosts = map.get('costs');
      if (remoteCosts && typeof remoteCosts === 'object') {
        setCosts((prev) => (JSON.stringify(prev) === JSON.stringify(remoteCosts) ? prev : remoteCosts));
      }

      const remoteNotes = map.get('notes');
      if (Array.isArray(remoteNotes)) {
        setNotes((prev) => (JSON.stringify(prev) === JSON.stringify(remoteNotes) ? prev : remoteNotes));
      }

      const remoteBills = map.get('monthly_bills');
      if (
        remoteBills &&
        typeof remoteBills === 'object' &&
        !monthlyBillsInFlightRef.current &&
        monthlyBillsSyncTimerRef.current === null &&
        pendingBillMutationsRef.current.size === 0 &&
        Date.now() - lastLocalMonthlyBillsEditAtRef.current > 4000
      ) {
        const incoming = cloneMonthlyBills(remoteBills as MonthlyBillsData);
        if (JSON.stringify(monthlyBillsRef.current) !== JSON.stringify(incoming)) {
          monthlyBillsRef.current = incoming;
          setMonthlyBills(incoming);
          saveStoredMonthlyBills(incoming);
        }
      }

      const isRecentMortgageEdit = Date.now() - lastMortgageWriteAtRef.current < 5000;
      const remoteMortgageCfg = map.get('mortgage_config');
      if (!isRecentMortgageEdit && remoteMortgageCfg && typeof remoteMortgageCfg === 'object') {
        setMortgageConfig((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(remoteMortgageCfg)) return prev;
          saveStoredMortgageConfig(remoteMortgageCfg, false);
          return remoteMortgageCfg;
        });
      }

      const remoteMortgagePmts = map.get('mortgage_payments');
      if (!isRecentMortgageEdit && Array.isArray(remoteMortgagePmts)) {
        setMortgagePayments((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(remoteMortgagePmts)) return prev;
          saveStoredMortgagePayments(remoteMortgagePmts, false);
          return remoteMortgagePmts;
        });
      }
    } catch {}
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const refreshAllData = () => {
      void refreshCoreStateFromCloud(false);
      fetchReviewsIndexFromCloud().then((list) => {
        setClientReviewsIndex(list);
      });
      fetchUploadsIndexFromCloud().then((list) => {
        setClientUploadsIndex(list);
      });
      triggerDriveAutoSync();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshAllData();
    };
    // Initial Drive check shortly after login + 20s live state sync + 60s Drive check while tab is visible
    const initialTimer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') triggerDriveAutoSync();
    }, 2500);
    const coreSyncInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshCoreStateFromCloud(false);
    }, 20000);
    const driveInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') triggerDriveAutoSync();
    }, 60000);

    window.addEventListener('focus', refreshAllData);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(coreSyncInterval);
      window.clearInterval(driveInterval);
      window.removeEventListener('focus', refreshAllData);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isAuthenticated, triggerDriveAutoSync, refreshCoreStateFromCloud]);

  useEffect(() => {
    if (currentView === 'portfolio_manager' && supabase && isAuthenticated) {
      fetchReviewsIndexFromCloud().then((list) => setClientReviewsIndex(list));
      fetchUploadsIndexFromCloud().then((list) => setClientUploadsIndex(list));
      triggerDriveAutoSync();
    }
  }, [currentView, isAuthenticated, triggerDriveAutoSync]);

  // Autopilot: automatically sync order status when a client requests revisions or approves a Client Review
  useEffect(() => {
    if (!isAuthenticated || clientReviewsIndex.length === 0) return;

    let processedMap: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('taskhub_autopilot_review_events');
      if (raw) processedMap = JSON.parse(raw);
    } catch {}

    const eventsToApply: ClientReviewIndexItem[] = [];
    for (const rev of clientReviewsIndex) {
      if (!rev.lastClientActivityAt) continue;
      if (rev.status !== 'approved' && rev.status !== 'changes_requested') continue;
      const eventSig = `${rev.status}:${rev.lastClientActivityAt}`;
      if (processedMap[rev.token] === eventSig) continue;
      eventsToApply.push(rev);
    }

    if (eventsToApply.length === 0) return;

    const nowIso = new Date().toISOString();
    let changedAnyTask = false;

    setTasks((prev) => {
      const next = prev.map((t) => {
        const matched = eventsToApply.find((ev) => ev.taskId === t.id);
        if (!matched) return t;

        if (matched.status === 'approved' && t.status !== 'done') {
          changedAnyTask = true;
          return {
            ...t,
            status: 'done' as const,
            isWaitingForFeedback: false,
            completedAt: t.completedAt || nowIso,
          };
        }

        if (matched.status === 'changes_requested' && t.isWaitingForFeedback) {
          changedAnyTask = true;
          return {
            ...t,
            isWaitingForFeedback: false,
          };
        }

        return t;
      });

      if (changedAnyTask) {
        syncTasksToCloud(next);
      }
      return changedAnyTask ? next : prev;
    });

    for (const ev of eventsToApply) {
      processedMap[ev.token] = `${ev.status}:${ev.lastClientActivityAt}`;
    }
    try {
      localStorage.setItem('taskhub_autopilot_review_events', JSON.stringify(processedMap));
    } catch {}
  }, [clientReviewsIndex, isAuthenticated]);

  const handleAutoSetWaitingForFeedback = (taskId: string) => {
    setTasks((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        if (t.id !== taskId || t.status === 'done' || t.isWaitingForFeedback) return t;
        changed = true;
        return { ...t, isWaitingForFeedback: true };
      });
      if (changed) syncTasksToCloud(next);
      return changed ? next : prev;
    });
  };

  const handleAddReviewShotToPortfolio = ({
    title,
    imageUrl,
    projectTitle,
  }: {
    title: string;
    imageUrl: string;
    projectTitle: string;
  }) => {
    const newItem: PortfolioProject = {
      id: `jc-rev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: title || projectTitle,
      category: 'architecture',
      categoryLabel: 'Architektura',
      description: '',
      imageUrl,
      year: String(new Date().getFullYear()),
      client: 'JC Studio',
      tags: ['4K CGI'],
      featured: true,
    };
    handleSavePortfolio([newItem, ...portfolioProjects]);
  };

  const overdueUnpaidOrders = React.useMemo(() => {
    return getUnpaidCompletedOrders(tasks).filter((u) => u.isOverdue);
  }, [tasks]);
  const todayDateKey = new Date().toISOString().slice(0, 10);
  const showOverduePaymentsBanner =
    overdueUnpaidOrders.length > 0 && dismissedOverdueBannerDate !== todayDateKey;

  const handleImportReviewCommentsToSubtasks = (taskId: string, comments: string[]) => {
    if (!comments.length) return;
    setTasks((prev) => {
      const next = prev.map((t) => {
        if (t.id !== taskId) return t;
        const existingTitles = new Set(t.subtasks.map((s) => s.title.trim().toLowerCase()));
        const additions = comments
          .map((c) => c.trim())
          .filter((c) => c && !existingTitles.has(c.toLowerCase()))
          .map((c, idx) => ({
            id: `rev-st-${Date.now()}-${idx}`,
            title: c,
            completed: false,
          }));
        if (!additions.length) return t;
        return { ...t, subtasks: [...t.subtasks, ...additions] };
      });
      syncTasksToCloud(next);
      return next;
    });
  };

  // Client public portfolio check: when visiting /portfolio or ?portfolio, only show public portfolio view
  const isPublicPortfolio =
    typeof window !== 'undefined' &&
    (window.location.pathname.toLowerCase().includes('/portfolio') ||
      window.location.search.toLowerCase().includes('portfolio') ||
      window.location.hash.toLowerCase().includes('portfolio'));

  if (isPublicPortfolio) {
    return <PublicPortfolioView projects={portfolioProjects} />;
  }

  // Jeśli nie mamy jeszcze poświadczeń z localStorage i trwa pierwsze odpytanie Supabase w chmurze
  if (!isInitialAuthChecked) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0c0907] text-[#f5ede4] select-none">
        <div className="w-16 h-16 rounded-2xl bg-[#1e1713] border border-[#423326] flex items-center justify-center text-[#d99b5a] shadow-inner mb-4 animate-pulse">
          <Lock className="w-8 h-8 text-[#d99b5a]" />
        </div>
        <span className="text-xs font-mono uppercase tracking-[0.2em] text-[#d99b5a] mb-2 font-semibold">
          JC Studio • Security
        </span>
        <p className="text-xs text-[#9e8f82] flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#d99b5a]" />
          Weryfikowanie chmury...
        </p>
      </div>
    );
  }

  // Wymóg hasła z haszem PBKDF2: jeśli panel jest zablokowany lub nie ma jeszcze hasła, pokaż ekran blokady
  if (!isAuthenticated) {
    return (
      <LockScreen
        storedCredentials={authCredentials}
        onAuthenticated={handleAuthenticated}
        onSaveCredentials={async (newCreds) => {
          // Ochrona: jeśli hasło już istnieje, zablokuj podmianę na inne hasło
          if (authCredentials?.hash && authCredentials.hash !== newCreds.hash) {
            console.warn('Próba nadpisania istniejącego hasła została zablokowana.');
            return;
          }
          setAuthCredentials(newCreds);
          saveStoredCredentials(newCreds);
          if (supabase) {
            try {
              await supabase
                .from('taskhub_state')
                .upsert(
                  {
                    key: 'auth',
                    data: newCreds,
                    updated_at: new Date().toISOString(),
                  },
                  { onConflict: 'key' }
                );
            } catch (err) {
              console.error('Supabase auth save error:', err);
            }
          }
        }}
      />
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0c0907] font-sans text-[#f5ede4] relative selection:bg-[#d99b5a]/35 selection:text-[#f5ede4]">
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImportFile}
        accept=".json"
        className="hidden"
      />

      {/* Floating Vertical Capsule Dock (Kindra style & Mobile Drawer) */}
      <Sidebar
        currentView={currentView}
        onViewChange={setCurrentView}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        todayCount={todayTasks.filter((t) => t.status !== 'done').length}
        totalCount={tasks.filter((t) => t.status !== 'done').length}
        personalCount={tasks.filter((t) => t.category === 'personal' && t.status !== 'done').length}
        unreadClientReviewsCount={unreadClientReviewAlerts.length}
        remindersCount={
          tasks.filter((t) => {
            if ((t.remindByEmail || t.emailReminderScheduledAt) && !t.emailReminderSentAt) return true;
            if (t.category !== 'personal' && t.status === 'in_progress' && !t.previewReminderSentAt) {
              const info = getInitialPreviewsInfo(t);
              const todayStr = new Date().toISOString().slice(0, 10);
              return info.isApplicable && info.previewDate === todayStr;
            }
            return false;
          }).length
        }
        monthlyRevenue={monthlyPaid}
        onOpenPhoneModal={() => setIsPhoneModalOpen(true)}
        onExportData={handleExportData}
        onImportData={() => fileInputRef.current?.click()}
        onOpenNewTaskModal={() => handleOpenNew('in_progress', currentView === 'personal' ? 'personal' : 'work')}
        onToggleSearch={() => {
          if (currentView !== 'all') {
            setCurrentView('all');
            setTimeout(() => {
              const el = document.querySelector('input[placeholder*="Szukaj"]') as HTMLInputElement;
              el?.focus();
            }, 100);
          } else {
            const el = document.querySelector('input[placeholder*="Szukaj"]') as HTMLInputElement;
            el?.focus();
          }
        }}
        mobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
        onLockApp={handleLockApp}
        onOpenChangePassword={() => setIsChangePasswordOpen(true)}
      />

      {/* Main Content Area with offset for the floating dock & iPhone notch */}
      <main className="flex-1 flex flex-col h-full overflow-y-auto pb-24 md:pb-8 md:pl-[84px]">
        <div className="max-w-6xl w-full mx-auto px-3 sm:px-6 lg:px-8 pb-3 sm:pb-6 lg:pb-8 pt-mobile-safe">
          {/* Cloud Sync Status Indicator Pill */}
          <div className="flex items-center justify-between mb-4 px-4 py-2 rounded-full glass-pill text-xs">
            <div className="flex items-center gap-2">
              {isSupabaseConfigured ? (
                cloudSynced ? (
                  <>
                    <Cloud className="w-4 h-4 text-[#7ec29a]" />
                    <span className="text-[#9ee2b9] font-medium">Chmura aktywna</span>
                    <span className="text-[#7a6b5e] hidden sm:inline">• Synchronizacja PC & Telefon na żywo</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4 text-[#d99b5a] animate-spin" />
                    <span className="text-[#f1c38e] font-medium">Łączenie z bazą Supabase...</span>
                  </>
                )
              ) : (
                <>
                  <CloudOff className="w-4 h-4 text-[#7a6b5e]" />
                  <span className="text-[#9e8f82]">Pamięć lokalna (Offline)</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isSyncing && (
                <span className="text-[11px] text-[#d99b5a] animate-pulse font-medium mr-1">
                  Aktualizowanie...
                </span>
              )}

              {/* Security & Settings Actions */}
              {unreadClientReviewAlerts.length > 0 && (
                <button
                  onClick={() => openClientReviewByIndex(unreadClientReviewAlerts[0])}
                  title={`Nowe powiadomienia od klientów (${unreadClientReviewAlerts.length})`}
                  className="relative flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#e07a68]/20 hover:bg-[#e07a68]/30 border border-[#e07a68]/45 text-[11px] text-[#f5b4a8] font-medium transition-all active:scale-95"
                >
                  <Bell className="w-3 h-3 text-[#f19b8c] animate-pulse" />
                  <span className="hidden sm:inline">
                    {unreadClientReviewAlerts.length === 1
                      ? 'Nowa aktywność klienta'
                      : `Klienci (${unreadClientReviewAlerts.length})`}
                  </span>
                  <span className="sm:hidden font-mono font-bold">{unreadClientReviewAlerts.length}</span>
                </button>
              )}
              <button
                onClick={() => setCurrentView('settings')}
                title="Ustawienia panelu"
                className={`p-1 rounded-full transition-colors ${
                  currentView === 'settings'
                    ? 'text-[#d99b5a] bg-[#251b14]'
                    : 'text-[#9e8f82] hover:text-[#d99b5a] hover:bg-[#251b14]'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleLockApp}
                title="Zablokuj panel"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#251b14] hover:bg-[#322319] border border-[#3d2f24] text-[11px] text-[#d99b5a] hover:text-[#f5ede4] transition-all active:scale-95"
              >
                <Lock className="w-3 h-3 text-[#d99b5a]" />
                <span className="hidden sm:inline font-medium">Zablokuj</span>
              </button>
            </div>
          </div>

          {/* Live Client Upload Notifications Banner (nowe materiały wrzucone na Dysk Google) */}
          {unreadClientUploadAlerts.length > 0 && (
            <div className="mb-4 space-y-2">
              {unreadClientUploadAlerts.map((up) => (
                <div
                  key={up.token}
                  className="p-3.5 sm:p-4 rounded-2xl border bg-[#132219]/90 border-[#7ec29a]/45 text-[#f5ede4] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl animate-in fade-in duration-300"
                >
                  <div className="flex items-start sm:items-center gap-2.5 text-xs min-w-0">
                    <span className="text-base shrink-0">📁</span>
                    <div className="min-w-0">
                      <span className="font-semibold text-[#f5ede4]">
                        Klient przesłał materiały do projektu „{up.projectTitle}”
                      </span>
                      <span className="text-[#b5a79a] ml-2 font-mono text-[11px]">
                        {up.filesCount} {up.filesCount === 1 ? 'plik' : 'plików'}
                        {up.totalBytes > 0 ? ` • ${formatFileSize(up.totalBytes)}` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                    {up.driveFolderUrl && (
                      <a
                        href={up.driveFolderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => markClientUploadSeen(up)}
                        className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c] shadow-sm transition-all active:scale-95"
                      >
                        Otwórz Dysk Google →
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        markClientUploadSeen(up);
                        setActiveUploadModalToken(up.token);
                      }}
                      className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#1f1813] hover:bg-[#2a2019] border border-[#3a2c22] text-[#f5ede4] transition-all"
                    >
                      Szczegóły
                    </button>
                    <button
                      type="button"
                      onClick={() => markClientUploadSeen(up)}
                      className="p-1.5 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
                      title="Oznacz jako przeczytane"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live Client Review Notifications Banner (uwagi lub akceptacja klienta) */}
          {unreadClientReviewAlerts.length > 0 && (
            <div className="mb-4 space-y-2">
              {unreadClientReviewAlerts.map((rev) => {
                const isApproved = rev.status === 'approved';
                return (
                  <div
                    key={rev.token}
                    className={`p-3.5 sm:p-4 rounded-2xl border text-[#f5ede4] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl animate-in fade-in duration-300 ${
                      isApproved
                        ? 'bg-[#132219]/90 border-[#7ec29a]/45'
                        : 'bg-[#241310]/90 border-[#e07a68]/45'
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-2.5 text-xs min-w-0">
                      <span className="text-base shrink-0">{isApproved ? '✅' : '💬'}</span>
                      <div className="min-w-0">
                        <span className="font-semibold text-[#f5ede4]">
                          {isApproved
                            ? `Klient zaakceptował projekt „${rev.projectTitle}”`
                            : `Klient wysłał uwagi do projektu „${rev.projectTitle}”`}
                        </span>
                        <span className="text-[#b5a79a] ml-2 font-mono text-[11px]">
                          {isApproved
                            ? `Runda ${rev.currentRound} • ${rev.approvedShotsCount}/${rev.shotsCount} ujęć`
                            : `${rev.openCommentsCount} ${rev.openCommentsCount === 1 ? 'uwaga' : rev.openCommentsCount < 5 ? 'uwagi' : 'uwag'} • Runda ${rev.currentRound}`}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => openClientReviewByIndex(rev)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold shadow-sm transition-all active:scale-95 ${
                          isApproved
                            ? 'bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c]'
                            : 'bg-[#f5ede4] hover:bg-white text-[#120e0a]'
                        }`}
                      >
                        {isApproved ? 'Otwórz projekt →' : 'Zobacz uwagi →'}
                      </button>
                      <button
                        type="button"
                        onClick={() => markClientReviewSeen(rev)}
                        className="p-1.5 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
                        title="Oznacz jako przeczytane"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Overdue Unpaid Orders Alert Banner (Pilnowacz płatności) */}
          {showOverduePaymentsBanner && currentView !== 'finances' && (
            <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-[#241310]/85 border border-[#e07a68]/40 text-[#f5ede4] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl animate-in fade-in duration-300">
              <div className="flex items-start sm:items-center gap-2.5 text-xs min-w-0">
                <span className="text-base shrink-0">💸</span>
                <div className="min-w-0">
                  <span className="font-semibold text-[#f5ede4]">
                    Pilnowacz płatności: {overdueUnpaidOrders.length}{' '}
                    {overdueUnpaidOrders.length === 1 ? 'zakończone zlecenie czeka' : 'zakończone zlecenia czekają'} na przelew
                  </span>
                  <span className="text-[#f5b4a8] ml-2 font-mono text-[11px] privacy-mask">
                    ({overdueUnpaidOrders.reduce((s, u) => s + (Number(u.task.price) || 0), 0).toLocaleString('pl-PL')} zł)
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setCurrentView('finances')}
                  className="px-3.5 py-1.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-sm transition-all active:scale-95"
                >
                  Wyślij przypomnienie →
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDismissedOverdueBannerDate(todayDateKey);
                    try {
                      localStorage.setItem('taskhub_dismissed_overdue_banner_date', todayDateKey);
                    } catch {}
                  }}
                  className="p-1.5 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
                  title="Ukryj na dziś"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Automated Monthly Report Alert Banner */}
          {autoReportNotice && (
            <div className="mb-4 p-4 rounded-2xl bg-[#d99b5a]/15 border border-[#d99b5a]/40 text-[#f5ede4] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl animate-in fade-in duration-300">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="text-lg">📑</span>
                <span className="font-medium text-[#f5ede4]">{autoReportNotice}</span>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  onClick={() => {
                    setCurrentView('finances');
                    setAutoReportNotice(null);
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-sm transition-all active:scale-95"
                >
                  Zobacz w Finansach →
                </button>
                <button
                  onClick={() => setAutoReportNotice(null)}
                  className="p-1 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
                  title="Zamknij powiadomienie"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          <Header
            currentView={currentView}
            onViewChange={setCurrentView}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenNewTaskModal={() => handleOpenNew('in_progress')}
            onOpenAiModal={() => setIsAiModalOpen(true)}
            onOpenPhoneModal={() => setIsPhoneModalOpen(true)}
            completedTodayCount={completedToday}
            totalTodayCount={todayTasks.length}
            todayCount={todayTasks.filter((t) => t.status !== 'done').length}
            totalCount={tasks.filter((t) => t.status !== 'done').length}
            monthlyRevenue={monthlyPaid}
          />

          {/* Interactive Financial & Order Status KPI Boxes (Kindra Overview Dashboard) */}
          {currentView === 'today' && (
            <>
              <FinanceSummaryBoxes
                tasks={tasks}
                costs={costs}
                fixedBills={fixedBills}
                monthlyBills={monthlyBills}
                statusFilter={statusFilter}
                onFilterChange={setStatusFilter}
                onSaveCosts={handleSaveCosts}
                onOpenFinancesView={() => setCurrentView('finances')}
                onOpenPersonalView={() => setCurrentView('personal')}
                onCloseMonth={() => setIsCloseMonthModalOpen(true)}
              />

              {/* Active Recurring Bills Reminder Banner on Mój Dzień */}
              {(() => {
                const todayDate = new Date();
                const ym = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}`;
                const curEntries = monthlyBills[ym] || {};
                const activeAlerts = fixedBills.filter((bill) => {
                  const entry = curEntries[bill.id];
                  if (entry?.paid) return false;
                  const statusInfo = getBillStatus(bill, entry, todayDate.getFullYear(), todayDate.getMonth());
                  return statusInfo.status === 'reminder_active' || statusInfo.status === 'overdue';
                });

                if (activeAlerts.length === 0) return null;

                return (
                  <div
                    onClick={() => setCurrentView('personal')}
                    className="mt-4 p-4 rounded-3xl glass-panel border border-[#d99b5a]/40 bg-[#1e1510]/95 hover:bg-[#251912] transition-all cursor-pointer shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 group animate-in fade-in select-none"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[#d99b5a]/20 text-[#d99b5a] border border-[#d99b5a]/40 flex items-center justify-center flex-shrink-0">
                        <Bell className="w-5 h-5 animate-bounce" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-[#f5ede4] flex items-center gap-2">
                          <span>Przypomnienie o opłatach: {activeAlerts.map((b) => b.title).join(', ')}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#d99b5a]/20 text-[#d99b5a] font-bold">
                            {activeAlerts.length} do zapłaty
                          </span>
                        </div>
                        <p className="text-xs text-[#9e8f82] mt-0.5">
                          Termin płatności zbliża się lub upływa. Kliknij, aby uzupełnić kwoty i oznaczyć w Moich Sprawach.
                        </p>
                      </div>
                    </div>
                    <div className="text-xs text-[#d99b5a] font-semibold group-hover:translate-x-1 transition-transform whitespace-nowrap self-end sm:self-auto flex items-center gap-1">
                      <span>Przejdź do Moich Spraw</span>
                      <span>→</span>
                    </div>
                  </div>
                );
              })()}
            </>
          )}

          {/* Active Views */}
          <div key={currentView} className="animate-slide-up">
            {currentView === 'portfolio_manager' ? (
            <PortfolioManagerView
              projects={portfolioProjects}
              onSaveProjects={handleSavePortfolio}
              onOpenClientPreview={() => {
                window.open(`${window.location.origin}/portfolio`, '_blank');
              }}
              tasks={tasks}
              clientReviews={clientReviewsIndex}
              onOpenClientReview={(rev) => openClientReviewByIndex(rev)}
              onCreateReviewForTask={async (chosenTask) => {
                const { review: created, index } = await createClientReviewForTask(chosenTask);
                setClientReviewsIndex(index);
                setReviewModalState({ task: chosenTask, token: created.token });
              }}
              onCreateStandaloneReview={async (projectTitle, clientName) => {
                const { review: created, index } = await createStandaloneClientReview({
                  projectTitle,
                  clientName,
                });
                setClientReviewsIndex(index);
                const placeholderTask: Task = {
                  id: created.taskId,
                  title: created.projectTitle,
                  category: 'work',
                  priority: 'medium',
                  status: 'in_progress',
                  subtasks: [],
                  createdAt: created.createdAt,
                };
                setReviewModalState({ task: placeholderTask, token: created.token });
              }}
              onDeleteClientReview={async (rev) => {
                const updatedIndex = await deleteClientReviewByToken(rev.token);
                setClientReviewsIndex(updatedIndex);
                if (reviewModalState?.token === rev.token) {
                  setReviewModalState(null);
                }
              }}
              clientUploads={clientUploadsIndex}
              onOpenClientUpload={(up) => {
                markClientUploadSeen(up);
                setActiveUploadModalToken(up.token);
              }}
              onCreateClientUpload={async (params) => {
                const { upload: created, index } = await createClientUploadRequest(params);
                setClientUploadsIndex(index);
                setActiveUploadModalToken(created.token);
              }}
              onDeleteClientUpload={async (token) => {
                const { index } = await deleteClientUpload(token);
                setClientUploadsIndex(index);
                if (activeUploadModalToken === token) {
                  setActiveUploadModalToken(null);
                }
              }}
              onOpenSettings={() => {
                setCurrentView('settings');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          ) : currentView === 'settings' || currentView === 'reminders' ? (
            <SettingsView
              storedCredentials={authCredentials}
              onCredentialsUpdated={async (newCreds) => {
                setAuthCredentials(newCreds);
                saveStoredCredentials(newCreds);
                if (supabase) {
                  try {
                    await supabase.from('taskhub_state').upsert(
                      {
                        key: 'auth',
                        data: newCreds,
                        updated_at: new Date().toISOString(),
                      },
                      { onConflict: 'key' }
                    );
                  } catch {}
                }
              }}
              onLockApp={handleLockApp}
              apiKey={apiKey}
              onSaveApiKey={setApiKey}
              cloudSynced={cloudSynced}
              isSyncing={isSyncing}
              onForceSync={async () => {
                setIsSyncing(true);
                try {
                  await syncTasksToCloud(tasks);
                  await syncNotesToCloud(notes);
                  await syncCostsToCloud(costs);
                  await syncPortfolioToCloud(portfolioProjects);
                  await syncFixedBillsToCloud(fixedBills);
                  await flushMonthlyBillsToCloud();
                  await syncGoals2027ToCloud(goals2027);
                  await syncGoals2027TrackerToCloud(goals2027Tracker);
                  setCloudSynced(true);
                } finally {
                  setIsSyncing(false);
                }
              }}
              localIp="192.168.0.179"
              onExportData={handleExportData}
              onImportData={() => fileInputRef.current?.click()}
              onSendBackupEmail={async () => {
                return await sendBackupEmail({
                  data: {
                    tasks,
                    notes,
                    costs,
                    fixedBills,
                    monthlyBills,
                    portfolio: portfolioProjects,
                  },
                  isAutomated: false,
                });
              }}
              tasksCount={tasks.filter((t) => t.category !== 'personal').length}
              personalCount={tasks.filter((t) => t.category === 'personal').length}
              notesCount={notes.length}
              costs={costs}
              onSaveCosts={handleSaveCosts}
              tasks={tasks}
              fixedBills={fixedBills}
              monthlyBills={monthlyBills}
              monthlyReports={monthlyReportsState}
              clientsCount={clients.filter((c) => !c.isArchived).length}
              onUpdateTask={handleSaveTask}
              onAddTask={handleAiAddTask}
              onNavigateToPersonal={() => setCurrentView('personal')}
              onNavigateToClients={() => {
                setCurrentView('clients');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          ) : currentView === 'finances' ? (
            <FinancesView
              tasks={tasks}
              costs={costs}
              fixedBills={fixedBills}
              monthlyBills={monthlyBills}
              monthlyReports={monthlyReportsState}
              invoices={invoices}
              onToggleInvoicePaid={async (invoiceId: string) => {
                const nowIso = new Date().toISOString();
                const target = invoices.find((i) => i.id === invoiceId);
                if (!target) return;
                const nextPaid = target.status !== 'paid';
                const updatedInvoices: SalesInvoice[] = invoices.map((inv) =>
                  inv.id === invoiceId
                    ? {
                        ...inv,
                        status: nextPaid ? 'paid' : 'issued',
                        paidAmountPln: nextPaid ? inv.grossAmountPln : 0,
                        paidAt: nextPaid ? nowIso : null,
                        updatedAt: nowIso,
                      }
                    : inv
                );
                lastLocalCoreEditAtRef.current = Date.now();
                setInvoices(updatedInvoices);
                try { localStorage.setItem('taskhub_invoices', JSON.stringify(updatedInvoices)); } catch {}
                await upsertPrivateState('invoices', updatedInvoices);
                if (nextPaid && target.taskId) {
                  const linked = tasks.find((t) => t.id === target.taskId);
                  if (linked && !linked.isPaid) {
                    handleTogglePaid(target.taskId);
                  }
                }
              }}
              onSaveCosts={handleSaveCosts}
              onCloseMonth={handleCloseMonth}
              onTogglePaid={handleTogglePaid}
            />
          ) : currentView === 'clients' ? (
            <ClientsView
              clients={clients}
              invoices={invoices}
              tasks={tasks}
              clientReviewsIndex={clientReviewsIndex}
              onSaveClients={async (nextClients) => {
                lastLocalCoreEditAtRef.current = Date.now();
                setClients(nextClients);
                try { localStorage.setItem('taskhub_clients', JSON.stringify(nextClients)); } catch {}
                await upsertPrivateState('clients', nextClients);
              }}
              onMergeClients={async (sourceClientId, targetClientId) => {
                const nowIso = new Date().toISOString();
                const source = clients.find((c) => c.id === sourceClientId);
                const target = clients.find((c) => c.id === targetClientId);
                if (!source || !target || sourceClientId === targetClientId) return;

                const mergedNotes = [target.notes, source.notes]
                  .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
                  .join('\n---\n');
                const updatedTarget: ClientRecord = {
                  ...target,
                  taxId: target.taxId || source.taxId || null,
                  email: target.email || source.email || null,
                  phone: target.phone || source.phone || null,
                  address: target.address || source.address || null,
                  notes: mergedNotes || null,
                  mergedFromIds: Array.from(
                    new Set([...(target.mergedFromIds || []), ...(source.mergedFromIds || []), source.id])
                  ),
                  updatedAt: nowIso,
                };
                const nextClients = clients
                  .filter((c) => c.id !== sourceClientId)
                  .map((c) => (c.id === targetClientId ? updatedTarget : c));
                const nextInvoices = invoices.map((inv) =>
                  inv.clientId === sourceClientId
                    ? { ...inv, clientId: targetClientId, needsClientAssignment: false, updatedAt: nowIso }
                    : inv
                );
                const nextTasks = tasks.map((t) =>
                  t.clientId === sourceClientId ? { ...t, clientId: targetClientId } : t
                );

                setClients(nextClients);
                setInvoices(nextInvoices);
                setTasks(nextTasks);
                try {
                  localStorage.setItem('taskhub_clients', JSON.stringify(nextClients));
                  localStorage.setItem('taskhub_invoices', JSON.stringify(nextInvoices));
                } catch {}
                await upsertPrivateStateBatch([
                  { key: 'clients', data: nextClients },
                  { key: 'invoices', data: nextInvoices },
                  { key: 'tasks', data: nextTasks },
                ]);
              }}
              onToggleInvoicePaid={async (invoiceId: string) => {
                const nowIso = new Date().toISOString();
                const target = invoices.find((i) => i.id === invoiceId);
                if (!target) return;
                const nextPaid = target.status !== 'paid';
                const updatedInvoices: SalesInvoice[] = invoices.map((inv) =>
                  inv.id === invoiceId
                    ? {
                        ...inv,
                        status: nextPaid ? 'paid' : 'issued',
                        paidAmountPln: nextPaid ? inv.grossAmountPln : 0,
                        paidAt: nextPaid ? nowIso : null,
                        updatedAt: nowIso,
                      }
                    : inv
                );
                lastLocalCoreEditAtRef.current = Date.now();
                setInvoices(updatedInvoices);
                try { localStorage.setItem('taskhub_invoices', JSON.stringify(updatedInvoices)); } catch {}
                await upsertPrivateState('invoices', updatedInvoices);
                if (nextPaid && target.taskId) {
                  const linked = tasks.find((t) => t.id === target.taskId);
                  if (linked && !linked.isPaid) {
                    handleTogglePaid(target.taskId);
                  }
                }
              }}
            />
          ) : currentView === 'mortgage' ? (
            <MortgageView
              config={mortgageConfig}
              onUpdateConfig={(newCfg) => {
                lastMortgageWriteAtRef.current = Date.now();
                setMortgageConfig(newCfg);
              }}
              payments={mortgagePayments}
              onUpdatePayments={(newPmts) => {
                lastMortgageWriteAtRef.current = Date.now();
                setMortgagePayments(newPmts);
              }}
              onUpdateMonthlyBill={handleUpdateMonthlyBill}
            />
          ) : currentView === 'timeline' ? (
            <TimelineView
              tasks={tasks}
              onEditTask={handleOpenEdit}
            />
          ) : currentView === 'personal' ? (
            <PersonalErrandsView
              tasks={tasks}
              onAddTask={handleAiAddTask}
              onUpdateTask={handleSaveTask}
              onDeleteTask={handleDeleteTask}
              onToggleStatus={handleToggleStatus}
              fixedBills={fixedBills}
              monthlyBills={monthlyBills}
              onUpdateMonthlyBill={handleUpdateMonthlyBill}
              onAddFixedBill={handleAddFixedBill}
              onDeleteFixedBill={handleDeleteFixedBill}
              goals2027={goals2027}
              onUpdateGoals2027={handleUpdateGoals2027}
              goals2027Tracker={goals2027Tracker}
              onUpdateGoals2027Tracker={handleUpdateGoals2027Tracker}
              mortgagePayments={mortgagePayments}
              mortgageRegularInstallment={mortgageConfig.regularInstallment}
              monthlyReports={monthlyReportsState}
            />
          ) : currentView === 'all' ? (
            <div className="space-y-4">
              {/* View Rendering: Desktop ALWAYS Table, Mobile ALWAYS Cards */}
              {filteredTasks.length === 0 ? (
                <div className="py-16 text-center flex flex-col items-center justify-center border border-dashed border-[#2e231c] rounded-3xl p-6 glass-panel">
                  <h3 className="text-base font-light text-[#f5ede4]">
                    Brak zleceń do wyświetlenia
                  </h3>
                  <p className="text-xs text-[#9e8f82] max-w-sm mt-1">
                    Nie znaleziono zleceń spełniających wybrane kryteria filtrów.
                  </p>
                  <button
                    onClick={() => handleOpenNew('in_progress', 'work')}
                    className="mt-4 flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-medium shadow-md transition-all active:scale-95"
                  >
                    + Dodaj nowe zlecenie
                  </button>
                </div>
              ) : (
                <>
                  {/* Desktop: Always Table */}
                  <div className="hidden md:block">
                    <TaskTable
                      tasks={filteredTasks}
                      onToggleStatus={handleToggleStatus}
                      onTogglePaid={handleTogglePaid}
                      onUpdateStatus={handleUpdateStatus}
                      onToggleSubtask={handleToggleSubtask}
                      onEdit={handleOpenEdit}
                      onDelete={handleDeleteTask}
                      onOpenNew={() => handleOpenNew('in_progress', 'work')}
                      onToggleWaitingForFeedback={handleToggleWaitingForFeedback}
                      clientReviewsByTaskId={clientReviewsByTaskId}
                      onOpenClientReview={(t) => {
                        const existingRev = clientReviewsByTaskId[t.id];
                        if (existingRev) markClientReviewSeen(existingRev);
                        setReviewModalState({ task: t, token: existingRev?.token || null });
                      }}
                      apiKey={apiKey}
                      onQuickUpdateTask={handleQuickUpdateTaskDetails}
                    />
                  </div>
                  {/* Mobile: Always Cards */}
                  <div className="md:hidden space-y-3">
                    {filteredTasks.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        onToggleStatus={handleToggleStatus}
                        onTogglePaid={handleTogglePaid}
                        onUpdateStatus={handleUpdateStatus}
                        onToggleSubtask={handleToggleSubtask}
                        onEdit={handleOpenEdit}
                        onDelete={handleDeleteTask}
                        onToggleWaitingForFeedback={handleToggleWaitingForFeedback}
                        clientReview={clientReviewsByTaskId[task.id]}
                        onOpenClientReview={(t) => {
                          const existingRev = clientReviewsByTaskId[t.id];
                          if (existingRev) markClientReviewSeen(existingRev);
                          setReviewModalState({ task: t, token: existingRev?.token || null });
                        }}
                        apiKey={apiKey}
                        onQuickUpdateTask={handleQuickUpdateTaskDetails}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : statusFilter !== 'all' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-1 text-xs">
                <span className="font-mono text-[#9e8f82]">
                  Filtr: <strong className="text-[#f5ede4]">{statusFilter === 'in_progress' ? 'W toku' : statusFilter === 'paid' ? 'Opłacone' : statusFilter === 'done' ? 'Gotowe' : 'Do zrobienia'}</strong> ({filteredTasks.length})
                </span>
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className="text-[11px] font-mono text-[#d99b5a] hover:text-[#f1c38e] transition-colors"
                >
                  Wyczyść filtr ✕
                </button>
              </div>
              {filteredTasks.length === 0 ? (
                <div className="py-8 text-center border border-dashed border-[#2e231c] rounded-2xl text-xs text-[#9e8f82] glass-panel">
                  Brak zleceń dla wybranego filtra.
                </div>
              ) : (
                <>
                  <div className="hidden md:block">
                    <TaskTable
                      tasks={filteredTasks}
                      onToggleStatus={handleToggleStatus}
                      onTogglePaid={handleTogglePaid}
                      onUpdateStatus={handleUpdateStatus}
                      onToggleSubtask={handleToggleSubtask}
                      onEdit={handleOpenEdit}
                      onDelete={handleDeleteTask}
                      onOpenNew={() => handleOpenNew('in_progress', 'work')}
                      onToggleWaitingForFeedback={handleToggleWaitingForFeedback}
                      clientReviewsByTaskId={clientReviewsByTaskId}
                      onOpenClientReview={(t) => {
                        const existingRev = clientReviewsByTaskId[t.id];
                        if (existingRev) markClientReviewSeen(existingRev);
                        setReviewModalState({ task: t, token: existingRev?.token || null });
                      }}
                      apiKey={apiKey}
                      onQuickUpdateTask={handleQuickUpdateTaskDetails}
                    />
                  </div>
                  <div className="md:hidden space-y-3">
                    {filteredTasks.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        onToggleStatus={handleToggleStatus}
                        onTogglePaid={handleTogglePaid}
                        onUpdateStatus={handleUpdateStatus}
                        onToggleSubtask={handleToggleSubtask}
                        onEdit={handleOpenEdit}
                        onDelete={handleDeleteTask}
                        onToggleWaitingForFeedback={handleToggleWaitingForFeedback}
                        clientReview={clientReviewsByTaskId[task.id]}
                        onOpenClientReview={(t) => {
                          const existingRev = clientReviewsByTaskId[t.id];
                          if (existingRev) markClientReviewSeen(existingRev);
                          setReviewModalState({ task: t, token: existingRev?.token || null });
                        }}
                        apiKey={apiKey}
                        onQuickUpdateTask={handleQuickUpdateTaskDetails}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : null}
          </div>
        </div>
      </main>

      {/* Mobile Floating Quick Action Capsule (FAB with Menu + Privacy + Plus + Mic) */}
      <MobileQuickActions
        currentView={currentView}
        onOpenMobileMenu={() => setIsMobileMenuOpen((prev) => !prev)}
        onSelectView={(view) => {
          setCurrentView(view);
          setIsMobileMenuOpen(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onQuickAdd={() => handleOpenNew('in_progress')}
        apiKey={apiKey}
        onAddTask={handleAiAddTask}
        onAddTodo={handleAiAddTodo}
        onAddCost={handleAiAddCost}
        onPayBill={handleAiPayBill}
        onAddMortgageOverpayment={handleAiAddMortgageOverpayment}
        onLogGoal2027={handleAiLogGoal2027}
        onUpdateTaskStatus={handleAiUpdateTaskStatus}
        onUpdateTask={handleAiUpdateTask}
        onDeleteTask={handleAiDeleteTask}
        onAddNoteToTask={handleAiAddNoteToTask}
        onQuery={handleAiQuery}
        onOpenCloseMonth={() => setIsCloseMonthModalOpen(true)}
        autoStartVoice={pendingAutoVoice}
        onAutoStartVoiceConsumed={() => setPendingAutoVoice(false)}
      />

      <ErrorBoundary
        fallbackMessage="Wystąpił problem podczas edycji zlecenia"
        onReset={() => {
          setIsTaskModalOpen(false);
          setEditingTask(null);
        }}
      >
        <TaskModal
          isOpen={isTaskModalOpen}
          onClose={() => {
            setIsTaskModalOpen(false);
            setEditingTask(null);
          }}
          onSave={handleSaveTask}
          initialTask={editingTask}
          defaultCategory={defaultCategoryForNewTask}
          clientReview={editingTask ? clientReviewsByTaskId[editingTask.id] : undefined}
          onOpenClientReview={(t) => {
            const existingRev = clientReviewsByTaskId[t.id];
            if (existingRev) markClientReviewSeen(existingRev);
            setReviewModalState({ task: t, token: existingRev?.token || null });
          }}
        />
      </ErrorBoundary>

      <ClientReviewModal
        isOpen={Boolean(reviewModalState)}
        task={
          reviewModalState
            ? tasks.find((t) => t.id === reviewModalState.task.id) || reviewModalState.task
            : null
        }
        existingToken={
          reviewModalState
            ? reviewModalState.token || clientReviewsByTaskId[reviewModalState.task.id]?.token || null
            : null
        }
        onClose={() => setReviewModalState(null)}
        onIndexUpdated={(nextIndex) => setClientReviewsIndex(nextIndex)}
        onImportCommentsToSubtasks={
          reviewModalState && tasks.some((t) => t.id === reviewModalState.task.id)
            ? handleImportReviewCommentsToSubtasks
            : undefined
        }
        onToggleWaitingForFeedback={
          reviewModalState && tasks.some((t) => t.id === reviewModalState.task.id)
            ? handleToggleWaitingForFeedback
            : undefined
        }
        onAutoSetWaitingForFeedback={
          reviewModalState && tasks.some((t) => t.id === reviewModalState.task.id)
            ? handleAutoSetWaitingForFeedback
            : undefined
        }
        onAddShotToPortfolio={handleAddReviewShotToPortfolio}
      />

      <ClientUploadModal
        isOpen={Boolean(activeUploadModalToken)}
        token={activeUploadModalToken}
        onClose={() => setActiveUploadModalToken(null)}
        onUpdated={(nextIndex) => setClientUploadsIndex(nextIndex)}
        onDelete={async (tok) => {
          const { index } = await deleteClientUpload(tok);
          setClientUploadsIndex(index);
        }}
      />

      <AiTaskModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        onAddTask={handleSaveTask}
        savedApiKey={apiKey}
        onSaveApiKey={setApiKey}
      />

      <ConnectPhoneModal
        isOpen={isPhoneModalOpen}
        onClose={() => setIsPhoneModalOpen(false)}
        localIp="192.168.0.179"
      />

      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        storedCredentials={authCredentials}
        onCredentialsUpdated={async (newCreds) => {
          setAuthCredentials(newCreds);
          saveStoredCredentials(newCreds);
          if (supabase) {
            try {
              await supabase
                .from('taskhub_state')
                .upsert(
                  {
                    key: 'auth',
                    data: newCreds,
                    updated_at: new Date().toISOString(),
                  },
                  { onConflict: 'key' }
                );
            } catch (err) {
              console.error('Supabase auth update error:', err);
            }
          }
        }}
      />

      {/* Modal procedury zakończenia miesiąca z poziomu pulpitu */}
      <CloseMonthModal
        isOpen={isCloseMonthModalOpen}
        onClose={() => setIsCloseMonthModalOpen(false)}
        year={new Date().getFullYear()}
        month={new Date().getMonth() + 1}
        tasks={tasks}
        costs={costs}
        fixedBills={fixedBills}
        monthlyBills={monthlyBills}
        monthlyReports={monthlyReportsState}
        onConfirmCloseMonth={handleCloseMonth}
      />

      {/* Subtle green screen pulse when AI task is added */}
      <AiTaskPulseOverlay />
    </div>
  );
}

export default App;
