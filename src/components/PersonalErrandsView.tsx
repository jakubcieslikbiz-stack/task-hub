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
  ChevronDown,
  Mail,
  Sparkles,
  X,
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

  // Inline edit state for all compact monthly bill cards (click on amount to edit in place)
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  // Local draft strings for bill amount inputs (prevents snapping to 0 while typing/clearing & prevents sync races)
  const [draftBillAmounts, setDraftBillAmounts] = useState<Record<string, string>>({});

  // Expandable detail drawer for compact 2027 goals strip
  const [expandedGoal2027, setExpandedGoal2027] = useState<'revenue' | 'mortgage' | 'ike' | 'cushion' | null>(null);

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
      ...(newAmount !== undefined ? { amount: newAmount } : {}),
      paid: newPaid,
      paidAt: newPaid ? new Date().toISOString() : undefined,
    });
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
    <div className="space-y-5 animate-fade-in">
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

      {/* UNIFIED COMPACT MONTHLY BILLS GRID (stałe i zmienne w jednym spójnym, niskim układzie) */}
      {(() => {
        const BILL_DISPLAY_ORDER = [
          'rent',
          'mortgage_installment',
          'accounting',
          'electricity',
          'taxes_zus',
          'mortgage_overpayment',
        ];
        const orderedBills = [...fixedBills].sort((a, b) => {
          const ia = BILL_DISPLAY_ORDER.indexOf(a.id);
          const ib = BILL_DISPLAY_ORDER.indexOf(b.id);
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });

        return (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9e8f82]">
                Opłaty za {POLISH_MONTH_NAMES[currentMonth]} ({paidCount}/{fixedBills.length} opłacone)
              </h2>
              <span className="text-[11px] text-[#7a6b5e]">
                Kliknij kwotę, aby edytować • ikonka statusu przełącza opłacenie
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {orderedBills.map((bill) => {
                const entry = currentMonthEntries[bill.id];
                const isPaid = entry?.paid || false;
                const effectiveAmount = getEffectiveBillAmount(bill, entry);
                const inputAmount = getDisplayAmountValue(bill, entry);
                const statusInfo = getBillStatus(bill, entry, currentYear, currentMonth);
                const isEditing = editingBillId === bill.id;
                const accent = BILL_ACCENTS[bill.id] || {
                  color: '#d99b5a',
                  bg: 'rgba(217,155,90,0.12)',
                  border: 'rgba(217,155,90,0.35)',
                };
                const iconElement = BILL_ICONS[bill.iconName] || <FileText className="w-4 h-4" />;
                const displayTitle = bill.id === 'mortgage_overpayment' ? 'Dyspozycja' : bill.title;

                const statusText = isPaid
                  ? 'Opłacono'
                  : statusInfo.status === 'overdue'
                  ? 'Po terminie'
                  : statusInfo.status === 'reminder_active'
                  ? 'Do opłacenia'
                  : bill.dueDay === -1
                  ? 'Koniec m-ca'
                  : `Do ${bill.dueDay}.`;

                return (
                  <div
                    key={bill.id}
                    className={`relative px-3.5 py-3 rounded-2xl border transition-all duration-200 select-none flex flex-col justify-between min-h-[92px] overflow-hidden ${
                      isPaid
                        ? 'border-[#7ec29a]/35 bg-[#151c16]/85 shadow-sm'
                        : statusInfo.status === 'overdue'
                        ? 'border-[#e07a68]/45 bg-[#221412]/90 shadow-sm'
                        : statusInfo.status === 'reminder_active'
                        ? 'border-[#d99b5a]/45 bg-[#1e1610]/90 shadow-sm'
                        : 'border-[#2f241c] hover:border-[#4a3729] bg-[#16110d]/95 shadow-sm'
                    }`}
                  >
                    {/* Cienki górny pasek statusu */}
                    <div
                      className="absolute top-0 left-0 right-0 h-[2px]"
                      style={{
                        backgroundColor: isPaid
                          ? '#7ec29a'
                          : statusInfo.status === 'overdue'
                          ? '#e07a68'
                          : statusInfo.status === 'reminder_active'
                          ? '#d99b5a'
                          : 'transparent',
                      }}
                    />

                    {/* Górny wiersz: Ikona + Nazwa + Status toggle (+ delete dla custom) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className="w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 [&>svg]:w-3.5 [&>svg]:h-3.5"
                          style={{
                            backgroundColor: accent.bg,
                            color: accent.color,
                            border: `1px solid ${accent.border}`,
                          }}
                        >
                          {iconElement}
                        </div>
                        <h3
                          className="text-sm font-medium text-[#e7dccf] truncate"
                          title={`${displayTitle} — ${bill.dueDayDescription}`}
                        >
                          {displayTitle}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {bill.id.startsWith('custom_') && (
                          <button
                            type="button"
                            onClick={() => onDeleteFixedBill(bill.id)}
                            className="w-6 h-6 rounded-lg flex items-center justify-center text-[#7a6b5e] hover:text-[#e07a68] hover:bg-[#2a1411] transition-colors"
                            title="Usuń tę opłatę"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleTogglePaid(bill.id)}
                          title={
                            isPaid
                              ? `Opłacone (${bill.dueDayDescription}) — kliknij, aby cofnąć`
                              : `${statusInfo.badgeText} — kliknij, aby oznaczyć jako opłacone`
                          }
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border transition-all active:scale-95 ${
                            isPaid
                              ? 'bg-[#7ec29a]/20 text-[#9ee2b9] border-[#7ec29a]/40 hover:bg-[#7ec29a]/30'
                              : statusInfo.status === 'overdue'
                              ? 'bg-[#e07a68]/15 text-[#f39585] border-[#e07a68]/40 hover:bg-[#7ec29a]/15 hover:text-[#7ec29a] hover:border-[#7ec29a]/40'
                              : statusInfo.status === 'reminder_active'
                              ? 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/40 hover:bg-[#7ec29a]/15 hover:text-[#7ec29a] hover:border-[#7ec29a]/40'
                              : 'bg-[#1c1510] text-[#8c7b6d] border-[#33271e] hover:text-[#7ec29a] hover:border-[#7ec29a]/40'
                          }`}
                        >
                          {isPaid ? (
                            <CheckCircle2 className="w-3 h-3 text-[#7ec29a]" />
                          ) : (
                            <Check className="w-3 h-3" />
                          )}
                          <span>{statusText}</span>
                        </button>
                      </div>
                    </div>

                    {/* Dolny wiersz: Duża kwota klikalna do edycji w miejscu */}
                    <div className="mt-2">
                      {isEditing ? (
                        <div className="relative flex items-center">
                          <input
                            type="text"
                            inputMode="decimal"
                            autoFocus
                            placeholder="0.00"
                            value={inputAmount}
                            onChange={(e) => handleAmountChange(bill.id, e.target.value)}
                            onBlur={() => {
                              handleAmountBlur(bill.id);
                              setEditingBillId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === 'Escape') {
                                handleAmountBlur(bill.id);
                                setEditingBillId(null);
                              }
                            }}
                            className="w-full bg-[#100c09] border border-[#d99b5a]/70 focus:border-[#d99b5a] rounded-xl px-2.5 py-1 text-lg font-mono font-semibold text-[#f5ede4] outline-none pr-8 privacy-mask"
                          />
                          <span className="absolute right-2.5 text-xs text-[#9e8f82] font-mono pointer-events-none">
                            zł
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setEditingBillId(bill.id)}
                          title="Kliknij, aby wpisać lub zmienić kwotę"
                          className="w-full flex items-baseline justify-between gap-2 text-left group/amt rounded-xl px-1 -mx-1 py-0.5 hover:bg-white/[0.04] transition-colors"
                        >
                          <div className="text-xl sm:text-2xl font-light font-mono tracking-tight privacy-mask whitespace-nowrap">
                            {effectiveAmount > 0 ? (
                              <>
                                <span className="text-[#f5ede4]">
                                  {effectiveAmount.toLocaleString('pl-PL', {
                                    minimumFractionDigits: effectiveAmount % 1 === 0 ? 0 : 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </span>{' '}
                                <span className="text-xs text-[#9e8f82] font-normal">zł</span>
                              </>
                            ) : (
                              <span className="text-base text-[#6d5e52] group-hover/amt:text-[#d99b5a] transition-colors">
                                wpisz kwotę
                              </span>
                            )}
                          </div>
                          <Pencil className="w-3 h-3 text-[#6d5e52] opacity-0 group-hover/amt:opacity-100 group-hover/amt:text-[#d99b5a] transition-all shrink-0" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* SECTION 2: COMPACT STRIP — SPRAWY BIEŻĄCE I NOTATKI */}
      <div className="glass-panel rounded-2xl border border-[#2e231c] p-3.5 sm:p-4 space-y-2.5 shadow-lg">
        {/* Compact Single-Row Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StickyIcon className="w-4 h-4 text-[#d99b5a] shrink-0" />
            <h2 className="text-sm font-medium text-[#f5ede4] tracking-tight">
              Sprawy bieżące i notatki
            </h2>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[#1e1712] text-[#9e8f82] border border-[#32261e]">
              {activePersonalTasks.length} akt.
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex items-center rounded-full border border-[#32261e] p-0.5 bg-[#120e0a] text-[11px]">
              <button
                onClick={() => setStickyFilter('all')}
                className={`px-2.5 py-0.5 rounded-full transition-all ${
                  stickyFilter === 'all'
                    ? 'bg-[#f5ede4] text-[#120e0a] font-medium'
                    : 'text-[#9e8f82] hover:text-[#f5ede4]'
                }`}
              >
                Wszystkie ({personalTasks.length})
              </button>
              <button
                onClick={() => setStickyFilter('todo')}
                className={`px-2.5 py-0.5 rounded-full transition-all ${
                  stickyFilter === 'todo'
                    ? 'bg-[#f5ede4] text-[#120e0a] font-medium'
                    : 'text-[#9e8f82] hover:text-[#f5ede4]'
                }`}
              >
                Do załatwienia ({activePersonalTasks.length})
              </button>
              <button
                onClick={() => setStickyFilter('done')}
                className={`px-2.5 py-0.5 rounded-full transition-all ${
                  stickyFilter === 'done'
                    ? 'bg-[#f5ede4] text-[#120e0a] font-medium'
                    : 'text-[#9e8f82] hover:text-[#f5ede4]'
                }`}
              >
                Załatwione ({donePersonalTasks.length})
              </button>
            </div>

            <button
              onClick={() => setIsAddingSticky((prev) => !prev)}
              className="flex items-center gap-1 px-3 py-1 rounded-full bg-[#d99b5a] hover:bg-[#e6a867] text-[#120e0a] text-[11px] font-semibold shadow-sm transition-all active:scale-95"
            >
              <Plus className="w-3 h-3 stroke-[2.5]" />
              <span>Nowa</span>
            </button>
          </div>
        </div>

        {/* INLINE NEW STICKY NOTE FORM (when open) */}
        {isAddingSticky && (
          <form
            onSubmit={handleCreateStickyNote}
            className="p-3.5 rounded-2xl border border-[#d99b5a]/45 bg-[#1a130e]/95 shadow-xl space-y-2.5 animate-in fade-in slide-in-from-top-1 duration-200"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#d99b5a]" />
                <h3 className="text-xs font-semibold text-[#f5ede4]">Nowa sprawa / notatka</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddingSticky(false)}
                className="text-[#9e8f82] hover:text-[#f5ede4]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <input
                type="text"
                required
                placeholder="np. Fryzjer - piątek o 15:30, Badania okresowe..."
                value={newStickyTitle}
                onChange={(e) => setNewStickyTitle(e.target.value)}
                className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs sm:text-sm text-[#f5ede4] placeholder-[#6b5b4f] outline-none"
                autoFocus
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#9e8f82] shrink-0" />
                  <input
                    type="date"
                    value={newStickyDate}
                    onChange={(e) => setNewStickyDate(e.target.value)}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs text-[#f5ede4] outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#9e8f82] shrink-0" />
                  <input
                    type="time"
                    value={newStickyTime}
                    onChange={(e) => setNewStickyTime(e.target.value)}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs text-[#f5ede4] outline-none"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Notatka / szczegóły (opcjonalnie)..."
                  value={newStickyNotes}
                  onChange={(e) => setNewStickyNotes(e.target.value)}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-2.5 py-1.5 text-xs text-[#f5ede4] placeholder-[#6b5b4f] outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#2e231c]">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { val: '', label: 'Raz' },
                        { val: 'daily', label: 'Dzień' },
                        { val: 'weekly', label: 'Tydz.' },
                        { val: 'monthly', label: 'Mies.' },
                      ] as { val: TaskRecurrence | ''; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.val || 'once'}
                        type="button"
                        onClick={() => setNewStickyRecurrence(opt.val)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-medium border transition-all ${
                          newStickyRecurrence === opt.val
                            ? 'bg-[#d99b5a]/20 border-[#d99b5a]/60 text-[#f1c38e]'
                            : 'bg-[#120e0a] border-[#382b20] text-[#9e8f82] hover:text-[#f5ede4]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    {(Object.keys(STICKY_COLOR_THEMES) as StickyNoteColor[]).map((col) => {
                      const theme = STICKY_COLOR_THEMES[col];
                      const isSelected = newStickyColor === col;
                      return (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setNewStickyColor(col)}
                          className={`w-4 h-4 rounded-full transition-transform ${
                            isSelected ? 'scale-125 ring-2 ring-white ring-offset-1 ring-offset-[#1a130e]' : 'hover:scale-110'
                          }`}
                          style={{ backgroundColor: theme.dotBg }}
                          title={theme.name}
                        />
                      );
                    })}
                  </div>

                  <label className="flex items-center gap-1.5 text-[11px] text-[#9e8f82] cursor-pointer hover:text-[#f5ede4]">
                    <input
                      type="checkbox"
                      checked={newStickyEmailReminder}
                      onChange={(e) => setNewStickyEmailReminder(e.target.checked)}
                      className="rounded border-[#382b20] bg-[#120e0a] text-[#d99b5a] focus:ring-0"
                    />
                    <span>E-mail</span>
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsAddingSticky(false)}
                    className="px-3 py-1 rounded-lg text-[11px] text-[#9e8f82] hover:text-[#f5ede4]"
                  >
                    Anuluj
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 py-1 rounded-lg bg-[#d99b5a] hover:bg-[#e6a867] text-[#120e0a] text-[11px] font-semibold active:scale-95 transition-all"
                  >
                    Dodaj
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}

        {/* COMPACT NOTES LIST STRIP (zero empty vertical bloat even with 0 or 1 note) */}
        {filteredStickyNotes.length === 0 ? (
          <div className="py-2 px-3 rounded-xl border border-dashed border-[#2b211a] bg-[#110d0a]/60 flex items-center justify-between gap-2 text-xs text-[#8a7c70]">
            <span>
              {stickyFilter === 'done'
                ? 'Brak załatwionych spraw.'
                : stickyFilter === 'todo'
                ? 'Wszystkie sprawy załatwione!'
                : 'Brak spraw bieżących i notatek.'}
            </span>
            <button
              type="button"
              onClick={() => setIsAddingSticky(true)}
              className="text-[11px] text-[#d99b5a] hover:underline font-medium shrink-0"
            >
              + Dodaj sprawę
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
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
              const noteText = task.notes || task.description;

              return (
                <div
                  key={task.id}
                  style={{
                    borderColor: theme.border,
                    background: theme.bg,
                  }}
                  className={`group rounded-xl border px-3 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 transition-all ${
                    isDone ? 'opacity-65 hover:opacity-100' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onToggleStatus(task.id)}
                      className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 transition-all active:scale-90 ${
                        isDone
                          ? 'bg-[#7ec29a] border-[#7ec29a] text-[#120e0a]'
                          : 'border-[#7a6b5e] hover:border-white text-transparent hover:text-[#7a6b5e]'
                      }`}
                      title={isDone ? 'Oznacz jako do zrobienia' : 'Oznacz jako załatwione'}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </button>

                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: theme.dotBg }}
                    />

                    <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span
                        className={`text-xs sm:text-sm font-medium truncate ${
                          isDone ? 'line-through text-[#9e8f82]' : 'text-[#f5ede4]'
                        }`}
                      >
                        {task.title}
                      </span>
                      {noteText && (
                        <span className="text-[11px] text-[#b8a89a] truncate max-w-md" title={noteText}>
                          — {noteText}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-[11px]">
                    {task.dueDate && (
                      <span className="flex items-center gap-1 font-mono text-[#d5c6b8]">
                        <Calendar className="w-3 h-3 text-[#d99b5a]" />
                        {new Date(task.dueDate).toLocaleDateString('pl-PL', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    )}

                    {task.dueTime && (
                      <span className="flex items-center gap-1 font-mono text-[#d5c6b8]">
                        <Clock className="w-3 h-3 text-[#7ec29a]" />
                        {task.dueTime}
                      </span>
                    )}

                    {task.recurrence && (
                      <span
                        className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] bg-[#b49be2]/20 text-[#d4bcf6] border border-[#b49be2]/30"
                        title="Cykliczna"
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        <span>
                          {task.recurrence === 'daily'
                            ? 'Co dzień'
                            : task.recurrence === 'weekly'
                            ? 'Co tydz.'
                            : 'Co mies.'}
                        </span>
                      </span>
                    )}

                    {task.remindByEmail && (
                      <span
                        className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px]"
                        style={{ backgroundColor: theme.badgeBg, color: theme.accent }}
                        title="Powiadomienie e-mail aktywne"
                      >
                        <Mail className="w-2.5 h-2.5" />
                      </span>
                    )}

                    <div className="hidden sm:flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {(Object.keys(STICKY_COLOR_THEMES) as StickyNoteColor[]).slice(0, 4).map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => handleChangeStickyColor(task, col)}
                          className="w-2.5 h-2.5 rounded-full hover:scale-125 transition-transform"
                          style={{ backgroundColor: STICKY_COLOR_THEMES[col].dotBg }}
                          title={STICKY_COLOR_THEMES[col].name}
                        />
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteTask(task.id)}
                      className="p-1 rounded-lg text-[#9e8f82] hover:text-[#e07a68] hover:bg-black/20 transition-colors"
                      title="Usuń sprawę"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION 3: COMPACT CELE NA 2027 (jeden rząd pasków postępu + rozwijane szczegóły po kliknięciu) */}
      <div className="glass-panel rounded-2xl border border-[#2e231c] p-3.5 sm:p-4 space-y-3 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-[#d99b5a] shrink-0" />
            <h2 className="text-sm font-medium text-[#f5ede4]">Cele na 2027</h2>
            <span className="text-[11px] text-[#7a6b5e] hidden sm:inline">
              • kliknij cel, aby rozwinąć szczegóły
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsAddingGoal((prev) => !prev)}
            className="flex items-center gap-1 px-3 py-1 rounded-full bg-[#d99b5a] hover:bg-[#e6a867] text-[#120e0a] text-[11px] font-semibold shadow-sm transition-all active:scale-95 whitespace-nowrap"
          >
            <Plus className="w-3 h-3 stroke-[2.5]" />
            <span>Nowy cel</span>
          </button>
        </div>

        {/* JEDEN RZĄD 4 KOMPAKTOWYCH PASKÓW POSTĘPU */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          {/* 1. Roczny przychód 2027 */}
          <button
            type="button"
            onClick={() => setExpandedGoal2027((prev) => (prev === 'revenue' ? null : 'revenue'))}
            className={`text-left rounded-xl border p-3 transition-all space-y-2 ${
              expandedGoal2027 === 'revenue'
                ? 'bg-[#211811] border-[#d99b5a]/60 ring-1 ring-[#d99b5a]/25'
                : 'bg-[#140f0c]/90 border-[#2e231c] hover:border-[#d99b5a]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#f5ede4] truncate">
                <TrendingUp className="w-3.5 h-3.5 text-[#d99b5a] shrink-0" />
                <span className="truncate">Przychód 2027</span>
              </span>
              <span className="flex items-center gap-1 text-[11px] font-mono font-semibold text-[#f1c38e] shrink-0 privacy-mask">
                {revenue2027Percent.toFixed(0)}%
                <ChevronDown
                  className={`w-3 h-3 text-[#8a7c70] transition-transform ${
                    expandedGoal2027 === 'revenue' ? 'rotate-180 text-[#d99b5a]' : ''
                  }`}
                />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-1 font-mono text-xs privacy-mask">
              <span className="font-semibold text-[#f5ede4] whitespace-nowrap">
                {revenue2027.toLocaleString('pl-PL')} zł
              </span>
              <span className="text-[10px] text-[#8a7c70] whitespace-nowrap">/ 300 000 zł</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#1e1611] overflow-hidden privacy-mask">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  revenue2027 >= REVENUE_2027_TARGET
                    ? 'bg-[#7ec29a]'
                    : 'bg-gradient-to-r from-[#d99b5a] to-[#f1c38e]'
                }`}
                style={{ width: `${Math.min(100, revenue2027Percent)}%` }}
              />
            </div>
          </button>

          {/* 2. Średnia nadpłat kredytu */}
          <button
            type="button"
            onClick={() => setExpandedGoal2027((prev) => (prev === 'mortgage' ? null : 'mortgage'))}
            className={`text-left rounded-xl border p-3 transition-all space-y-2 ${
              expandedGoal2027 === 'mortgage'
                ? 'bg-[#1c1622] border-[#b49be2]/60 ring-1 ring-[#b49be2]/25'
                : 'bg-[#140f0c]/90 border-[#2e231c] hover:border-[#b49be2]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#f5ede4] truncate">
                <Landmark className="w-3.5 h-3.5 text-[#d4bcf6] shrink-0" />
                <span className="truncate">Nadpłaty (5k/mc)</span>
              </span>
              <span className="flex items-center gap-1 text-[11px] font-mono font-semibold text-[#d4bcf6] shrink-0 privacy-mask">
                {mortgage2027Pacing.progressPercent}%
                <ChevronDown
                  className={`w-3 h-3 text-[#8a7c70] transition-transform ${
                    expandedGoal2027 === 'mortgage' ? 'rotate-180 text-[#d4bcf6]' : ''
                  }`}
                />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-1 font-mono text-xs privacy-mask">
              <span className="font-semibold text-[#f5ede4] whitespace-nowrap">
                {Math.round(mortgage2027Pacing.averageOverpayment).toLocaleString('pl-PL')} zł
              </span>
              <span className="text-[10px] text-[#8a7c70] whitespace-nowrap">/ 5 000 zł/mc</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#1e1611] overflow-hidden privacy-mask">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  !mortgage2027Pacing.isBelowBase
                    ? 'bg-[#7ec29a]'
                    : 'bg-gradient-to-r from-[#9b7fd1] to-[#d4bcf6]'
                }`}
                style={{ width: `${mortgage2027Pacing.progressPercent}%` }}
              />
            </div>
          </button>

          {/* 3. IKE (S&P 500) */}
          <div
            onClick={() => setExpandedGoal2027((prev) => (prev === 'ike' ? null : 'ike'))}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpandedGoal2027((prev) => (prev === 'ike' ? null : 'ike'));
              }
            }}
            className={`cursor-pointer rounded-xl border p-3 transition-all space-y-2 ${
              expandedGoal2027 === 'ike'
                ? 'bg-[#141f17] border-[#7ec29a]/60 ring-1 ring-[#7ec29a]/25'
                : isIkeCurrentMonthChecked
                ? 'bg-[#141c16]/90 border-[#7ec29a]/35 hover:border-[#7ec29a]/55'
                : 'bg-[#140f0c]/90 border-[#2e231c] hover:border-[#7ec29a]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#f5ede4] truncate">
                <PiggyBank className="w-3.5 h-3.5 text-[#7ec29a] shrink-0" />
                <span className="truncate">IKE (S&amp;P 500)</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleMonthlyGoalMonth('ike', activeCheckMonthKey);
                  }}
                  title={
                    isIkeCurrentMonthChecked
                      ? `Kupiono 1 szt. za ${activeCheckMonthLabel} — kliknij, aby cofnąć`
                      : `Odhacz 1 szt. za ${activeCheckMonthLabel}`
                  }
                  className={`w-5 h-5 rounded-md flex items-center justify-center border transition-all active:scale-90 ${
                    isIkeCurrentMonthChecked
                      ? 'bg-[#7ec29a] text-[#120e0a] border-[#7ec29a]'
                      : 'bg-[#1a1410] text-[#8a7c70] border-[#382b20] hover:border-[#7ec29a]/50 hover:text-[#7ec29a]'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </button>
                <span className="flex items-center gap-0.5 text-[11px] font-mono font-semibold text-[#9ee2b9]">
                  {ikeProgressPercent}%
                  <ChevronDown
                    className={`w-3 h-3 text-[#8a7c70] transition-transform ${
                      expandedGoal2027 === 'ike' ? 'rotate-180 text-[#7ec29a]' : ''
                    }`}
                  />
                </span>
              </div>
            </div>
            <div className="flex items-baseline justify-between gap-1 font-mono text-xs privacy-mask">
              <span className="font-semibold text-[#f5ede4] whitespace-nowrap">
                {ikeCurrentValue.toLocaleString('pl-PL', { maximumFractionDigits: 0 })} zł
              </span>
              <span className="text-[10px] text-[#8a7c70] whitespace-nowrap">
                {ikeChecked.length}/{IKE_YEARLY_UNITS_TARGET} szt.
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#1e1611] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#5ea378] to-[#7ec29a] transition-all duration-500"
                style={{ width: `${ikeProgressPercent}%` }}
              />
            </div>
          </div>

          {/* 4. Poduszka finansowa */}
          <div
            onClick={() => setExpandedGoal2027((prev) => (prev === 'cushion' ? null : 'cushion'))}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpandedGoal2027((prev) => (prev === 'cushion' ? null : 'cushion'));
              }
            }}
            className={`cursor-pointer rounded-xl border p-3 transition-all space-y-2 ${
              expandedGoal2027 === 'cushion'
                ? 'bg-[#131d24] border-[#6ba4cd]/60 ring-1 ring-[#6ba4cd]/25'
                : isCushionCurrentMonthChecked
                ? 'bg-[#141c16]/90 border-[#7ec29a]/35 hover:border-[#6ba4cd]/55'
                : 'bg-[#140f0c]/90 border-[#2e231c] hover:border-[#6ba4cd]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#f5ede4] truncate">
                <Shield className="w-3.5 h-3.5 text-[#a9d0ed] shrink-0" />
                <span className="truncate">Poduszka</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleMonthlyGoalMonth('cushion', activeCheckMonthKey);
                  }}
                  title={
                    isCushionCurrentMonthChecked
                      ? `Wpłacone za ${activeCheckMonthLabel} — kliknij, aby cofnąć`
                      : `Odhacz wpłatę 150 zł za ${activeCheckMonthLabel}`
                  }
                  className={`w-5 h-5 rounded-md flex items-center justify-center border transition-all active:scale-90 ${
                    isCushionCurrentMonthChecked
                      ? 'bg-[#7ec29a] text-[#120e0a] border-[#7ec29a]'
                      : 'bg-[#1a1410] text-[#8a7c70] border-[#382b20] hover:border-[#6ba4cd]/50 hover:text-[#a9d0ed]'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </button>
                <span className="flex items-center gap-0.5 text-[11px] font-mono font-semibold text-[#a9d0ed]">
                  {cushionProgressPercent}%
                  <ChevronDown
                    className={`w-3 h-3 text-[#8a7c70] transition-transform ${
                      expandedGoal2027 === 'cushion' ? 'rotate-180 text-[#a9d0ed]' : ''
                    }`}
                  />
                </span>
              </div>
            </div>
            <div className="flex items-baseline justify-between gap-1 font-mono text-xs privacy-mask">
              <span className="font-semibold text-[#f5ede4] whitespace-nowrap">
                {cushionTotalSaved.toLocaleString('pl-PL')} zł
              </span>
              <span className="text-[10px] text-[#8a7c70] whitespace-nowrap">
                / {cushionYearlyTarget.toLocaleString('pl-PL')} zł
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#1e1611] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#5689b0] to-[#a9d0ed] transition-all duration-500"
                style={{ width: `${cushionProgressPercent}%` }}
              />
            </div>
          </div>
        </div>

        {/* ROZWIJANE SZCZEGÓŁY WYBRANEGO CELU 2027 */}
        {expandedGoal2027 === 'revenue' && (
          <div className="p-3.5 rounded-xl bg-[#140e0a] border border-[#d99b5a]/35 flex flex-wrap items-center justify-between gap-3 text-xs animate-in fade-in duration-150">
            <div className="space-y-0.5">
              <div className="text-[#f5ede4] font-medium">Roczny przychód 2027 — szczegóły</div>
              <div className="font-mono text-[#9e8f82] privacy-mask">
                Zrealizowano <strong className="text-[#f5ede4]">{revenue2027.toLocaleString('pl-PL')} zł</strong> z 300 000 zł ({revenue2027Percent.toFixed(1)}%)
              </div>
            </div>
            <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-[#d99b5a]/15 text-[#f1c38e] border border-[#d99b5a]/30 privacy-mask">
              {revenue2027Remaining > 0
                ? `Pozostało: ${revenue2027Remaining.toLocaleString('pl-PL')} zł`
                : 'Cel osiągnięty! 🎉'}
            </span>
          </div>
        )}

        {expandedGoal2027 === 'mortgage' && (
          <div className="p-3.5 rounded-xl bg-[#140e0a] border border-[#b49be2]/35 space-y-2.5 text-xs animate-in fade-in duration-150">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#f5ede4] font-medium">Średnia nadpłat kredytu (cel 5 000 zł/mc)</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold border privacy-mask ${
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
              <div className="p-2 rounded-xl bg-[#1a130e] border border-[#2e231c]">
                <div className="text-[10px] font-mono uppercase text-[#9e8f82]">Średnia</div>
                <div className="mt-0.5 text-sm font-semibold font-mono text-[#f5ede4] privacy-mask">
                  {Math.round(mortgage2027Pacing.averageOverpayment).toLocaleString('pl-PL')} zł
                </div>
              </div>
              <div className="p-2 rounded-xl bg-[#1a130e] border border-[#2e231c]">
                <div className="text-[10px] font-mono uppercase text-[#9e8f82]">Dopłata do 5k</div>
                <div
                  className={`mt-0.5 text-sm font-semibold font-mono privacy-mask ${
                    mortgage2027Pacing.cumulativeShortfall > 0 ? 'text-[#f19b8c]' : 'text-[#7ec29a]'
                  }`}
                >
                  {mortgage2027Pacing.cumulativeShortfall > 0
                    ? `+${Math.round(mortgage2027Pacing.cumulativeShortfall).toLocaleString('pl-PL')} zł`
                    : '0 zł ✓'}
                </div>
              </div>
              <div className="p-2 rounded-xl bg-[#1a130e] border border-[#2e231c]">
                <div className="text-[10px] font-mono uppercase text-[#9e8f82]">Tempo 2027</div>
                <div className="mt-0.5 text-sm font-semibold font-mono text-[#d4bcf6] privacy-mask">
                  {mortgage2027Pacing.neededPerRemainingMonth.toLocaleString('pl-PL')} zł
                </div>
              </div>
            </div>
          </div>
        )}

        {expandedGoal2027 === 'ike' && (
          <div className="p-3.5 rounded-xl bg-[#140e0a] border border-[#7ec29a]/35 space-y-3 text-xs animate-in fade-in duration-150">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-[11px] text-[#9e8f82]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#7ec29a] animate-pulse" />
                <span>ETFSP500 (GPW) • {ikeUnits} szt.</span>
                <span>•</span>
                <span>
                  Kurs:{' '}
                  <strong className="text-[#f5ede4]">
                    {etfLivePrice.toLocaleString('pl-PL', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    zł
                  </strong>
                  {etfChangePercent !== null && (
                    <span className={`ml-1 ${etfChangePercent >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'}`}>
                      ({etfChangePercent >= 0 ? '+' : ''}
                      {etfChangePercent.toFixed(2)}%)
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={fetchEtfQuote}
                  disabled={isLoadingEtf}
                  title={
                    etfLastFetched
                      ? `Odśwież kurs (ostatnio: ${new Date(etfLastFetched).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })})`
                      : 'Odśwież kurs GPW'
                  }
                  className="p-1.5 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEtf ? 'animate-spin text-[#d99b5a]' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={handleOpenIkePortfolioEditor}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-mono bg-[#241b14] hover:bg-[#32241a] text-[#f1c38e] border border-[#d99b5a]/30 transition-colors"
                >
                  + Dokup / Edytuj
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono privacy-mask">
              <div className="flex items-baseline gap-2">
                <span className="text-lg font-semibold text-[#f5ede4]">
                  {ikeCurrentValue.toLocaleString('pl-PL', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  zł
                </span>
                <span className={`text-xs font-semibold ${ikeProfitPln >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'}`}>
                  {ikeProfitPln >= 0 ? '+' : ''}
                  {ikeProfitPln.toLocaleString('pl-PL', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  zł ({ikeProfitPercent >= 0 ? '+' : ''}
                  {ikeProfitPercent.toFixed(1)}%)
                </span>
              </div>
              <div className="text-[11px] text-[#9e8f82]">
                Wkład: {ikeInvestedCost.toLocaleString('pl-PL', { maximumFractionDigits: 2 })} zł • Cel 2027: ~
                {ikeCheckedApproxPln.toLocaleString('pl-PL')} / {ikeYearlyApproxPln.toLocaleString('pl-PL')} zł
              </div>
            </div>

            {isEditingIkePortfolio && (
              <form
                onSubmit={handleSaveIkePortfolio}
                className="pt-2.5 border-t border-[#2e231c] space-y-2.5 animate-in fade-in duration-150"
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
                      <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">Ile szt. dokupiono</label>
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
                      <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">Cena za 1 szt. (zł)</label>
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
                      <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">Łącznie szt. ETF</label>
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
                      <label className="text-[10px] text-[#9e8f82] font-mono block mb-0.5">Łączny wkład (zł)</label>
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

            <div className="grid grid-cols-6 sm:grid-cols-12 gap-1">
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
                        : 'bg-[#1a130e] text-[#7a6b5e] border-[#261d17] hover:text-[#c4b5a5]'
                    }`}
                  >
                    {mLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {expandedGoal2027 === 'cushion' && (
          <div className="p-3.5 rounded-xl bg-[#140e0a] border border-[#6ba4cd]/35 space-y-2.5 text-xs animate-in fade-in duration-150">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#f5ede4] font-medium">
                Poduszka finansowa — 150 zł / mies. ({cushionChecked.length}/12 mies.)
              </span>
              <span className="font-mono text-[#a9d0ed] privacy-mask">
                {cushionTotalSaved.toLocaleString('pl-PL')} / {cushionYearlyTarget.toLocaleString('pl-PL')} zł
              </span>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-12 gap-1">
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
                        : 'bg-[#1a130e] text-[#7a6b5e] border-[#261d17] hover:text-[#c4b5a5]'
                    }`}
                  >
                    {mLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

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
