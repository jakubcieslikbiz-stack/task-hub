import React, { useState, useMemo, useEffect, useCallback } from 'react';
import type { Task, FixedBillItem, MonthlyBillsData, StickyNoteColor, TaskRecurrence, YearlyGoal, YearlyGoalCategory, Goals2027Tracker, MortgagePaymentRecord, MonthlyReport } from '../types';
import confetti from 'canvas-confetti';
import {
  POLISH_MONTH_NAMES,
  getStoredMonthlyReports,
} from '../lib/monthlyReport';
import { calculateOverpaymentPacing } from '../lib/mortgage';
import {
  getBillStatus,
  getEffectiveBillAmount,
} from '../data/fixedBills';
import {
  sendTaskReminderEmail,
  calculateReminderTimestamp,
  extractReminderOffsetFromText,
  formatScheduledReminder,
} from '../lib/email';
import {
  Home,
  Zap,
  Receipt,
  TrendingDown,
  TrendingUp,
  Landmark,
  FileText,
  PiggyBank,
  Shield,
  Check,
  CheckCircle2,
  Bell,
  Calendar,
  Clock,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Mail,
  Sparkles,
  AlertCircle,
  X,
  Info,
  Pencil,
  StickyNote as StickyIcon,
  Target,
  RefreshCw,
} from 'lucide-react';

interface PersonalErrandsViewProps {
  tasks: Task[];
  onAddTask: (task: {
    name: string;
    category?: string;
    dueDate?: string;
    dueTime?: string;
    notes?: string;
    priority?: 'low' | 'medium' | 'high' | 'urgent';
    remindByEmail?: boolean;
    recurrence?: TaskRecurrence;
    stickyColor?: StickyNoteColor;
    emailReminderScheduledAt?: string;
    emailReminderId?: string;
    emailReminderSentAt?: string;
  }) => void;
  onUpdateTask: (task: Task) => void;
  onDeleteTask: (id: string) => void;
  onToggleStatus: (id: string) => void;
  fixedBills: FixedBillItem[];
  monthlyBills: MonthlyBillsData;
  onUpdateMonthlyBill: (
    monthKey: string,
    billId: string,
    entry: { amount?: number; paid?: boolean; paidAt?: string; notes?: string }
  ) => void;
  onAddFixedBill: (bill: FixedBillItem) => void;
  onDeleteFixedBill: (billId: string) => void;
  goals2027?: YearlyGoal[];
  onUpdateGoals2027?: (goals: YearlyGoal[]) => void;
  goals2027Tracker?: Goals2027Tracker;
  onUpdateGoals2027Tracker?: (tracker: Goals2027Tracker) => void;
  mortgagePayments?: MortgagePaymentRecord[];
  mortgageRegularInstallment?: number;
  monthlyReports?: MonthlyReport[];
}

const SHORT_MONTHS_2027 = [
  'Sty', 'Lut', 'Mar', 'Kwi', 'Maj', 'Cze',
  'Lip', 'Sie', 'Wrz', 'Paź', 'Lis', 'Gru',
];

const GOAL_CATEGORIES: Record<
  YearlyGoalCategory,
  { label: string; color: string }
> = {
  business: { label: 'Biznes', color: 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/35' },
  finance: { label: 'Finanse', color: 'bg-[#7ec29a]/15 text-[#9ee2b9] border-[#7ec29a]/35' },
  health: { label: 'Zdrowie', color: 'bg-[#e07a68]/15 text-[#f19b8c] border-[#e07a68]/35' },
  personal: { label: 'Rozwój', color: 'bg-[#b49be2]/15 text-[#d4bcf6] border-[#b49be2]/35' },
  travel: { label: 'Podróże', color: 'bg-[#6ba4cd]/15 text-[#a9d0ed] border-[#6ba4cd]/35' },
};

const BILL_ICONS: Record<string, React.ReactNode> = {
  Home: <Home className="w-5 h-5" />,
  Zap: <Zap className="w-5 h-5" />,
  Receipt: <Receipt className="w-5 h-5" />,
  TrendingDown: <TrendingDown className="w-5 h-5" />,
  Landmark: <Landmark className="w-5 h-5" />,
  FileText: <FileText className="w-5 h-5" />,
  PiggyBank: <PiggyBank className="w-5 h-5" />,
};

const BILL_ACCENTS: Record<string, { color: string; bg: string; border: string }> = {
  rent: { color: '#d99b5a', bg: 'rgba(217, 155, 90, 0.12)', border: 'rgba(217, 155, 90, 0.35)' },
  electricity: { color: '#e8b84d', bg: 'rgba(232, 184, 77, 0.12)', border: 'rgba(232, 184, 77, 0.35)' },
  accounting: { color: '#7ec29a', bg: 'rgba(126, 194, 154, 0.12)', border: 'rgba(126, 194, 154, 0.35)' },
  mortgage_installment: { color: '#e07a68', bg: 'rgba(224, 122, 104, 0.12)', border: 'rgba(224, 122, 104, 0.35)' },
  mortgage_overpayment: { color: '#b49be2', bg: 'rgba(180, 155, 226, 0.12)', border: 'rgba(180, 155, 226, 0.35)' },
  taxes_zus: { color: '#6ba4cd', bg: 'rgba(107, 164, 205, 0.12)', border: 'rgba(107, 164, 205, 0.35)' },
};

const STICKY_COLOR_THEMES: Record<
  StickyNoteColor,
  {
    name: string;
    bg: string;
    border: string;
    accent: string;
    badgeBg: string;
    dotBg: string;
  }
> = {
  honey: {
    name: 'Ciepły Miód',
    bg: 'linear-gradient(135deg, rgba(42, 34, 21, 0.95) 0%, rgba(30, 24, 16, 0.95) 100%)',
    border: '#d99b5a55',
    accent: '#d99b5a',
    badgeBg: 'rgba(217, 155, 90, 0.18)',
    dotBg: '#d99b5a',
  },
  mint: {
    name: 'Świeża Mięta',
    bg: 'linear-gradient(135deg, rgba(24, 40, 29, 0.95) 0%, rgba(18, 30, 22, 0.95) 100%)',
    border: '#7ec29a55',
    accent: '#7ec29a',
    badgeBg: 'rgba(126, 194, 154, 0.18)',
    dotBg: '#7ec29a',
  },
  lavender: {
    name: 'Lawenda',
    bg: 'linear-gradient(135deg, rgba(36, 28, 44, 0.95) 0%, rgba(26, 20, 32, 0.95) 100%)',
    border: '#b49be255',
    accent: '#b49be2',
    badgeBg: 'rgba(180, 155, 226, 0.18)',
    dotBg: '#b49be2',
  },
  coral: {
    name: 'Brzoskwinia',
    bg: 'linear-gradient(135deg, rgba(46, 29, 26, 0.95) 0%, rgba(32, 20, 18, 0.95) 100%)',
    border: '#e07a6855',
    accent: '#e07a68',
    badgeBg: 'rgba(224, 122, 104, 0.18)',
    dotBg: '#e07a68',
  },
  azure: {
    name: 'Błękit',
    bg: 'linear-gradient(135deg, rgba(25, 36, 45, 0.95) 0%, rgba(18, 26, 32, 0.95) 100%)',
    border: '#6ba4cd55',
    accent: '#6ba4cd',
    badgeBg: 'rgba(107, 164, 205, 0.18)',
    dotBg: '#6ba4cd',
  },
  coffee: {
    name: 'Espresso',
    bg: 'linear-gradient(135deg, rgba(29, 22, 18, 0.95) 0%, rgba(20, 15, 12, 0.95) 100%)',
    border: '#9e8f8244',
    accent: '#f5ede4',
    badgeBg: 'rgba(158, 143, 130, 0.18)',
    dotBg: '#9e8f82',
  },
};

export const PersonalErrandsView: React.FC<PersonalErrandsViewProps> = ({
  tasks,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onToggleStatus,
  fixedBills,
  monthlyBills,
  onUpdateMonthlyBill,
  onAddFixedBill,
  onDeleteFixedBill,
  goals2027 = [],
  onUpdateGoals2027,
  goals2027Tracker = { ikeCheckedMonths: [], cushionCheckedMonths: [] },
  onUpdateGoals2027Tracker,
  mortgagePayments = [],
  mortgageRegularInstallment = 3759.64,
  monthlyReports,
}) => {
  const now = new Date();
  const [currentYear, setCurrentYear] = useState(now.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(now.getMonth()); // 0-indexed

  const monthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
  const isCurrentMonth = currentYear === now.getFullYear() && currentMonth === now.getMonth();

  // Active filter for sticky notes
  const [stickyFilter, setStickyFilter] = useState<'all' | 'todo' | 'done'>('all');

  // New sticky note state
  const [isAddingSticky, setIsAddingSticky] = useState(false);
  const [newStickyTitle, setNewStickyTitle] = useState('');
  const [newStickyDate, setNewStickyDate] = useState('');
  const [newStickyTime, setNewStickyTime] = useState('');
  const [newStickyNotes, setNewStickyNotes] = useState('');
  const [newStickyColor, setNewStickyColor] = useState<StickyNoteColor>('honey');
  const [newStickyEmailReminder, setNewStickyEmailReminder] = useState(false);
  const [newStickyRecurrence, setNewStickyRecurrence] = useState<TaskRecurrence | ''>('');

  // New custom fixed bill modal state
  const [isAddBillOpen, setIsAddBillOpen] = useState(false);
  const [newBillTitle, setNewBillTitle] = useState('');
  const [newBillDueDay, setNewBillDueDay] = useState('10');
  const [newBillReminderDay, setNewBillReminderDay] = useState('8');
  const [newBillNotes, setNewBillNotes] = useState('');

  // Notification feedback
  const [alertNotice, setAlertNotice] = useState<string | null>(null);

  // Active info popover for fixed bills
  const [activeInfoBillId, setActiveInfoBillId] = useState<string | null>(null);

  // Inline edit state for slim constant fixed-amount bills (Czynsz, Rata kredytu, Księgowość)
  const [editingFixedBillId, setEditingFixedBillId] = useState<string | null>(null);
  // Local draft strings for bill amount inputs (prevents snapping to 0 while typing/clearing & prevents sync races)
  const [draftBillAmounts, setDraftBillAmounts] = useState<Record<string, string>>({});

  // Cele na 2027 state
  const [isAddingGoal, setIsAddingGoal] = useState(false);
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalCategory, setNewGoalCategory] = useState<YearlyGoalCategory>('finance');
  const [newGoalQuarter, setNewGoalQuarter] = useState<'Q1' | 'Q2' | 'Q3' | 'Q4' | ''>('');
  const [newGoalNotes, setNewGoalNotes] = useState('');
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editGoalTitle, setEditGoalTitle] = useState('');
  const [editGoalNotes, setEditGoalNotes] = useState('');
  const [editGoalCategory, setEditGoalCategory] = useState<YearlyGoalCategory>('finance');
  const [editGoalQuarter, setEditGoalQuarter] = useState<'Q1' | 'Q2' | 'Q3' | 'Q4' | ''>('');

  const handleCreateGoal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGoalTitle.trim() || !onUpdateGoals2027) return;
    const goal: YearlyGoal = {
      id: `goal_2027_${Date.now()}`,
      title: newGoalTitle.trim(),
      category: newGoalCategory,
      targetQuarter: newGoalQuarter || undefined,
      notes: newGoalNotes.trim() || undefined,
      completed: false,
      createdAt: new Date().toISOString(),
    };
    onUpdateGoals2027([goal, ...goals2027]);
    setNewGoalTitle('');
    setNewGoalNotes('');
    setNewGoalQuarter('');
    setIsAddingGoal(false);
  };

  const handleToggleGoal = (goalId: string) => {
    if (!onUpdateGoals2027) return;
    const target = goals2027.find((g) => g.id === goalId);
    if (target && !target.completed) {
      confetti({
        particleCount: 55,
        spread: 65,
        origin: { y: 0.78 },
        colors: ['#f5ede4', '#d99b5a', '#7ec29a', '#fbbf24'],
      });
    }
    onUpdateGoals2027(
      goals2027.map((g) =>
        g.id === goalId
          ? {
              ...g,
              completed: !g.completed,
              completedAt: !g.completed ? new Date().toISOString() : undefined,
            }
          : g
      )
    );
  };

  const handleStartEditGoal = (goal: YearlyGoal) => {
    setEditingGoalId(goal.id);
    setEditGoalTitle(goal.title);
    setEditGoalNotes(goal.notes || '');
    setEditGoalCategory(goal.category || 'finance');
    setEditGoalQuarter(goal.targetQuarter || '');
  };

  const handleSaveEditGoal = (e: React.FormEvent, goalId: string) => {
    e.preventDefault();
    if (!editGoalTitle.trim() || !onUpdateGoals2027) return;
    onUpdateGoals2027(
      goals2027.map((g) =>
        g.id === goalId
          ? {
              ...g,
              title: editGoalTitle.trim(),
              notes: editGoalNotes.trim() || undefined,
              category: editGoalCategory,
              targetQuarter: editGoalQuarter || undefined,
            }
          : g
      )
    );
    setEditingGoalId(null);
  };

  const handleDeleteGoal = (goalId: string) => {
    if (!onUpdateGoals2027) return;
    onUpdateGoals2027(goals2027.filter((g) => g.id !== goalId));
  };

  const completedGoalsCount = goals2027.filter((g) => g.completed).length;
  const sortedGoals2027 = [...goals2027].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });

  // --- LIVE METRICS FOR THE 4 PERMANENT 2027 GOALS ---
  const activeCheckMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const activeCheckMonthLabel = `${SHORT_MONTHS_2027[now.getMonth()]} ${now.getFullYear()}`;

  // 1. Roczny przychód 2027 (cel: 300 000 zł) — sumuje raporty 2027 (chmura + lokalnie) + bieżące opłacone zlecenia 2027
  const REVENUE_2027_TARGET = 300000;
  const revenue2027 = useMemo(() => {
    const allReports = monthlyReports && monthlyReports.length > 0 ? monthlyReports : getStoredMonthlyReports();
    const reports2027 = allReports.filter((r) => r.year === 2027);
    const archivedMonths = new Set(reports2027.map((r) => r.month));
    let total = reports2027.reduce((sum, r) => sum + (Number(r.financials?.paidRevenue) || 0), 0);

    for (const t of tasks) {
      if (t.category === 'personal') continue;
      if (!t.isPaid && t.status !== 'paid') continue;
      const dateStr = t.completedAt || t.dueDate || t.startDate || t.createdAt;
      if (!dateStr) continue;
      const y = parseInt(dateStr.slice(0, 4), 10);
      const m = parseInt(dateStr.slice(5, 7), 10);
      if (y === 2027 && !archivedMonths.has(m)) {
        total += Number(t.price) || 0;
      }
    }
    return Math.round(total);
  }, [tasks, monthlyReports]);

  const revenue2027Percent = Math.min(100, Math.round((revenue2027 / REVENUE_2027_TARGET) * 1000) / 10);
  const revenue2027Remaining = Math.max(0, REVENUE_2027_TARGET - revenue2027);

  // 2. Średnia nadpłat kredytu na koniec 2027: 5 000 zł/mc
  const MORTGAGE_AVG_2027_TARGET = 5000;
  const mortgage2027Pacing = useMemo(() => {
    const stats = calculateOverpaymentPacing({
      payments: mortgagePayments,
      baseTargetMonthlyOverpayment: MORTGAGE_AVG_2027_TARGET,
      regularInstallment: mortgageRegularInstallment,
    });
    const monthsLeftIn2027 =
      now.getFullYear() < 2027
        ? 12
        : now.getFullYear() === 2027
        ? Math.max(1, 12 - now.getMonth())
        : 1;
    const targetTotalByEnd2027 = (stats.monthsCount + monthsLeftIn2027) * MORTGAGE_AVG_2027_TARGET;
    const neededPerRemainingMonth = Math.max(
      0,
      Math.ceil((targetTotalByEnd2027 - stats.totalOverpaid) / monthsLeftIn2027)
    );
    return {
      ...stats,
      monthsLeftIn2027,
      neededPerRemainingMonth,
      progressPercent: Math.min(
        100,
        Math.round((stats.averageOverpayment / MORTGAGE_AVG_2027_TARGET) * 100)
      ),
    };
  }, [mortgagePayments, mortgageRegularInstallment]);

  // 3 & 4. IKE (1 szt. ETFSP500/mc z bieżącym kursem GPW) & Poduszka finansowa (150 zł/mc)
  const CUSHION_MONTHLY = 150;
  const ikeChecked = goals2027Tracker.ikeCheckedMonths || [];
  const cushionChecked = goals2027Tracker.cushionCheckedMonths || [];

  const ikeUnits =
    typeof goals2027Tracker.ikeUnits === 'number' && !isNaN(goals2027Tracker.ikeUnits)
      ? goals2027Tracker.ikeUnits
      : 2;
  const ikeInvestedCost =
    typeof goals2027Tracker.ikeInvestedCost === 'number' && !isNaN(goals2027Tracker.ikeInvestedCost)
      ? goals2027Tracker.ikeInvestedCost
      : 590;

  const [etfLivePrice, setEtfLivePrice] = useState<number>(
    goals2027Tracker.ikeLastPrice && goals2027Tracker.ikeLastPrice > 0
      ? goals2027Tracker.ikeLastPrice
      : 311.6
  );
  const [etfChangePercent, setEtfChangePercent] = useState<number | null>(null);
  const [isLoadingEtf, setIsLoadingEtf] = useState(false);
  const [etfLastFetched, setEtfLastFetched] = useState<string | null>(
    goals2027Tracker.ikeLastUpdatedAt || null
  );

  // Inline editor for buying more ETFSP500 units or adjusting holdings
  const [isEditingIkePortfolio, setIsEditingIkePortfolio] = useState(false);
  const [ikeEditMode, setIkeEditMode] = useState<'buy' | 'set'>('buy');
  const [ikeBuyUnitsInput, setIkeBuyUnitsInput] = useState('1');
  const [ikeBuyPriceInput, setIkeBuyPriceInput] = useState('');
  const [ikeSetUnitsInput, setIkeSetUnitsInput] = useState(String(ikeUnits));
  const [ikeSetCostInput, setIkeSetCostInput] = useState(String(ikeInvestedCost));

  const fetchEtfQuote = useCallback(async () => {
    setIsLoadingEtf(true);
    try {
      const res = await fetch('/api/etf-quote?symbol=ETFSP500.WA');
      if (!res.ok) return;
      const data = await res.json();
      if (typeof data?.price === 'number' && data.price > 0) {
        setEtfLivePrice(data.price);
        if (typeof data.changePercent === 'number' && !isNaN(data.changePercent)) {
          setEtfChangePercent(data.changePercent);
        }
        const nowIso = data.fetchedAt || new Date().toISOString();
        setEtfLastFetched(nowIso);
        if (onUpdateGoals2027Tracker && Math.abs(data.price - (goals2027Tracker.ikeLastPrice || 0)) >= 0.01) {
          onUpdateGoals2027Tracker({
            ...goals2027Tracker,
            ikeLastPrice: data.price,
            ikeLastUpdatedAt: nowIso,
          });
        }
      }
    } catch {
      // keep last known price silently
    } finally {
      setIsLoadingEtf(false);
    }
  }, [goals2027Tracker, onUpdateGoals2027Tracker]);

  useEffect(() => {
    fetchEtfQuote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ikeCurrentValue = Math.round(ikeUnits * etfLivePrice * 100) / 100;
  const ikeProfitPln = Math.round((ikeCurrentValue - ikeInvestedCost) * 100) / 100;
  const ikeProfitPercent =
    ikeInvestedCost > 0 ? Math.round((ikeProfitPln / ikeInvestedCost) * 1000) / 10 : 0;

  const handleOpenIkePortfolioEditor = () => {
    setIkeEditMode('buy');
    setIkeBuyUnitsInput('1');
    setIkeBuyPriceInput(etfLivePrice.toFixed(2));
    setIkeSetUnitsInput(String(ikeUnits));
    setIkeSetCostInput(String(ikeInvestedCost));
    setIsEditingIkePortfolio((prev) => !prev);
  };

  const handleSaveIkePortfolio = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateGoals2027Tracker) return;

    if (ikeEditMode === 'buy') {
      const addUnits = parseFloat(ikeBuyUnitsInput.replace(',', '.'));
      const unitPrice = parseFloat((ikeBuyPriceInput || String(etfLivePrice)).replace(',', '.'));
      if (isNaN(addUnits) || addUnits <= 0 || isNaN(unitPrice) || unitPrice <= 0) return;
      const newUnits = Math.round((ikeUnits + addUnits) * 10000) / 10000;
      const newCost = Math.round((ikeInvestedCost + addUnits * unitPrice) * 100) / 100;
      onUpdateGoals2027Tracker({
        ...goals2027Tracker,
        ikeUnits: newUnits,
        ikeInvestedCost: newCost,
        ikeLastPrice: etfLivePrice,
      });
      confetti({
        particleCount: 45,
        spread: 60,
        origin: { y: 0.78 },
        colors: ['#f5ede4', '#d99b5a', '#7ec29a'],
      });
    } else {
      const nextUnits = parseFloat(ikeSetUnitsInput.replace(',', '.'));
      const nextCost = parseFloat(ikeSetCostInput.replace(',', '.'));
      if (isNaN(nextUnits) || nextUnits < 0 || isNaN(nextCost) || nextCost < 0) return;
      onUpdateGoals2027Tracker({
        ...goals2027Tracker,
        ikeUnits: Math.round(nextUnits * 10000) / 10000,
        ikeInvestedCost: Math.round(nextCost * 100) / 100,
        ikeLastPrice: etfLivePrice,
      });
    }
    setIsEditingIkePortfolio(false);
  };

  const isIkeCurrentMonthChecked = ikeChecked.includes(activeCheckMonthKey);
  const isCushionCurrentMonthChecked = cushionChecked.includes(activeCheckMonthKey);

  const IKE_YEARLY_UNITS_TARGET = 12; // 1 szt. ETFSP500 miesięcznie
  const ikeProgressPercent = Math.min(100, Math.round((ikeChecked.length / IKE_YEARLY_UNITS_TARGET) * 100));
  const ikeCheckedApproxPln = Math.round(ikeChecked.length * etfLivePrice);
  const ikeYearlyApproxPln = Math.round(IKE_YEARLY_UNITS_TARGET * etfLivePrice);

  const cushionTotalSaved = cushionChecked.length * CUSHION_MONTHLY;
  const cushionYearlyTarget = CUSHION_MONTHLY * 12; // 1 800 zł
  const cushionProgressPercent = Math.min(100, Math.round((cushionTotalSaved / cushionYearlyTarget) * 100));

  const handleToggleMonthlyGoalMonth = (kind: 'ike' | 'cushion', ymKey: string) => {
    if (!onUpdateGoals2027Tracker) return;
    const list = kind === 'ike' ? ikeChecked : cushionChecked;
    const exists = list.includes(ymKey);
    const updatedList = exists ? list.filter((k) => k !== ymKey) : [...list, ymKey].sort();

    if (!exists) {
      confetti({
        particleCount: 45,
        spread: 60,
        origin: { y: 0.78 },
        colors: ['#f5ede4', '#d99b5a', '#7ec29a', '#fbbf24'],
      });
    }

    if (kind === 'ike') {
      const monthPrices = { ...(goals2027Tracker.ikeMonthPrices || {}) };
      if (!exists) {
        // Odhaczenie miesiąca = zakup 1 pełnej jednostki ETFSP500 po aktualnym kursie GPW
        monthPrices[ymKey] = etfLivePrice;
        onUpdateGoals2027Tracker({
          ...goals2027Tracker,
          ikeCheckedMonths: updatedList,
          ikeUnits: Math.round((ikeUnits + 1) * 10000) / 10000,
          ikeInvestedCost: Math.round((ikeInvestedCost + etfLivePrice) * 100) / 100,
          ikeLastPrice: etfLivePrice,
          ikeMonthPrices: monthPrices,
        });
      } else {
        // Odznaczenie miesiąca = cofnięcie tej 1 jednostki po jej zapamiętanym kursie
        const recordedPrice = monthPrices[ymKey] ?? etfLivePrice;
        delete monthPrices[ymKey];
        onUpdateGoals2027Tracker({
          ...goals2027Tracker,
          ikeCheckedMonths: updatedList,
          ikeUnits: Math.max(0, Math.round((ikeUnits - 1) * 10000) / 10000),
          ikeInvestedCost: Math.max(0, Math.round((ikeInvestedCost - recordedPrice) * 100) / 100),
          ikeMonthPrices: monthPrices,
        });
      }
      return;
    }

    onUpdateGoals2027Tracker({
      ...goals2027Tracker,
      cushionCheckedMonths: updatedList,
    });
  };

  // Filter personal errands tasks
  const personalTasks = tasks.filter((t) => t.category === 'personal');
  const activePersonalTasks = personalTasks.filter((t) => t.status !== 'done' && t.status !== 'paid');
  const donePersonalTasks = personalTasks.filter((t) => t.status === 'done' || t.status === 'paid');

  const filteredStickyNotes =
    stickyFilter === 'todo'
      ? activePersonalTasks
      : stickyFilter === 'done'
      ? donePersonalTasks
      : personalTasks;

  // Month navigation
  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleResetToCurrentMonth = () => {
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
  };

  // Fixed bills calculations for currently selected month
  const currentMonthEntries = monthlyBills[monthKey] || {};

  let totalDeclaredAmount = 0;
  let totalPaidAmount = 0;
  let paidCount = 0;
  const activeAlertBills: FixedBillItem[] = [];

  fixedBills.forEach((bill) => {
    const entry = currentMonthEntries[bill.id];
    const amount = getEffectiveBillAmount(bill, entry);
    totalDeclaredAmount += amount;
    if (entry?.paid) {
      totalPaidAmount += amount;
      paidCount++;
    } else if (isCurrentMonth) {
      const statusInfo = getBillStatus(bill, entry, currentYear, currentMonth);
      if (statusInfo.status === 'reminder_active' || statusInfo.status === 'overdue') {
        activeAlertBills.push(bill);
      }
    }
  });

  totalDeclaredAmount = Math.round(totalDeclaredAmount * 100) / 100;
  totalPaidAmount = Math.round(totalPaidAmount * 100) / 100;
  const unpaidAmount = Math.max(0, Math.round((totalDeclaredAmount - totalPaidAmount) * 100) / 100);

  const getBillDraftKey = (billId: string) => `${monthKey}:${billId}`;

  const getDisplayAmountValue = (bill: FixedBillItem, entry?: { amount?: number }) => {
    const key = getBillDraftKey(bill.id);
    if (key in draftBillAmounts) {
      return draftBillAmounts[key];
    }
    const stored = entry !== undefined && entry.amount !== undefined ? entry.amount : bill.defaultAmount;
    if (stored === undefined || stored === null || stored === 0) return '';
    return String(stored);
  };

  // Amount update handler (buffered locally so clearing/typing decimals never resets to 0 or races cloud sync)
  const handleAmountChange = (billId: string, valStr: string) => {
    // Akceptuj cyfry, przecinek i kropkę
    const sanitized = valStr.replace(/[^\d.,]/g, '');
    const key = getBillDraftKey(billId);
    setDraftBillAmounts((prev) => ({ ...prev, [key]: sanitized }));

    if (sanitized.trim() === '') {
      // Nie nadpisuj chmury zerem w trakcie czyszczenia pola — zapiszemy 0 dopiero po wyjściu z pola jeśli zostanie puste
      return;
    }
    if (sanitized.endsWith('.') || sanitized.endsWith(',')) {
      return;
    }

    const parsed = parseFloat(sanitized.replace(',', '.'));
    if (!isNaN(parsed) && parsed >= 0) {
      const cleanAmount = Math.round(parsed * 100) / 100;
      onUpdateMonthlyBill(monthKey, billId, {
        amount: cleanAmount,
        // Jeśli to nadpłata kredytu i wpisano kwotę > 0, automatycznie oznaczamy jako opłacone
        ...(billId === 'mortgage_overpayment' ? { paid: cleanAmount > 0 } : {}),
      });
    }
  };

  const handleAmountBlur = (billId: string) => {
    const key = getBillDraftKey(billId);
    if (!(key in draftBillAmounts)) return;
    const raw = (draftBillAmounts[key] || '').trim();
    const parsed = parseFloat(raw.replace(',', '.'));
    const cleanAmount = raw === '' || isNaN(parsed) || parsed < 0 ? 0 : Math.round(parsed * 100) / 100;

    onUpdateMonthlyBill(monthKey, billId, {
      amount: cleanAmount,
      ...(billId === 'mortgage_overpayment' ? { paid: cleanAmount > 0 } : {}),
    });

    setDraftBillAmounts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // Payment status toggle handler
  const handleTogglePaid = (billId: string) => {
    const bill = fixedBills.find((b) => b.id === billId);
    const currentEntry = currentMonthEntries[billId];
    const newPaid = !currentEntry?.paid;
    const key = getBillDraftKey(billId);

    // Jeśli użytkownik przed chwilą wpisał kwotę i od razu kliknął "Opłacone", użyj dokładnie wpisanej kwoty
    let newAmount = currentEntry?.amount ?? bill?.defaultAmount;
    if (key in draftBillAmounts) {
      const raw = (draftBillAmounts[key] || '').trim();
      const parsed = parseFloat(raw.replace(',', '.'));
      if (raw !== '' && !isNaN(parsed) && parsed >= 0) {
        newAmount = Math.round(parsed * 100) / 100;
      }
      setDraftBillAmounts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }

    // Jeśli oznaczamy nadpłatę kredytu jako opłaconą, a kwota była pusta/0, wstawiamy domyślny cel bazowy
    if (billId === 'mortgage_overpayment' && newPaid && (!newAmount || newAmount <= 0)) {
      newAmount = 4670;
    }
    onUpdateMonthlyBill(monthKey, billId, {
      amount: newAmount,
      paid: newPaid,
      paidAt: newPaid ? new Date().toISOString() : undefined,
    });
  };

  // Immediate email reminder send for fixed bill
  const handleSendEmailReminder = async (bill: FixedBillItem) => {
    const entry = currentMonthEntries[bill.id];
    const effectiveAmount = getEffectiveBillAmount(bill, entry);
    const amountText = effectiveAmount > 0 ? `${effectiveAmount.toLocaleString('pl-PL')} zł` : 'kwota do uzupełnienia';
    try {
      setAlertNotice(`Wysyłanie przypomnienia dla: ${bill.title}...`);
      await sendTaskReminderEmail({
        title: `Stała opłata: ${bill.title}`,
        description: `Przypomnienie o opłaceniu: ${bill.title} za miesiąc ${POLISH_MONTH_NAMES[currentMonth]} ${currentYear}. Kwota: ${amountText}. ${bill.dueDayDescription}.`,
        dueDate: `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${
          bill.dueDay === -1 ? 'ostatni dzień' : String(bill.dueDay).padStart(2, '0')
        }`,
        price: effectiveAmount,
        category: 'Sprawy Osobiste / Rachunki',
        notes: bill.notes,
        forceImmediate: true,
      });
      setAlertNotice(`Wysłano przypomnienie e-mail dla: ${bill.title}!`);
      setTimeout(() => setAlertNotice(null), 4000);
    } catch {
      setAlertNotice(`Nie udało się wysłać e-maila. Sprawdź konfigurację Resend.`);
      setTimeout(() => setAlertNotice(null), 4000);
    }
  };

  // Add new sticky note
  const handleCreateStickyNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStickyTitle.trim()) return;

    const trimmedTitle = newStickyTitle.trim();
    const trimmedNotes = newStickyNotes.trim();
    const hasReminderPhrase =
      /przypom/i.test(trimmedNotes) ||
      /przypom/i.test(trimmedTitle) ||
      /powiadom/i.test(trimmedNotes) ||
      extractReminderOffsetFromText(trimmedNotes) !== null ||
      extractReminderOffsetFromText(trimmedTitle) !== null;

    const shouldRemind = newStickyEmailReminder || hasReminderPhrase;
    let scheduledIso: string | undefined = undefined;
    let reminderId: string | undefined = undefined;

    if (shouldRemind) {
      const todayStr = new Date().toISOString().split('T')[0];
      const targetDate = calculateReminderTimestamp({
        dueDate: newStickyDate || todayStr,
        dueTime: newStickyTime || undefined,
        notes: trimmedNotes || trimmedTitle,
      });

      if (targetDate && targetDate.getTime() > Date.now()) {
        scheduledIso = targetDate.toISOString();
        try {
          const res = await sendTaskReminderEmail({
            title: trimmedTitle,
            dueDate: newStickyDate || todayStr,
            dueTime: newStickyTime || undefined,
            notes: trimmedNotes || undefined,
            scheduledAt: scheduledIso,
            category: 'personal',
          });
          if (res.success) {
            reminderId = res.id;
            setAlertNotice(`Zaplanowano przypomnienie e-mail na ${formatScheduledReminder(targetDate)}!`);
            setTimeout(() => setAlertNotice(null), 4000);
          }
        } catch (err) {
          console.error('Error scheduling sticky reminder:', err);
        }
      }
    }

    onAddTask({
      name: trimmedTitle,
      category: 'personal',
      dueDate: newStickyDate || undefined,
      dueTime: newStickyTime || undefined,
      notes: trimmedNotes || undefined,
      priority: 'medium',
      remindByEmail: shouldRemind,
      recurrence: newStickyRecurrence || undefined,
      stickyColor: newStickyColor,
      emailReminderScheduledAt: scheduledIso,
      emailReminderId: reminderId,
    });

    setNewStickyTitle('');
    setNewStickyDate('');
    setNewStickyTime('');
    setNewStickyNotes('');
    setNewStickyColor('honey');
    setNewStickyEmailReminder(false);
    setNewStickyRecurrence('');
    setIsAddingSticky(false);
  };

  // Add custom fixed bill
  const handleCreateCustomBill = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBillTitle.trim()) return;

    const dueDayNum = parseInt(newBillDueDay, 10);
    const reminderDayNum = parseInt(newBillReminderDay, 10);

    const newBill: FixedBillItem = {
      id: `custom_${Date.now()}`,
      title: newBillTitle.trim(),
      dueDayDescription:
        dueDayNum === -1
          ? 'W ostatni dzień każdego miesiąca'
          : `Do ${dueDayNum}. każdego miesiąca`,
      reminderDayDescription:
        reminderDayNum === -1
          ? 'Przypomnienie: W ostatni dzień miesiąca'
          : `Przypomnienie: ${reminderDayNum}. każdego miesiąca`,
      dueDay: isNaN(dueDayNum) ? 10 : dueDayNum,
      reminderDay: isNaN(reminderDayNum) ? 8 : reminderDayNum,
      category: 'other',
      iconName: 'FileText',
      notes: newBillNotes.trim() || undefined,
    };

    onAddFixedBill(newBill);
    setNewBillTitle('');
    setNewBillDueDay('10');
    setNewBillReminderDay('8');
    setNewBillNotes('');
    setIsAddBillOpen(false);
  };

  // Change sticky note color
  const handleChangeStickyColor = (task: Task, color: StickyNoteColor) => {
    onUpdateTask({
      ...task,
      stickyColor: color,
    });
  };

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Alert toast if present */}
      {alertNotice && (
        <div className="fixed top-5 right-5 z-50 glass-panel border border-[#d99b5a]/60 bg-[#1f1610]/95 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-xs text-[#f5ede4] animate-in fade-in slide-in-from-top-3">
          <Sparkles className="w-4 h-4 text-[#d99b5a] flex-shrink-0 animate-pulse" />
          <span>{alertNotice}</span>
          <button
            onClick={() => setAlertNotice(null)}
            className="ml-2 text-[#9e8f82] hover:text-[#f5ede4]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* SECTION 1 HEADER & MONTH CONTROLS */}
      <div className="glass-panel p-5 md:p-6 rounded-3xl border border-[#382b20] shadow-2xl relative overflow-hidden">
        {/* Subtle background glow */}
        <div className="absolute top-0 right-0 w-80 h-80 bg-[#d99b5a]/5 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-[#2e231c]">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#7ec29a]/15 text-[#7ec29a] border border-[#7ec29a]/30">
                Prywatne & Stałe
              </span>
              <span className="text-xs text-[#9e8f82]">Miesięczny plan opłat i spraw</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-light text-[#f5ede4] tracking-tight mt-1">
              Stałe Sprawy & Opłaty Comiesięczne
            </h1>
            <p className="text-xs md:text-sm text-[#9e8f82] mt-0.5">
              Wpisuj kwoty za dany miesiąc, monitoruj terminy i otrzymuj przypomnienia na czas
            </p>
          </div>

          {/* Month Selector Buttons */}
          <div className="flex items-center gap-2 self-start md:self-auto">
            <div className="flex items-center glass-pill rounded-full border border-[#382b20] p-1 bg-[#140f0c]/80 shadow-md">
              <button
                onClick={handlePrevMonth}
                className="p-1.5 rounded-full hover:bg-[#251b14] text-[#9e8f82] hover:text-[#f5ede4] transition-all"
                title="Poprzedni miesiąc"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="px-3 py-1 text-xs md:text-sm font-medium text-[#f5ede4] min-w-[130px] text-center font-mono">
                {POLISH_MONTH_NAMES[currentMonth]} {currentYear}
              </div>
              <button
                onClick={handleNextMonth}
                className="p-1.5 rounded-full hover:bg-[#251b14] text-[#9e8f82] hover:text-[#f5ede4] transition-all"
                title="Następny miesiąc"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {!isCurrentMonth && (
              <button
                onClick={handleResetToCurrentMonth}
                className="px-3 py-2 rounded-full text-xs font-medium bg-[#251b14] hover:bg-[#2e2016] text-[#d99b5a] border border-[#d99b5a]/30 transition-all active:scale-95"
              >
                Bieżący
              </button>
            )}

            <button
              onClick={() => setIsAddBillOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-medium shadow-md transition-all active:scale-95"
              title="Dodaj nową stałą opłatę"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span className="hidden sm:inline">Nowa stała opłata</span>
            </button>
          </div>
        </div>

        {/* Active Reminders Alert (if any bill is due or reminder is active in current month) */}
        {isCurrentMonth && activeAlertBills.length > 0 && (
          <div className="mt-4 p-3.5 rounded-2xl bg-[#d99b5a]/10 border border-[#d99b5a]/30 flex flex-wrap items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-center gap-2.5">
              <Bell className="w-4 h-4 text-[#d99b5a] animate-bounce flex-shrink-0" />
              <div className="text-xs text-[#f5ede4]">
                <span className="font-semibold text-[#d99b5a]">Przypomnienie aktywne!</span>{' '}
                Masz {activeAlertBills.length}{' '}
                {activeAlertBills.length === 1 ? 'rachunek czekający' : 'rachunki czekające'} na
                opłacenie w tym miesiącu:{' '}
                <span className="font-medium text-white">
                  {activeAlertBills.map((b) => b.title).join(', ')}
                </span>
                .
              </div>
            </div>
            <span className="text-[11px] text-[#9e8f82] font-mono">
              Dzisiaj jest {now.getDate()}. dzień miesiąca
            </span>
          </div>
        )}

        {/* Financial Summary Cards for the Month */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4 pt-2">
          {/* Box 1: Łącznie kwota */}
          <div className="p-3.5 rounded-2xl bg-[#1a1410]/80 border border-[#2e231c]">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[#9e8f82] block">
              Suma opłat stałych
            </span>
            <div className="text-lg md:text-xl font-bold font-mono text-[#f5ede4] mt-1 privacy-mask">
              {totalDeclaredAmount.toLocaleString('pl-PL')} zł
            </div>
            <span className="text-[10px] text-[#7a6b5e]">
              wypełniono w {fixedBills.filter((b) => getEffectiveBillAmount(b, currentMonthEntries[b.id]) > 0).length}/{fixedBills.length}
            </span>
          </div>

          {/* Box 2: Opłacone */}
          <div className="p-3.5 rounded-2xl bg-[#1a1410]/80 border border-[#2e231c]">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[#7ec29a] block">
              Opłacone
            </span>
            <div className="text-lg md:text-xl font-bold font-mono text-[#7ec29a] mt-1 privacy-mask">
              {totalPaidAmount.toLocaleString('pl-PL')} zł
            </div>
            <span className="text-[10px] text-[#7ec29a]/80">
              {paidCount} z {fixedBills.length} rachunków
            </span>
          </div>

          {/* Box 3: Pozostało do opłacenia */}
          <div className="p-3.5 rounded-2xl bg-[#1a1410]/80 border border-[#2e231c]">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[#d99b5a] block">
              Do zapłaty
            </span>
            <div className="text-lg md:text-xl font-bold font-mono text-[#d99b5a] mt-1 privacy-mask">
              {unpaidAmount.toLocaleString('pl-PL')} zł
            </div>
            <span className="text-[10px] text-[#9e8f82]">
              {fixedBills.length - paidCount} pozostało
            </span>
          </div>
        </div>
      </div>

      {/* FIXED BILLS SECTION: 1) SLIM CONSTANT BILLS ROW + 2) VARIABLE BILLS GRID */}
      {(() => {
        const FIXED_AMOUNT_ORDER = ['rent', 'mortgage_installment', 'accounting'];
        const constantBills = fixedBills
          .filter((b) => FIXED_AMOUNT_ORDER.includes(b.id) || (b.defaultAmount && b.defaultAmount > 0))
          .sort((a, b) => {
            const ia = FIXED_AMOUNT_ORDER.indexOf(a.id);
            const ib = FIXED_AMOUNT_ORDER.indexOf(b.id);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
          });
        const variableBills = fixedBills.filter((b) => !constantBills.some((cb) => cb.id === b.id));

        return (
          <div className="space-y-4">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9e8f82]">
                Karty opłat comiesięcznych ({fixedBills.length})
              </h2>
              <span className="text-xs text-[#7a6b5e]">
                Stałe kwoty u góry • zmienne poniżej ({POLISH_MONTH_NAMES[currentMonth]})
              </span>
            </div>

            {/* ROW 1: WĄSKIE, CZYSTE BOKSY DLA STAŁYCH KWOT (CZYNSZ, RATA KREDYTU, KSIĘGOWOŚĆ) */}
            {constantBills.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {constantBills.map((bill) => {
                  const entry = currentMonthEntries[bill.id];
                  const isPaid = entry?.paid || false;
                  const effectiveAmount = getEffectiveBillAmount(bill, entry);
                  const inputAmount = getDisplayAmountValue(bill, entry);
                  const isEditing = editingFixedBillId === bill.id;
                  const accent = BILL_ACCENTS[bill.id] || {
                    color: '#d99b5a',
                    bg: 'rgba(217,155,90,0.12)',
                    border: 'rgba(217,155,90,0.35)',
                  };
                  const iconElement = BILL_ICONS[bill.iconName] || <FileText className="w-4 h-4" />;

                  return (
                    <div
                      key={bill.id}
                      className={`px-4 py-3.5 rounded-2xl border transition-all duration-200 select-none flex flex-col justify-between ${
                        isPaid
                          ? 'border-[#7ec29a]/40 bg-[#151c16]/85 shadow-md'
                          : 'border-[#33271e] hover:border-[#4d3a2b] bg-[#16110d]/95 shadow-md'
                      }`}
                    >
                      {/* Górny wiersz: Nazwa + małe ikony edycji i opłacenia */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div
                            className="w-7 h-7 rounded-xl flex items-center justify-center flex-shrink-0 [&>svg]:w-3.5 [&>svg]:h-3.5"
                            style={{
                              backgroundColor: accent.bg,
                              color: accent.color,
                              border: `1px solid ${accent.border}`,
                            }}
                          >
                            {iconElement}
                          </div>
                          <h3 className="text-sm font-medium text-[#e7dccf] truncate">
                            {bill.title}
                          </h3>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingFixedBillId(isEditing ? null : bill.id)}
                            title={isEditing ? 'Zakończ edycję kwoty' : 'Edytuj kwotę dla tego miesiąca'}
                            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all ${
                              isEditing
                                ? 'bg-[#d99b5a]/25 text-[#f1c38e] border border-[#d99b5a]/50'
                                : 'text-[#8c7b6d] hover:text-[#f5ede4] hover:bg-[#251b14] border border-transparent hover:border-[#382b20]'
                            }`}
                          >
                            {isEditing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleTogglePaid(bill.id)}
                            title={isPaid ? 'Oznaczone jako opłacone (kliknij, aby cofnąć)' : 'Oznacz jako opłacone'}
                            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all active:scale-95 ${
                              isPaid
                                ? 'bg-[#7ec29a]/20 text-[#7ec29a] border border-[#7ec29a]/40'
                                : 'text-[#7a6b5e] hover:text-[#7ec29a] hover:bg-[#1a241c] border border-[#2e231c]'
                            }`}
                          >
                            {isPaid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>

                      {/* Dolny wiersz: Duża czytelna kwota lub kompaktowe pole edycji */}
                      <div className="mt-2.5">
                        {isEditing ? (
                          <div className="relative flex items-center">
                            <input
                              type="text"
                              inputMode="decimal"
                              autoFocus
                              placeholder="0.00"
                              value={inputAmount}
                              onChange={(e) => handleAmountChange(bill.id, e.target.value)}
                              onBlur={() => handleAmountBlur(bill.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'Escape') {
                                  handleAmountBlur(bill.id);
                                  setEditingFixedBillId(null);
                                }
                              }}
                              className="w-full bg-[#100c09] border border-[#d99b5a]/60 focus:border-[#d99b5a] rounded-xl px-3 py-1.5 text-base font-mono font-semibold text-[#f5ede4] outline-none pr-9 privacy-mask"
                            />
                            <span className="absolute right-3 text-xs text-[#9e8f82] font-mono pointer-events-none">
                              zł
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-baseline justify-between gap-2">
                            <div className="text-2xl font-light font-mono text-[#f5ede4] tracking-tight privacy-mask whitespace-nowrap">
                              {effectiveAmount.toLocaleString('pl-PL', {
                                minimumFractionDigits: effectiveAmount % 1 === 0 ? 0 : 2,
                                maximumFractionDigits: 2,
                              })}{' '}
                              <span className="text-xs text-[#9e8f82] font-normal">zł</span>
                            </div>
                            <span
                              className={`text-[10px] font-mono whitespace-nowrap ${
                                isPaid ? 'text-[#7ec29a]' : 'text-[#7a6b5e]'
                              }`}
                            >
                              {isPaid
                                ? 'Opłacono ✓'
                                : bill.dueDay === -1
                                ? 'Automatycznie'
                                : `Do ${bill.dueDay}.`}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ROW 2: PEŁNE KARTY OPŁAT ZMIENNYCH (PRĄD, NADPŁATA KREDYTU, PODATKI I ZUS) */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {variableBills.map((bill) => {
                const entry = currentMonthEntries[bill.id];
                const isPaid = entry?.paid || false;
                const amount = getDisplayAmountValue(bill, entry);
                const statusInfo = getBillStatus(bill, entry, currentYear, currentMonth);
                const accent = BILL_ACCENTS[bill.id] || {
                  color: '#d99b5a',
                  bg: 'rgba(217,155,90,0.12)',
                  border: 'rgba(217,155,90,0.35)',
                };
                const iconElement = BILL_ICONS[bill.iconName] || <FileText className="w-5 h-5" />;

                return (
                  <div
                    key={bill.id}
                    className={`glass-panel p-5 rounded-3xl border transition-all duration-200 relative flex flex-col justify-between select-none ${
                      isPaid
                        ? 'border-[#7ec29a]/30 bg-[#161a16]/70 shadow-lg'
                        : statusInfo.status === 'reminder_active'
                        ? 'border-[#d99b5a]/50 bg-[#211812]/90 shadow-xl'
                        : statusInfo.status === 'overdue'
                        ? 'border-[#e07a68]/50 bg-[#251513]/90 shadow-xl'
                        : 'border-[#382b20] hover:border-[#4d3a2b] bg-[#140f0c]/90 shadow-md'
                    }`}
                  >
                {/* Header: Icon, Title & Status Pill */}
                <div>
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-10 h-10 rounded-2xl flex items-center justify-center flex-shrink-0 transition-transform hover:scale-105"
                        style={{
                          backgroundColor: accent.bg,
                          color: accent.color,
                          border: `1px solid ${accent.border}`,
                        }}
                      >
                        {iconElement}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base font-semibold text-[#f5ede4] leading-tight">
                            {bill.id === 'mortgage_overpayment' ? 'Dyspozycja' : bill.title}
                          </h3>
                          {bill.id === 'mortgage_overpayment' && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#b49be2]/20 text-[#d4bcf6] border border-[#b49be2]/35">
                              Auto-sync z Kredytem
                            </span>
                          )}
                          {bill.defaultAmount && bill.defaultAmount > 0 && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/35">
                              Stała: {bill.defaultAmount.toLocaleString('pl-PL')} zł
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Top right corner: Info 'i' button & Delete for custom bills */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* Info 'i' button with Popover & native tooltip */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setActiveInfoBillId(activeInfoBillId === bill.id ? null : bill.id)}
                          title={`Termin płatności: ${bill.dueDayDescription}\nPrzypomnienie: ${bill.reminderDayDescription}`}
                          className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
                            activeInfoBillId === bill.id
                              ? 'bg-[#d99b5a]/25 text-[#d99b5a] border border-[#d99b5a]/50 shadow-sm'
                              : 'text-[#8c7b6d] hover:text-[#d99b5a] hover:bg-[#251b14] border border-[#382b20]/60'
                          }`}
                        >
                          <Info className="w-3.5 h-3.5" />
                        </button>

                        {/* Floating Info Popover */}
                        {activeInfoBillId === bill.id && (
                          <div
                            className="absolute right-0 top-8 z-30 w-64 p-3 rounded-2xl bg-[#140f0c]/98 backdrop-blur-xl border border-[#3d2c20] shadow-[0_12px_36px_rgba(0,0,0,0.85)] space-y-2 animate-in fade-in zoom-in-95 duration-150"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-between pb-1.5 border-b border-[#251b14]">
                              <span className="text-[10px] font-mono uppercase text-[#d99b5a] font-semibold flex items-center gap-1.5">
                                <Info className="w-3 h-3 text-[#d99b5a]" />
                                Harmonogram opłaty
                              </span>
                              <button
                                onClick={() => setActiveInfoBillId(null)}
                                className="text-[#7a6b5e] hover:text-[#f5ede4] p-0.5 rounded-full hover:bg-[#251b14]"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="text-xs space-y-1.5 pt-0.5">
                              <div>
                                <span className="block text-[10px] uppercase font-mono text-[#7a6b5e]">Termin płatności:</span>
                                <span className="font-mono text-[#f5ede4] text-xs font-medium">
                                  {bill.dueDayDescription}
                                </span>
                              </div>
                              <div>
                                <span className="block text-[10px] uppercase font-mono text-[#7a6b5e]">Przypomnienie:</span>
                                <span className="font-mono text-[#d99b5a] text-xs font-medium">
                                  {bill.reminderDayDescription}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Delete button for custom bills */}
                      {bill.id.startsWith('custom_') && (
                        <button
                          onClick={() => onDeleteFixedBill(bill.id)}
                          className="p-1 rounded-full text-[#7a6b5e] hover:text-[#e07a68] transition-colors"
                          title="Usuń tę stałą opłatę"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Status Badge */}
                  <div className="mb-3">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-all ${
                        statusInfo.badgeStyle === 'paid'
                          ? 'bg-[#7ec29a]/15 text-[#7ec29a] border border-[#7ec29a]/30'
                          : statusInfo.badgeStyle === 'active'
                          ? 'bg-[#d99b5a]/20 text-[#f5ede4] border border-[#d99b5a]/50 animate-pulse'
                          : statusInfo.badgeStyle === 'overdue'
                          ? 'bg-[#e07a68]/20 text-[#f39585] border border-[#e07a68]/40'
                          : 'bg-[#251b14] text-[#9e8f82] border border-[#382b20]'
                      }`}
                    >
                      {statusInfo.badgeStyle === 'paid' ? (
                        <Check className="w-3 h-3 stroke-[2.5]" />
                      ) : statusInfo.badgeStyle === 'active' ? (
                        <Bell className="w-3 h-3 text-[#d99b5a]" />
                      ) : statusInfo.badgeStyle === 'overdue' ? (
                        <AlertCircle className="w-3 h-3 text-[#e07a68]" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      <span>{statusInfo.badgeText}</span>
                    </span>
                  </div>
                </div>

                {/* Amount Input & Actions */}
                <div className="pt-2 border-t border-[#2e231c] space-y-3">
                  <div>
                    <label className="text-[11px] uppercase tracking-wider text-[#9e8f82] font-semibold block mb-1">
                      Kwota za {POLISH_MONTH_NAMES[currentMonth].toLowerCase()} (PLN):
                    </label>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={amount}
                        onChange={(e) => handleAmountChange(bill.id, e.target.value)}
                        onBlur={() => handleAmountBlur(bill.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            handleAmountBlur(bill.id);
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        className="w-full bg-[#100c09] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-sm font-mono font-semibold text-[#f5ede4] placeholder-[#5a4c40] outline-none transition-all pr-10 privacy-mask"
                      />
                      <span className="absolute right-3 text-xs text-[#7a6b5e] font-mono pointer-events-none">
                        zł
                      </span>
                    </div>
                  </div>

                  {/* Actions: Mark Paid toggle & Email reminder */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleTogglePaid(bill.id)}
                      className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium transition-all active:scale-95 ${
                        isPaid
                          ? 'bg-[#7ec29a]/20 text-[#7ec29a] border border-[#7ec29a]/40 hover:bg-[#7ec29a]/30'
                          : 'bg-[#251b14] hover:bg-[#2e2016] text-[#f5ede4] border border-[#382b20] hover:border-[#7ec29a]/50'
                      }`}
                    >
                      {isPaid ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-[#7ec29a]" />
                          <span>Opłacono ✓</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#9e8f82]" />
                          <span>Oznacz jako opłacone</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleSendEmailReminder(bill)}
                      title="Wyślij natychmiastowe przypomnienie e-mail"
                      className="p-2 rounded-xl bg-[#251b14] hover:bg-[#2e2016] text-[#9e8f82] hover:text-[#d99b5a] border border-[#382b20] transition-all active:scale-95 flex-shrink-0"
                    >
                      <Bell className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
            </div>
          </div>
        );
      })()}

      {/* SECTION 2: STICKY NOTES FOR PERSONAL ERRANDS */}
      <div className="pt-6 border-t border-[#2e231c]">
        {/* Sticky Notes Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-light text-[#f5ede4] tracking-tight flex items-center gap-2">
              <StickyIcon className="w-5 h-5 text-[#d99b5a]" />
              <span>Sprawy bieżące i notatki</span>
            </h2>
          </div>

          {/* Controls: Filter Tabs + New Sticky Note Button */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center glass-pill rounded-full border border-[#382b20] p-1 bg-[#140f0c] text-xs">
              <button
                onClick={() => setStickyFilter('all')}
                className={`px-3 py-1 rounded-full transition-all ${
                  stickyFilter === 'all'
                    ? 'bg-[#f5ede4] text-[#120e0a] font-medium shadow-sm'
                    : 'text-[#9e8f82] hover:text-[#f5ede4]'
                }`}
              >
                Wszystkie ({personalTasks.length})
              </button>
              <button
                onClick={() => setStickyFilter('todo')}
                className={`px-3 py-1 rounded-full transition-all ${
                  stickyFilter === 'todo'
                    ? 'bg-[#f5ede4] text-[#120e0a] font-medium shadow-sm'
                    : 'text-[#9e8f82] hover:text-[#f5ede4]'
                }`}
              >
                Do załatwienia ({activePersonalTasks.length})
              </button>
              <button
                onClick={() => setStickyFilter('done')}
                className={`px-3 py-1 rounded-full transition-all ${
                  stickyFilter === 'done'
                    ? 'bg-[#f5ede4] text-[#120e0a] font-medium shadow-sm'
                    : 'text-[#9e8f82] hover:text-[#f5ede4]'
                }`}
              >
                Załatwione ({donePersonalTasks.length})
              </button>
            </div>

            <button
              onClick={() => setIsAddingSticky((prev) => !prev)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#d99b5a] hover:bg-[#e6a867] text-[#120e0a] text-xs font-semibold shadow-lg shadow-[#d99b5a]/20 transition-all active:scale-95"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Nowa sprawa</span>
            </button>
          </div>
        </div>

        {/* INLINE NEW STICKY NOTE FORM (when open) */}
        {isAddingSticky && (
          <form
            onSubmit={handleCreateStickyNote}
            className="mb-6 p-5 rounded-3xl border border-[#d99b5a]/50 bg-[#1e1712]/95 shadow-2xl relative overflow-hidden animate-in fade-in slide-in-from-top-2 duration-300"
          >
            {/* Washi tape decoration */}
            <div className="w-20 h-4 bg-white/10 rounded-sm absolute -top-2 left-1/2 -translate-x-1/2 backdrop-blur-md shadow-sm border border-white/20 rotate-[-1deg]" />

            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#d99b5a]" />
                <h3 className="text-sm font-semibold text-[#f5ede4]">
                  Nowa karteczka osobista
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddingSticky(false)}
                className="text-[#9e8f82] hover:text-[#f5ede4]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <input
                  type="text"
                  required
                  placeholder="np. Fryzjer - piątek o 15:30, Badania okresowe..."
                  value={newStickyTitle}
                  onChange={(e) => setNewStickyTitle(e.target.value)}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3.5 py-2.5 text-sm text-[#f5ede4] placeholder-[#6b5b4f] outline-none"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#9e8f82] flex-shrink-0" />
                  <input
                    type="date"
                    value={newStickyDate}
                    onChange={(e) => setNewStickyDate(e.target.value)}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#9e8f82] flex-shrink-0" />
                  <input
                    type="time"
                    value={newStickyTime}
                    onChange={(e) => setNewStickyTime(e.target.value)}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  />
                </div>
              </div>

              <div>
                <textarea
                  rows={2}
                  placeholder="Notatka / szczegóły (opcjonalnie)..."
                  value={newStickyNotes}
                  onChange={(e) => setNewStickyNotes(e.target.value)}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3.5 py-2 text-xs text-[#f5ede4] placeholder-[#6b5b4f] outline-none resize-none"
                />
              </div>

              {/* Recurrence selector */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-[#9e8f82] flex items-center gap-1 mr-1">
                  <RefreshCw className="w-3.5 h-3.5 text-[#d99b5a]" />
                  Cykliczność:
                </span>
                {(
                  [
                    { val: '', label: 'Jednorazowa' },
                    { val: 'daily', label: 'Co dzień' },
                    { val: 'weekly', label: 'Co tydzień' },
                    { val: 'monthly', label: 'Co miesiąc' },
                  ] as { val: TaskRecurrence | ''; label: string }[]
                ).map((opt) => {
                  const active = newStickyRecurrence === opt.val;
                  return (
                    <button
                      key={opt.val || 'once'}
                      type="button"
                      onClick={() => setNewStickyRecurrence(opt.val)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-all ${
                        active
                          ? 'bg-[#d99b5a]/20 border-[#d99b5a]/60 text-[#f1c38e]'
                          : 'bg-[#120e0a] border-[#382b20] text-[#9e8f82] hover:text-[#f5ede4]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Color picker & Email reminder checkbox */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#2e231c]">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#9e8f82]">Kolor karteczki:</span>
                  <div className="flex items-center gap-1.5">
                    {(Object.keys(STICKY_COLOR_THEMES) as StickyNoteColor[]).map((col) => {
                      const theme = STICKY_COLOR_THEMES[col];
                      const isSelected = newStickyColor === col;
                      return (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setNewStickyColor(col)}
                          className={`w-6 h-6 rounded-full transition-transform ${
                            isSelected ? 'scale-125 ring-2 ring-white ring-offset-2 ring-offset-[#1e1712]' : 'hover:scale-110'
                          }`}
                          style={{ backgroundColor: theme.dotBg }}
                          title={theme.name}
                        />
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#9e8f82] cursor-pointer hover:text-[#f5ede4]">
                  <input
                    type="checkbox"
                    checked={newStickyEmailReminder}
                    onChange={(e) => setNewStickyEmailReminder(e.target.checked)}
                    className="rounded border-[#382b20] bg-[#120e0a] text-[#d99b5a] focus:ring-0"
                  />
                  <span>Powiadom mnie e-mailem</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddingSticky(false)}
                  className="px-4 py-2 rounded-xl text-xs text-[#9e8f82] hover:text-[#f5ede4]"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#d99b5a] hover:bg-[#e6a867] text-[#120e0a] text-xs font-semibold shadow-md active:scale-95 transition-all"
                >
                  Dodaj karteczkę
                </button>
              </div>
            </div>
          </form>
        )}

        {/* STICKY NOTES GRID */}
        {filteredStickyNotes.length === 0 ? (
          <div className="py-16 text-center flex flex-col items-center justify-center border border-dashed border-[#2e231c] rounded-3xl p-6 bg-[#140f0c]/40">
            <StickyIcon className="w-8 h-8 text-[#5a4a3e] mb-2" />
            <h3 className="text-sm font-medium text-[#f5ede4]">
              {stickyFilter === 'done'
                ? 'Brak załatwionych spraw'
                : stickyFilter === 'todo'
                ? 'Wszystkie sprawy załatwione! 🎉'
                : 'Brak spraw osobistych'}
            </h3>
            <p className="text-xs text-[#9e8f82] max-w-sm mt-1">
              Dodaj pierwszą karteczkę na fryzjera, wizytę, zakupy lub powiedz do asystenta:
              „Fryzjer za tydzień o 15”.
            </p>
            <button
              onClick={() => setIsAddingSticky(true)}
              className="mt-4 px-4 py-2 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-medium shadow-md transition-all active:scale-95"
            >
              + Dodaj pierwszą karteczkę
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredStickyNotes.map((task, idx) => {
              const colorKey: StickyNoteColor =
                task.stickyColor ||
                (idx % 6 === 0
                  ? 'honey'
                  : idx % 6 === 1
                  ? 'mint'
                  : idx % 6 === 2
                  ? 'lavender'
                  : idx % 6 === 3
                  ? 'coral'
                  : idx % 6 === 4
                  ? 'azure'
                  : 'coffee');

              const theme = STICKY_COLOR_THEMES[colorKey];
              const isDone = task.status === 'done' || task.status === 'paid';
              const tiltDegree = idx % 2 === 0 ? -1 : 1;

              return (
                <div
                  key={task.id}
                  style={{
                    background: theme.bg,
                    borderColor: theme.border,
                    transform: `rotate(${tiltDegree}deg)`,
                  }}
                  className={`group rounded-3xl border p-5 shadow-xl transition-all duration-300 hover:rotate-0 hover:scale-[1.02] hover:shadow-2xl relative flex flex-col justify-between select-none ${
                    isDone ? 'opacity-70 hover:opacity-100' : ''
                  }`}
                >
                  {/* Washi tape decoration at top */}
                  <div className="w-14 h-3.5 bg-white/10 rounded-sm absolute -top-1.5 left-1/2 -translate-x-1/2 backdrop-blur-md shadow-sm border border-white/15 rotate-[-0.5deg]" />

                  {/* Top bar: Checkbox, Color dots, Delete */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <button
                        onClick={() => onToggleStatus(task.id)}
                        className={`w-6 h-6 rounded-full flex items-center justify-center border transition-all active:scale-90 ${
                          isDone
                            ? 'bg-[#7ec29a] border-[#7ec29a] text-[#120e0a]'
                            : 'border-[#7a6b5e] hover:border-white text-transparent hover:text-[#7a6b5e]'
                        }`}
                        title={isDone ? 'Oznacz jako do zrobienia' : 'Oznacz jako załatwione'}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </button>

                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        {(Object.keys(STICKY_COLOR_THEMES) as StickyNoteColor[]).slice(0, 4).map((col) => (
                          <button
                            key={col}
                            type="button"
                            onClick={() => handleChangeStickyColor(task, col)}
                            className="w-3 h-3 rounded-full hover:scale-125 transition-transform"
                            style={{ backgroundColor: STICKY_COLOR_THEMES[col].dotBg }}
                            title={STICKY_COLOR_THEMES[col].name}
                          />
                        ))}
                      </div>

                      <button
                        onClick={() => onDeleteTask(task.id)}
                        className="p-1 rounded-full text-[#9e8f82] hover:text-[#e07a68] transition-colors"
                        title="Usuń sprawę"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Task Title */}
                    <h3
                      className={`text-base font-medium leading-snug transition-all ${
                        isDone
                          ? 'line-through text-[#9e8f82]'
                          : 'text-[#f5ede4]'
                      }`}
                    >
                      {task.title}
                    </h3>

                    {/* Task Notes / Description */}
                    {(task.description || task.notes) && (
                      <p className="text-xs text-[#b8a89a] mt-2 whitespace-pre-wrap leading-relaxed line-clamp-3">
                        {task.notes || task.description}
                      </p>
                    )}
                  </div>

                  {/* Bottom Footer: Date/Time & Badges */}
                  <div className="pt-4 mt-3 border-t border-white/10 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-[#d5c6b8] flex-wrap">
                      {task.dueDate && (
                        <span className="flex items-center gap-1 font-mono">
                          <Calendar className="w-3 h-3 text-[#d99b5a]" />
                          <span>
                            {new Date(task.dueDate).toLocaleDateString('pl-PL', {
                              day: 'numeric',
                              month: 'short',
                            })}
                          </span>
                        </span>
                      )}

                      {task.dueTime && (
                        <span className="flex items-center gap-1 font-mono">
                          <Clock className="w-3 h-3 text-[#7ec29a]" />
                          <span>{task.dueTime}</span>
                        </span>
                      )}

                      {task.recurrence && (
                        <span
                          className="flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] bg-[#b49be2]/20 text-[#d4bcf6] border border-[#b49be2]/30"
                          title="Karteczka cykliczna — po odhaczeniu przesuwa się automatycznie"
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          <span>
                            {task.recurrence === 'daily'
                              ? 'Co dzień'
                              : task.recurrence === 'weekly'
                              ? 'Co tydzień'
                              : 'Co miesiąc'}
                          </span>
                        </span>
                      )}

                      {task.remindByEmail && (
                        <span
                          className="flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px]"
                          style={{ backgroundColor: theme.badgeBg, color: theme.accent }}
                          title="Powiadomienie e-mail aktywne"
                        >
                          <Mail className="w-2.5 h-2.5" />
                          <span>E-mail</span>
                        </span>
                      )}
                    </div>

                    {isDone && (
                      <span className="text-[10px] uppercase font-bold tracking-wider text-[#7ec29a]">
                        Załatwione ✓
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION 3: CELE NA 2027 */}
      <div className="pt-8 border-t border-[#2e231c]/70 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#2a1e16] border border-[#d99b5a]/40 flex items-center justify-center text-[#d99b5a] shadow-sm">
              <Target className="w-4 h-4" />
            </div>
            <h2 className="text-lg font-light text-[#f5ede4] flex items-center gap-2">
              <span>Cele na 2027</span>
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setIsAddingGoal((prev) => !prev)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#d99b5a] hover:bg-[#e6a867] text-[#120e0a] text-xs font-semibold shadow-lg shadow-[#d99b5a]/20 transition-all active:scale-95 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Nowy cel</span>
          </button>
        </div>

        {/* STAŁE CELE 1 & 2 OBOK SIEBIE: ROCZNY PRZYCHÓD 300K + ŚREDNIA NADPŁAT 5 000 ZŁ */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* STAŁY CEL 1: ROCZNY PRZYCHÓD 300 000 ZŁ */}
          <div className="glass-panel rounded-3xl border border-[#d99b5a]/35 p-4 sm:p-5 flex flex-col justify-between gap-3 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#d99b5a]/15 border border-[#d99b5a]/35 flex items-center justify-center text-[#d99b5a] shrink-0">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <span className="text-sm sm:text-base font-medium text-[#f5ede4] truncate">
                  Roczny przychód 2027
                </span>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold border whitespace-nowrap shrink-0 privacy-mask ${
                  revenue2027 >= REVENUE_2027_TARGET
                    ? 'bg-[#7ec29a]/20 text-[#9ee2b9] border-[#7ec29a]/40'
                    : 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/35'
                }`}
              >
                {revenue2027Percent.toFixed(1)}%
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                  <span className="text-2xl sm:text-3xl font-light text-[#f5ede4] font-mono tracking-tight privacy-mask">
                    {revenue2027.toLocaleString('pl-PL')} zł
                  </span>
                  <span className="text-xs text-[#9e8f82] font-mono">
                    / 300 000 zł
                  </span>
                </div>

                <span className="text-[11px] font-mono text-[#9e8f82] privacy-mask whitespace-nowrap">
                  {revenue2027Remaining > 0
                    ? `Pozostało: ${revenue2027Remaining.toLocaleString('pl-PL')} zł`
                    : 'Cel osiągnięty! 🎉'}
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-[#1a130e] border border-[#2e231c] overflow-hidden privacy-mask">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${
                    revenue2027 >= REVENUE_2027_TARGET
                      ? 'bg-gradient-to-r from-[#5ea378] to-[#7ec29a]'
                      : 'bg-gradient-to-r from-[#d99b5a] via-[#e6ab6e] to-[#f5ede4]'
                  }`}
                  style={{ width: `${Math.min(100, revenue2027Percent)}%` }}
                />
              </div>
            </div>
          </div>

          {/* STAŁY CEL 2: ŚREDNIA NADPŁAT KREDYTU NA KONIEC 2027 (5 000 ZŁ/MC) */}
          <div className="glass-panel rounded-3xl border border-[#b49be2]/35 p-4 sm:p-5 flex flex-col justify-between gap-3 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#b49be2]/15 border border-[#b49be2]/35 flex items-center justify-center text-[#d4bcf6] shrink-0">
                  <Landmark className="w-4 h-4" />
                </div>
                <span className="text-sm sm:text-base font-medium text-[#f5ede4] truncate">
                  Średnia nadpłat (5 000 zł)
                </span>
              </div>

              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold border whitespace-nowrap shrink-0 privacy-mask ${
                  !mortgage2027Pacing.isBelowBase
                    ? 'bg-[#7ec29a]/20 text-[#9ee2b9] border-[#7ec29a]/40'
                    : 'bg-[#e07a68]/15 text-[#f19b8c] border-[#e07a68]/35'
                }`}
              >
                {!mortgage2027Pacing.isBelowBase
                  ? `+${Math.round(mortgage2027Pacing.diffToBase).toLocaleString('pl-PL')} zł/mc ✓`
                  : `${Math.round(mortgage2027Pacing.diffToBase).toLocaleString('pl-PL')} zł/mc`}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="p-2 sm:p-2.5 rounded-2xl bg-[#140e0a] border border-[#2e231c] min-w-0">
                <div className="text-[10px] font-mono uppercase text-[#9e8f82] truncate">Średnia</div>
                <div className="mt-0.5 text-xs sm:text-sm font-semibold font-mono text-[#f5ede4] privacy-mask whitespace-nowrap">
                  {Math.round(mortgage2027Pacing.averageOverpayment).toLocaleString('pl-PL')} zł
                </div>
              </div>

              <div className="p-2 sm:p-2.5 rounded-2xl bg-[#140e0a] border border-[#2e231c] min-w-0">
                <div className="text-[10px] font-mono uppercase text-[#9e8f82] truncate">Dopłata do 5k</div>
                <div
                  className={`mt-0.5 text-xs sm:text-sm font-semibold font-mono privacy-mask whitespace-nowrap ${
                    mortgage2027Pacing.cumulativeShortfall > 0 ? 'text-[#f19b8c]' : 'text-[#7ec29a]'
                  }`}
                >
                  {mortgage2027Pacing.cumulativeShortfall > 0
                    ? `+${Math.round(mortgage2027Pacing.cumulativeShortfall).toLocaleString('pl-PL')} zł`
                    : '0 zł ✓'}
                </div>
              </div>

              <div className="p-2 sm:p-2.5 rounded-2xl bg-[#140e0a] border border-[#2e231c] min-w-0">
                <div className="text-[10px] font-mono uppercase text-[#9e8f82] truncate">Tempo 2027</div>
                <div className="mt-0.5 text-xs sm:text-sm font-semibold font-mono text-[#d4bcf6] privacy-mask whitespace-nowrap">
                  {mortgage2027Pacing.neededPerRemainingMonth.toLocaleString('pl-PL')} zł
                </div>
              </div>
            </div>

            <div className="w-full h-2.5 rounded-full bg-[#1a130e] border border-[#2e231c] overflow-hidden privacy-mask">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  !mortgage2027Pacing.isBelowBase
                    ? 'bg-gradient-to-r from-[#5ea378] to-[#7ec29a]'
                    : 'bg-gradient-to-r from-[#9b7fd1] to-[#d4bcf6]'
                }`}
                style={{ width: `${mortgage2027Pacing.progressPercent}%` }}
              />
            </div>
          </div>
        </div>

        {/* STAŁE CELE 3 & 4: COMIESIĘCZNE ODHACZANIE + KUMULACYJNY LICZNIK (IKE 200 ZŁ & PODUSZKA 150 ZŁ) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* IKE 200 zł / miesiąc */}
          <div
            className={`glass-panel rounded-3xl border p-4 sm:p-5 space-y-3.5 transition-all shadow-xl ${
              isIkeCurrentMonthChecked
                ? 'border-[#7ec29a]/45 bg-[#151b16]/85'
                : 'border-[#2e231c]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#7ec29a]/15 border border-[#7ec29a]/35 flex items-center justify-center text-[#7ec29a] shrink-0">
                  <PiggyBank className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-medium text-[#f5ede4] truncate">IKE (S&amp;P 500)</h3>
                  <span className="text-[11px] font-mono text-[#9e8f82]">
                    1 szt. / mies. (~{etfLivePrice.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł)
                  </span>
                </div>
              </div>

              {/* Comiesięczny ptaszek (dodaje +1 szt. ETFSP500 po bieżącym kursie, resetuje się co miesiąc) */}
              <button
                type="button"
                onClick={() => handleToggleMonthlyGoalMonth('ike', activeCheckMonthKey)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-2xl border text-xs font-mono font-semibold transition-all active:scale-95 whitespace-nowrap shrink-0 ${
                  isIkeCurrentMonthChecked
                    ? 'bg-[#7ec29a] text-[#120e0a] border-[#7ec29a] shadow-md shadow-[#7ec29a]/25'
                    : 'bg-[#1a1410] text-[#f5ede4] border-[#382b20] hover:border-[#7ec29a]/50'
                }`}
                title={
                  isIkeCurrentMonthChecked
                    ? `Kupiono 1 szt. za ${activeCheckMonthLabel} — kliknij, aby cofnąć`
                    : `Odhacz zakup 1 szt. ETFSP500 (~${etfLivePrice.toFixed(2)} zł) za ${activeCheckMonthLabel}`
                }
              >
                <Check className={`w-4 h-4 ${isIkeCurrentMonthChecked ? 'stroke-[3]' : 'text-[#9e8f82]'}`} />
                <span>{activeCheckMonthLabel}</span>
              </button>
            </div>

            {/* LIVE WYCENA PORTFELA ETFSP500 (GPW) */}
            <div className="p-3 rounded-2xl bg-[#140e0a] border border-[#2e231c] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-[#9e8f82]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#7ec29a] animate-pulse" />
                  <span>ETFSP500 (GPW) • {ikeUnits} szt.</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={fetchEtfQuote}
                    disabled={isLoadingEtf}
                    title={
                      etfLastFetched
                        ? `Odśwież kurs (ostatnio: ${new Date(etfLastFetched).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })})`
                        : 'Odśwież aktualny kurs ETFSP500 z GPW'
                    }
                    className="p-1 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEtf ? 'animate-spin text-[#d99b5a]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenIkePortfolioEditor}
                    title="Dokup jednostki lub edytuj stan IKE"
                    className="px-2 py-0.5 rounded-lg text-[10px] font-mono bg-[#241b14] hover:bg-[#32241a] text-[#f1c38e] border border-[#d99b5a]/30 transition-colors"
                  >
                    + Dokup
                  </button>
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <div className="flex items-baseline gap-2 whitespace-nowrap">
                  <span className="text-xl sm:text-2xl font-semibold text-[#f5ede4] font-mono privacy-mask">
                    {ikeCurrentValue.toLocaleString('pl-PL', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    zł
                  </span>
                  <span
                    className={`text-xs font-mono font-semibold privacy-mask ${
                      ikeProfitPln >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'
                    }`}
                  >
                    {ikeProfitPln >= 0 ? '+' : ''}
                    {ikeProfitPln.toLocaleString('pl-PL', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    zł ({ikeProfitPercent >= 0 ? '+' : ''}
                    {ikeProfitPercent.toFixed(1)}%)
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#9e8f82] pt-1 border-t border-[#261d17]">
                <span className="whitespace-nowrap">
                  Kurs:{' '}
                  <strong className="text-[#f5ede4]">
                    {etfLivePrice.toLocaleString('pl-PL', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    zł
                  </strong>
                  {etfChangePercent !== null && (
                    <span
                      className={`ml-1 text-[10px] ${
                        etfChangePercent >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'
                      }`}
                    >
                      ({etfChangePercent >= 0 ? '+' : ''}
                      {etfChangePercent.toFixed(2)}%)
                    </span>
                  )}
                </span>
                <span className="whitespace-nowrap privacy-mask">
                  Wkład: {ikeInvestedCost.toLocaleString('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} zł
                </span>
              </div>

              {/* Inline form: + Dokup jednostki / Edytuj stan */}
              {isEditingIkePortfolio && (
                <form
                  onSubmit={handleSaveIkePortfolio}
                  className="mt-2 pt-2.5 border-t border-[#2e231c] space-y-2.5 animate-in fade-in duration-150"
                >
                  <div className="flex items-center gap-1 p-0.5 rounded-full bg-[#120e0a] border border-[#2e231c] text-[10px] font-mono w-fit">
                    <button
                      type="button"
                      onClick={() => setIkeEditMode('buy')}
                      className={`px-2.5 py-1 rounded-full transition-all ${
                        ikeEditMode === 'buy'
                          ? 'bg-[#d99b5a] text-[#120e0a] font-semibold'
                          : 'text-[#9e8f82] hover:text-[#f5ede4]'
                      }`}
                    >
                      Dokup szt.
                    </button>
                    <button
                      type="button"
                      onClick={() => setIkeEditMode('set')}
                      className={`px-2.5 py-1 rounded-full transition-all ${
                        ikeEditMode === 'set'
                          ? 'bg-[#d99b5a] text-[#120e0a] font-semibold'
                          : 'text-[#9e8f82] hover:text-[#f5ede4]'
                      }`}
                    >
                      Ustaw stan
                    </button>
                  </div>

                  {ikeEditMode === 'buy' ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">
                          Ile szt. dokupiono
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0.0001"
                          required
                          value={ikeBuyUnitsInput}
                          onChange={(e) => setIkeBuyUnitsInput(e.target.value)}
                          className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs font-mono text-[#f5ede4] outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">
                          Cena za 1 szt. (zł)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="1"
                          required
                          value={ikeBuyPriceInput}
                          onChange={(e) => setIkeBuyPriceInput(e.target.value)}
                          className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs font-mono text-[#f5ede4] outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">
                          Łącznie szt. ETF
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          required
                          value={ikeSetUnitsInput}
                          onChange={(e) => setIkeSetUnitsInput(e.target.value)}
                          className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs font-mono text-[#f5ede4] outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">
                          Łączny wkład (zł)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={ikeSetCostInput}
                          onChange={(e) => setIkeSetCostInput(e.target.value)}
                          className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs font-mono text-[#f5ede4] outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setIsEditingIkePortfolio(false)}
                      className="px-2.5 py-1 rounded-lg text-[11px] text-[#9e8f82] hover:text-[#f5ede4]"
                    >
                      Anuluj
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1 rounded-lg bg-[#f5ede4] text-[#120e0a] text-[11px] font-semibold"
                    >
                      Zapisz
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Kumulacyjny licznik 2027 (1 szt. ETFSP500 / mies.) */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 font-mono">
                <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                  <span className="text-sm font-semibold text-[#7ec29a]">
                    Cel 2027: {ikeChecked.length}/{IKE_YEARLY_UNITS_TARGET} szt.
                  </span>
                </div>
                <span className="text-[11px] text-[#9e8f82] whitespace-nowrap privacy-mask">
                  ~{ikeCheckedApproxPln.toLocaleString('pl-PL')} / {ikeYearlyApproxPln.toLocaleString('pl-PL')} zł
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-[#1a130e] border border-[#2e231c] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#5ea378] to-[#7ec29a] transition-all duration-500"
                  style={{ width: `${ikeProgressPercent}%` }}
                />
              </div>
            </div>

            {/* 12 klikalnych pigułek miesięcy 2027 */}
            <div className="grid grid-cols-6 gap-1">
              {SHORT_MONTHS_2027.map((mLabel, idx) => {
                const key = `2027-${String(idx + 1).padStart(2, '0')}`;
                const checked = ikeChecked.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleToggleMonthlyGoalMonth('ike', key)}
                    className={`py-1 rounded-lg text-[10px] font-mono border transition-all active:scale-95 ${
                      checked
                        ? 'bg-[#7ec29a]/25 text-[#9ee2b9] border-[#7ec29a]/50 font-semibold'
                        : 'bg-[#140e0a] text-[#7a6b5e] border-[#261d17] hover:text-[#c4b5a5]'
                    }`}
                  >
                    {mLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Poduszka finansowa 150 zł / miesiąc */}
          <div
            className={`glass-panel rounded-3xl border p-4 sm:p-5 space-y-3.5 transition-all shadow-xl ${
              isCushionCurrentMonthChecked
                ? 'border-[#7ec29a]/45 bg-[#151b16]/85'
                : 'border-[#2e231c]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#6ba4cd]/15 border border-[#6ba4cd]/35 flex items-center justify-center text-[#a9d0ed] shrink-0">
                  <Shield className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-medium text-[#f5ede4] truncate">
                    Poduszka finansowa
                  </h3>
                  <span className="text-[11px] font-mono text-[#9e8f82]">150 zł / mies.</span>
                </div>
              </div>

              {/* Comiesięczny ptaszek (resetuje się automatycznie kolejnego miesiąca) */}
              <button
                type="button"
                onClick={() => handleToggleMonthlyGoalMonth('cushion', activeCheckMonthKey)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-2xl border text-xs font-mono font-semibold transition-all active:scale-95 whitespace-nowrap shrink-0 ${
                  isCushionCurrentMonthChecked
                    ? 'bg-[#7ec29a] text-[#120e0a] border-[#7ec29a] shadow-md shadow-[#7ec29a]/25'
                    : 'bg-[#1a1410] text-[#f5ede4] border-[#382b20] hover:border-[#7ec29a]/50'
                }`}
                title={
                  isCushionCurrentMonthChecked
                    ? `Wpłacone za ${activeCheckMonthLabel} — kliknij, aby cofnąć`
                    : `Odhacz wpłatę poduszki (150 zł) za ${activeCheckMonthLabel}`
                }
              >
                <Check className={`w-4 h-4 ${isCushionCurrentMonthChecked ? 'stroke-[3]' : 'text-[#9e8f82]'}`} />
                <span>{activeCheckMonthLabel}</span>
              </button>
            </div>

            {/* Kumulacyjny licznik */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 font-mono">
                <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                  <span className="text-xl sm:text-2xl font-semibold text-[#a9d0ed] privacy-mask">
                    {cushionTotalSaved.toLocaleString('pl-PL')} zł
                  </span>
                  <span className="text-xs text-[#9e8f82]">/ {cushionYearlyTarget.toLocaleString('pl-PL')} zł</span>
                </div>
                <span className="text-[11px] text-[#9e8f82] whitespace-nowrap">
                  {cushionChecked.length}/12 mies.
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-[#1a130e] border border-[#2e231c] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#5689b0] to-[#a9d0ed] transition-all duration-500"
                  style={{ width: `${cushionProgressPercent}%` }}
                />
              </div>
            </div>

            {/* 12 klikalnych pigułek miesięcy 2027 */}
            <div className="grid grid-cols-6 gap-1">
              {SHORT_MONTHS_2027.map((mLabel, idx) => {
                const key = `2027-${String(idx + 1).padStart(2, '0')}`;
                const checked = cushionChecked.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleToggleMonthlyGoalMonth('cushion', key)}
                    className={`py-1 rounded-lg text-[10px] font-mono border transition-all active:scale-95 ${
                      checked
                        ? 'bg-[#6ba4cd]/25 text-[#c7e2f5] border-[#6ba4cd]/50 font-semibold'
                        : 'bg-[#140e0a] text-[#7a6b5e] border-[#261d17] hover:text-[#c4b5a5]'
                    }`}
                  >
                    {mLabel}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Inline Add Extra Goal Form */}
        {isAddingGoal && (
          <form
            onSubmit={handleCreateGoal}
            className="p-4 sm:p-5 rounded-3xl border border-[#d99b5a]/45 bg-[#1a130e]/95 shadow-2xl space-y-3 animate-in fade-in slide-in-from-top-2 duration-200"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-[#d99b5a]" />
                <h3 className="text-sm font-semibold text-[#f5ede4]">Dodatkowy cel na 2027</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddingGoal(false)}
                className="text-[#9e8f82] hover:text-[#f5ede4]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              required
              placeholder="np. Przebiec półmaraton, Nowy klient zagraniczny..."
              value={newGoalTitle}
              onChange={(e) => setNewGoalTitle(e.target.value)}
              className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3.5 py-2.5 text-sm text-[#f5ede4] placeholder-[#6b5b4f] outline-none"
              autoFocus
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.keys(GOAL_CATEGORIES) as YearlyGoalCategory[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNewGoalCategory(cat)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all ${
                      newGoalCategory === cat
                        ? 'bg-[#f5ede4] text-[#120e0a] border-[#f5ede4] font-semibold'
                        : `${GOAL_CATEGORIES[cat].color} opacity-75 hover:opacity-100`
                    }`}
                  >
                    {GOAL_CATEGORIES[cat].label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-0.5 rounded-full bg-[#120e0a] border border-[#2e231c] text-[10px] font-mono">
                {(['', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map((q) => (
                  <button
                    key={q || 'all'}
                    type="button"
                    onClick={() => setNewGoalQuarter(q)}
                    className={`px-2 py-1 rounded-full transition-all ${
                      newGoalQuarter === q
                        ? 'bg-[#d99b5a] text-[#120e0a] font-semibold'
                        : 'text-[#9e8f82] hover:text-[#f5ede4]'
                    }`}
                  >
                    {q || 'Cały rok'}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              placeholder="Krótka notatka / krok (opcjonalnie)..."
              value={newGoalNotes}
              onChange={(e) => setNewGoalNotes(e.target.value)}
              className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3.5 py-2 text-xs text-[#f5ede4] placeholder-[#6b5b4f] outline-none"
            />

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsAddingGoal(false)}
                className="px-3.5 py-2 rounded-xl text-xs text-[#9e8f82] hover:text-[#f5ede4]"
              >
                Anuluj
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md active:scale-95 transition-all"
              >
                Dodaj cel
              </button>
            </div>
          </form>
        )}

        {/* Extra Custom Goals (only rendered when user adds extra goals) */}
        {sortedGoals2027.length > 0 && (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#9e8f82] px-1">
              <span>Dodatkowe cele</span>
              <span>
                {completedGoalsCount}/{goals2027.length}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sortedGoals2027.map((goal) => {
                const catMeta = goal.category ? GOAL_CATEGORIES[goal.category] : null;
                const isEditing = editingGoalId === goal.id;

                if (isEditing) {
                  return (
                    <form
                      key={goal.id}
                      onSubmit={(e) => handleSaveEditGoal(e, goal.id)}
                      className="glass-panel rounded-2xl border border-[#d99b5a]/50 p-3.5 space-y-2.5"
                    >
                      <input
                        type="text"
                        required
                        value={editGoalTitle}
                        onChange={(e) => setEditGoalTitle(e.target.value)}
                        className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-sm text-[#f5ede4] outline-none"
                        autoFocus
                      />
                      <input
                        type="text"
                        placeholder="Notatka (opcjonalnie)..."
                        value={editGoalNotes}
                        onChange={(e) => setEditGoalNotes(e.target.value)}
                        className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-1.5 text-xs text-[#f5ede4] outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1">
                          {(Object.keys(GOAL_CATEGORIES) as YearlyGoalCategory[]).map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setEditGoalCategory(cat)}
                              className={`px-2 py-0.5 rounded-full text-[10px] border transition-all ${
                                editGoalCategory === cat
                                  ? 'bg-[#f5ede4] text-[#120e0a] border-[#f5ede4] font-semibold'
                                  : `${GOAL_CATEGORIES[cat].color} opacity-75`
                              }`}
                            >
                              {GOAL_CATEGORIES[cat].label}
                            </button>
                          ))}
                        </div>
                        <select
                          value={editGoalQuarter}
                          onChange={(e) => setEditGoalQuarter(e.target.value as any)}
                          className="bg-[#120e0a] border border-[#382b20] rounded-lg px-2 py-1 text-[11px] font-mono text-[#f5ede4] outline-none"
                        >
                          <option value="">Cały rok</option>
                          <option value="Q1">Q1</option>
                          <option value="Q2">Q2</option>
                          <option value="Q3">Q3</option>
                          <option value="Q4">Q4</option>
                        </select>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditingGoalId(null)}
                          className="px-3 py-1.5 rounded-xl text-xs text-[#9e8f82] hover:text-[#f5ede4]"
                        >
                          Anuluj
                        </button>
                        <button
                          type="submit"
                          className="px-4 py-1.5 rounded-xl bg-[#f5ede4] text-[#120e0a] text-xs font-semibold"
                        >
                          Zapisz
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={goal.id}
                    className={`glass-panel rounded-2xl border p-3.5 sm:p-4 transition-all flex items-start justify-between gap-3 ${
                      goal.completed
                        ? 'border-[#7ec29a]/30 bg-[#151b16]/75 opacity-75'
                        : 'border-[#2e231c] hover:border-[#d99b5a]/40'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => handleToggleGoal(goal.id)}
                        className={`mt-0.5 w-6 h-6 rounded-full border flex items-center justify-center shrink-0 transition-all active:scale-90 ${
                          goal.completed
                            ? 'bg-[#7ec29a] border-[#7ec29a] text-[#120e0a] shadow-sm shadow-[#7ec29a]/30'
                            : 'border-[#4a392d] hover:border-[#d99b5a] text-transparent'
                        }`}
                        title={goal.completed ? 'Cofnij ukończenie' : 'Oznacz cel jako zrealizowany'}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </button>

                      <div className="min-w-0 flex-1">
                        <h3
                          className={`text-sm font-medium leading-snug break-words ${
                            goal.completed ? 'line-through text-[#8c8075]' : 'text-[#f5ede4]'
                          }`}
                        >
                          {goal.title}
                        </h3>

                        {goal.notes && (
                          <p className="text-xs text-[#9e8f82] mt-1 leading-relaxed break-words">
                            {goal.notes}
                          </p>
                        )}

                        {(catMeta || goal.targetQuarter) && (
                          <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                            {catMeta && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${catMeta.color}`}
                              >
                                {catMeta.label}
                              </span>
                            )}
                            {goal.targetQuarter && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#251b14] text-[#c4b5a5] border border-[#382b20]">
                                {goal.targetQuarter} 2027
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEditGoal(goal)}
                        className="p-1.5 rounded-full text-[#7a6b5e] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
                        title="Edytuj cel"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteGoal(goal.id)}
                        className="p-1.5 rounded-full text-[#7a6b5e] hover:text-[#e07a68] hover:bg-[#2a1411] transition-colors"
                        title="Usuń cel"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* MODAL: ADD CUSTOM FIXED BILL */}
      {isAddBillOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-panel w-full max-w-md p-6 rounded-3xl border border-[#382b20] shadow-2xl relative">
            <button
              onClick={() => setIsAddBillOpen(false)}
              className="absolute top-4 right-4 text-[#9e8f82] hover:text-[#f5ede4]"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="w-5 h-5 text-[#d99b5a]" />
              <h3 className="text-lg font-semibold text-[#f5ede4]">
                Dodaj nową stałą opłatę
              </h3>
            </div>
            <p className="text-xs text-[#9e8f82] mb-4">
              Wprowadź nazwę, dzień terminu oraz dzień przypomnienia w każdym miesiącu.
            </p>

            <form onSubmit={handleCreateCustomBill} className="space-y-4">
              <div>
                <label className="text-xs text-[#9e8f82] block mb-1">
                  Nazwa opłaty / sprawy:
                </label>
                <input
                  type="text"
                  required
                  placeholder="np. Internet światłowód, Telefon, Ubezpieczenie OC..."
                  value={newBillTitle}
                  onChange={(e) => setNewBillTitle(e.target.value)}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-sm text-[#f5ede4] outline-none"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#9e8f82] block mb-1">
                    Termin płatności:
                  </label>
                  <select
                    value={newBillDueDay}
                    onChange={(e) => setNewBillDueDay(e.target.value)}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  >
                    <option value="-1">Ostatni dzień miesiąca</option>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>
                        Do {d}. dnia miesiąca
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs text-[#9e8f82] block mb-1">
                    Dzień przypomnienia:
                  </label>
                  <select
                    value={newBillReminderDay}
                    onChange={(e) => setNewBillReminderDay(e.target.value)}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  >
                    <option value="-1">W ostatni dzień miesiąca</option>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>
                        {d}. dnia miesiąca
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs text-[#9e8f82] block mb-1">
                  Dodatkowe uwagi / dane do przelewu (opcjonalnie):
                </label>
                <textarea
                  rows={2}
                  placeholder="np. nr umowy, numer konta..."
                  value={newBillNotes}
                  onChange={(e) => setNewBillNotes(e.target.value)}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddBillOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs text-[#9e8f82] hover:text-[#f5ede4]"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md active:scale-95 transition-all"
                >
                  Dodaj opłatę
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
