import React, { useState, useEffect } from 'react';
import type { Task, MonthlyCosts, MonthlyReport, MonthlyBillsData, FixedBillItem, SalesInvoice } from '../types';
import { DEFAULT_FIXED_BILLS, calculateMonthlyBillsSummary, getEffectiveBillAmount } from '../data/fixedBills';
import { useAnimatedCounter } from '../hooks/useAnimatedCounter';
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  ChevronDown,
  FileText,
  Sparkles,
  FileCheck2,
  Trash2,
  Eye,
  RotateCcw,
  Flag,
  Landmark,
  Mail,
  Copy,
  Check,
  AlertCircle,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import {
  generateMonthlyReport,
  getStoredMonthlyReports,
  saveMonthlyReport,
  deleteMonthlyReport,
  POLISH_MONTH_NAMES
} from '../lib/monthlyReport';
import {
  buildPaymentReminderEmail,
  getPaymentOverdueThreshold,
  getUnpaidCompletedOrders,
  setPaymentOverdueThreshold,
  type PaymentReminderTone,
} from '../lib/paymentReminders';
import { getTaskRolloverInfo } from '../utils/taskRollover';
import { MonthlyReportModal } from './MonthlyReportModal';
import { CloseMonthModal } from './CloseMonthModal';

interface OverpaymentPlannerConfig {
  taxRatePercent: number;
  estimatedMonthlyZus: number;
  safetyBuffer: number;
  includePendingPayments: boolean;
  reserveGoals: boolean;
}

const PLANNER_STORAGE_KEY = 'taskhub_overpayment_planner_v1';

function loadOverpaymentPlannerConfig(): OverpaymentPlannerConfig {
  try {
    const raw = localStorage.getItem(PLANNER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        taxRatePercent: typeof parsed.taxRatePercent === 'number' ? parsed.taxRatePercent : 12,
        estimatedMonthlyZus: typeof parsed.estimatedMonthlyZus === 'number' ? parsed.estimatedMonthlyZus : 1600,
        safetyBuffer: typeof parsed.safetyBuffer === 'number' ? parsed.safetyBuffer : 0,
        includePendingPayments: Boolean(parsed.includePendingPayments),
        reserveGoals: parsed.reserveGoals !== undefined ? Boolean(parsed.reserveGoals) : true,
      };
    }
  } catch {}
  return {
    taxRatePercent: 12,
    estimatedMonthlyZus: 1600,
    safetyBuffer: 0,
    includePendingPayments: false,
    reserveGoals: true,
  };
}

interface FinancesViewProps {
  tasks: Task[];
  costs: MonthlyCosts;
  fixedBills?: FixedBillItem[];
  monthlyBills?: MonthlyBillsData;
  invoices?: SalesInvoice[];
  onToggleInvoicePaid?: (invoiceId: string) => void;
  onSaveCosts?: (costs: MonthlyCosts) => void;
  onCloseMonth?: (year: number, month: number) => Promise<MonthlyReport | null> | MonthlyReport | null;
  onTogglePaid?: (taskId: string) => void;
  onBookMortgageOverpayment?: (amount: number, note?: string) => void;
  ikeUnitPrice?: number;
  ikeCheckedMonths?: string[];
  cushionCheckedMonths?: string[];
}

export const FinancesView: React.FC<FinancesViewProps> = ({
  tasks,
  costs,
  fixedBills = DEFAULT_FIXED_BILLS,
  monthlyBills,
  invoices = [],
  onToggleInvoicePaid,
  onSaveCosts: _onSaveCosts,
  onCloseMonth,
  onTogglePaid,
  onBookMortgageOverpayment,
  ikeUnitPrice = 311.6,
  ikeCheckedMonths = [],
  cushionCheckedMonths = [],
}) => {
  const now = new Date();
  const [currentYear, setCurrentYear] = useState(now.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(now.getMonth()); // 0-indexed

  // Monthly Reports Archive State
  const [reports, setReports] = useState<MonthlyReport[]>(() => getStoredMonthlyReports());
  const [activeReport, setActiveReport] = useState<MonthlyReport | null>(null);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isCloseMonthModalOpen, setIsCloseMonthModalOpen] = useState(false);

  // Payment Reminder Watcher state
  const [overdueThreshold, setOverdueThreshold] = useState<number>(() => getPaymentOverdueThreshold());
  const [reminderTaskId, setReminderTaskId] = useState<string | null>(null);
  const [reminderTone, setReminderTone] = useState<PaymentReminderTone>('polite');
  const [copiedReminderId, setCopiedReminderId] = useState<string | null>(null);

  // Safe Mortgage Overpayment Calculator state
  const [plannerCfg, setPlannerCfg] = useState<OverpaymentPlannerConfig>(() => loadOverpaymentPlannerConfig());
  const [bookedOverpaymentNotice, setBookedOverpaymentNotice] = useState<string | null>(null);

  const updatePlannerCfg = (patch: Partial<OverpaymentPlannerConfig>) => {
    setPlannerCfg((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PLANNER_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    setReports(getStoredMonthlyReports());
  }, []);

  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const nextScheduledDateStr = `${daysInMonth}.${String(currentMonth + 1).padStart(2, '0')}.${currentYear} o 23:50`;

  // Month selector options (dropdown directly on month pill — no left/right arrows)
  const minYear = Math.min(2025, now.getFullYear() - 1, ...reports.map((r) => r.year));
  const maxYear = Math.max(now.getFullYear() + 1, ...reports.map((r) => r.year));
  const monthOptions: { value: string; label: string }[] = [];
  for (let y = maxYear; y >= minYear; y--) {
    for (let m = 11; m >= 0; m--) {
      monthOptions.push({
        value: `${y}-${m}`,
        label: `${POLISH_MONTH_NAMES[m]} ${y}`,
      });
    }
  }

  const handleSelectMonthValue = (val: string) => {
    const [yStr, mStr] = val.split('-');
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    if (!isNaN(y) && !isNaN(m)) {
      setCurrentYear(y);
      setCurrentMonth(m);
    }
  };

  const isCurrentMonth = currentYear === now.getFullYear() && currentMonth === now.getMonth();

  // Sprawdź czy wybrany miesiąc ma zapisany zarchiwizowany raport (np. po kliknięciu "Zakończ miesiąc")
  const archivedReport = reports.find(
    (r) => r.year === currentYear && r.month === currentMonth + 1
  );

  // Filter tasks belonging to selected month (from 1st to last day, excluding personal errands) with uncompleted task rollover
  const ym = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
  const liveMonthTasks = tasks.filter((t) => {
    if (t.category === 'personal') return false;
    const createdYm = t.createdAt ? t.createdAt.slice(0, 7) : '';
    const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
    const startYm = t.startDate ? t.startDate.slice(0, 7) : '';
    const compYm = t.completedAt ? t.completedAt.slice(0, 7) : '';
    if (createdYm === ym || dueYm === ym || startYm === ym || compYm === ym) return true;

    // Automatyczny rollover: nieskończone lub skończone ale nieopłacone zlecenia z ubiegłych miesięcy przechodzą na kolejny miesiąc
    const isUnfinishedOrUnpaid = t.status !== 'done' || !t.isPaid;
    const originYm = dueYm || createdYm || startYm;
    if (isUnfinishedOrUnpaid && originYm && originYm < ym) return true;

    return false;
  });

  // Dla zamkniętych / zarchiwizowanych miesięcy połącz aktywne zlecenia ze zleceniami z raportu miesięcznego
  const isArchivedMonthView = Boolean(
    archivedReport &&
      (archivedReport.orders.length > 0 || archivedReport.financials.paidRevenue > 0) &&
      (!isCurrentMonth || liveMonthTasks.length === 0)
  );

  const liveTaskIds = new Set(liveMonthTasks.map((t) => t.id));
  const archivedOnlyTasks: Task[] = isArchivedMonthView && archivedReport
    ? archivedReport.orders
        .filter((o) => !liveTaskIds.has(o.id))
        .map((o) => ({
          id: o.id,
          title: o.title,
          price: o.price,
          status: o.status,
          isPaid: o.isPaid !== undefined ? o.isPaid : o.status === 'paid',
          category: o.category,
          priority: 'medium',
          dueDate: o.dueDate,
          completedAt: o.completedAt,
          subtasks: [],
          createdAt: o.completedAt || o.dueDate || `${ym}-01`,
        }))
    : [];

  const monthTasks = [...liveMonthTasks, ...archivedOnlyTasks];

  // Calculate carried over tasks from prior months
  const carriedOverTasks = monthTasks.filter((t) => {
    const createdYm = t.createdAt ? t.createdAt.slice(0, 7) : '';
    const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
    const startYm = t.startDate ? t.startDate.slice(0, 7) : '';
    const originYm = dueYm || createdYm || startYm;
    return t.status !== 'done' && originYm && originYm < ym;
  });
  const carriedOverValue = carriedOverTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);

  // Calculate earnings (uwzględniając zarchiwizowany raport dla zamkniętych miesięcy)
  const paidTasks = monthTasks.filter((t) => t.isPaid || t.status === 'paid');
  const liveEarnings = paidTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const earnings =
    isArchivedMonthView && archivedReport
      ? Math.max(liveEarnings, archivedReport.financials.paidRevenue || 0)
      : liveEarnings;

  // Total potential value (all orders with price)
  const liveTotalValue = monthTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const totalValue =
    isArchivedMonthView && archivedReport
      ? Math.max(liveTotalValue, archivedReport.financials.totalValue || 0)
      : liveTotalValue;

  // Oczekujące płatności: WYŁĄCZNIE zlecenia oznaczone jako zrobione (done), ale jeszcze nieopłacone
  const doneUnpaidTasks = monthTasks.filter((t) => t.status === 'done' && !t.isPaid);
  const pendingValue = doneUnpaidTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);

  // Obliczenie wszystkich kosztów z sekcji Moje Sprawy (ZUS, podatek, prąd, czynsz, księgowość itd.)
  const currentMonthBillsMap = monthlyBills?.[ym] || {};
  const { total: monthlyBillsTotal } = calculateMonthlyBillsSummary(
    fixedBills,
    currentMonthBillsMap
  );

  const fallbackCosts = (costs.zus || 0) + (costs.tax || 0);
  const archivedCosts = archivedReport?.financials.totalCosts || 0;
  const totalCosts =
    monthlyBillsTotal > 0
      ? monthlyBillsTotal
      : isArchivedMonthView && archivedCosts > 0
      ? archivedCosts
      : fallbackCosts;
  const netProfit = Math.round((earnings - totalCosts) * 100) / 100;

  // --- Pilnowacz Płatności (wszystkie zrobione, nieopłacone zlecenia) ---
  const unpaidCompletedList = getUnpaidCompletedOrders(tasks, overdueThreshold);
  const overdueUnpaidCount = unpaidCompletedList.filter((u) => u.isOverdue).length;

  // --- Auto-kalkulator bezpiecznej nadpłaty kredytu Pekao ---
  const plannerRevenueBase = plannerCfg.includePendingPayments ? earnings + pendingValue : earnings;
  const alreadyEnteredOverpayment = getEffectiveBillAmount(
    fixedBills.find((b) => b.id === 'mortgage_overpayment') || {
      id: 'mortgage_overpayment',
      title: 'Dyspozycja',
      dueDayDescription: '',
      reminderDayDescription: '',
      dueDay: -1,
      reminderDay: -1,
      category: 'finance',
      iconName: 'TrendingDown',
    },
    currentMonthBillsMap['mortgage_overpayment']
  );

  // Stałe opłaty + rata Pekao (wszystko poza nadpłatą i podatkiem/ZUS, bez podwójnego liczenia)
  const fixedBillsExclTaxAndOverpayment = fixedBills
    .filter((b) => b.id !== 'mortgage_overpayment' && b.id !== 'taxes_zus')
    .reduce((sum, bill) => sum + getEffectiveBillAmount(bill, currentMonthBillsMap[bill.id]), 0);

  const enteredTaxesZusBill = currentMonthBillsMap['taxes_zus']?.amount || 0;
  const estimatedTaxPart = Math.round((plannerRevenueBase * (plannerCfg.taxRatePercent / 100)) * 100) / 100;
  const effectiveTaxesZus =
    enteredTaxesZusBill > 0
      ? enteredTaxesZusBill
      : Math.round((estimatedTaxPart + Math.max(0, plannerCfg.estimatedMonthlyZus)) * 100) / 100;
  const isUsingEnteredTaxesZus = enteredTaxesZusBill > 0;

  const ikeReserve = plannerCfg.reserveGoals && !ikeCheckedMonths.includes(ym) ? Math.round(ikeUnitPrice) : 0;
  const cushionReserve = plannerCfg.reserveGoals && !cushionCheckedMonths.includes(ym) ? 150 : 0;
  const goalsReserveTotal = ikeReserve + cushionReserve;

  const safeOverpaymentAmount = Math.max(
    0,
    Math.floor(
      (plannerRevenueBase -
        fixedBillsExclTaxAndOverpayment -
        effectiveTaxesZus -
        goalsReserveTotal -
        Math.max(0, plannerCfg.safetyBuffer) -
        alreadyEnteredOverpayment) /
        50
    ) * 50
  );

  const animSafeOverpayment = useAnimatedCounter(safeOverpaymentAmount, 800);

  // Animated counters for KPI boxes
  const animTotalValue = useAnimatedCounter(totalValue, 1000);
  const animEarnings = useAnimatedCounter(earnings, 1000);
  const animPendingValue = useAnimatedCounter(pendingValue, 1000);
  const animTotalCosts = useAnimatedCounter(totalCosts, 1000);
  const animNetProfit = useAnimatedCounter(netProfit, 1000);

  // Generate / Preview report for selected month (nie nadpisuj zamkniętego raportu zerami!)
  const handleGeneratePreviewReport = () => {
    if (isArchivedMonthView && archivedReport && liveMonthTasks.length === 0) {
      setActiveReport(archivedReport);
      setIsReportModalOpen(true);
      return;
    }
    const report = generateMonthlyReport(
      currentYear,
      currentMonth + 1,
      monthTasks,
      { zus: totalCosts, tax: 0 },
      false
    );
    const updated = saveMonthlyReport(report);
    setReports(updated);
    setActiveReport(report);
    setIsReportModalOpen(true);
  };

  const handleOpenReport = (rep: MonthlyReport) => {
    setActiveReport(rep);
    setIsReportModalOpen(true);
  };

  const handleConfirmCloseMonth = async (y: number, m: number) => {
    if (onCloseMonth) {
      const rep = await onCloseMonth(y, m);
      if (rep) {
        setReports(getStoredMonthlyReports());
        setActiveReport(rep);
        setIsReportModalOpen(true);
      }
      return rep;
    }
    return null;
  };

  const handleDeleteReport = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Czy na pewno chcesz usunąć ten zarchiwizowany raport?')) {
      const updated = deleteMonthlyReport(id);
      setReports(updated);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Hero Header: Łączna kwota wszystkich zleceń + Month Navigator */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 glass-panel p-5 sm:p-6 rounded-3xl border border-[#2b211a] shadow-2xl overflow-hidden">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#d99b5a] flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5 text-[#d99b5a] shrink-0" />
              Łączna wartość wszystkich zleceń (1 – {daysInMonth} {POLISH_MONTH_NAMES[currentMonth].slice(0, 3)})
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-3 flex-wrap">
            <div className="text-3xl sm:text-5xl font-light text-[#f5ede4] font-mono tracking-tight privacy-mask whitespace-nowrap">
              {animTotalValue.toLocaleString('pl-PL')} <span className="text-xl sm:text-2xl text-[#9e8f82]">zł</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-[#1a1410] text-[#9e8f82] border border-[#2e231c] whitespace-nowrap">
              {monthTasks.length} {monthTasks.length === 1 ? 'zlecenie' : monthTasks.length >= 2 && monthTasks.length <= 4 ? 'zlecenia' : 'zleceń'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end">
          {/* Direct clickable Month Picker (no left/right arrows) */}
          <div className="relative">
            <select
              value={`${currentYear}-${currentMonth}`}
              onChange={(e) => handleSelectMonthValue(e.target.value)}
              aria-label="Wybierz miesiąc rozliczeniowy"
              className="w-full sm:w-auto appearance-none pl-4 pr-8 py-2 rounded-full bg-[#1a1410] hover:bg-[#221914] font-mono font-medium text-xs text-[#f5ede4] border border-[#2e231c] focus:border-[#d99b5a] outline-none cursor-pointer shadow-inner text-center sm:text-left transition-colors [color-scheme:dark]"
            >
              {monthOptions.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#140f0c] text-[#f5ede4]">
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[#9e8f82] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
          </div>

          <button
            onClick={handleGeneratePreviewReport}
            className="hidden sm:flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#d99b5a]/15 hover:bg-[#d99b5a]/25 text-[#f1c38e] border border-[#d99b5a]/30 text-xs font-medium transition-all active:scale-95 whitespace-nowrap"
            title="Generuj raport za ten miesiąc"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#d99b5a]" />
            <span>Raport miesięczny</span>
          </button>

          <button
            onClick={() => setIsCloseMonthModalOpen(true)}
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-gradient-to-r from-[#d99b5a] to-[#e6ab6e] hover:from-[#e6ab6e] hover:to-[#f1c38e] text-[#120e0a] border border-[#f1c38e]/40 text-xs font-semibold shadow-lg shadow-[#d99b5a]/15 transition-all active:scale-95 whitespace-nowrap"
            title={`Zakończ miesiąc ${POLISH_MONTH_NAMES[currentMonth]}: czyści opłacone zlecenia, przenosi zlecenia w toku na nowy miesiąc i generuje oficjalny raport`}
          >
            <Flag className="w-3.5 h-3.5 text-[#120e0a] shrink-0" />
            <span>Zakończ miesiąc</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Grid - 2 columns on vertical/tablet screens, 4 columns on wide landscape */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {/* Zarobki (Opłacone) */}
        <div className="glass-panel border border-[#7ec29a]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-1">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#7ec29a] font-medium">
            <span className="truncate">Zarobiono (Opłacone)</span>
            <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl lg:text-3xl font-light text-[#f5ede4] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animEarnings.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* W toku / Do opłacenia */}
        <div className="glass-panel border border-[#d99b5a]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-2">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#d99b5a] font-medium">
            <span className="truncate">Oczekujące płatności</span>
            <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl lg:text-3xl font-light text-[#f5ede4] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animPendingValue.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* Koszty miesięczne */}
        <div className="glass-panel border border-[#e07a68]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-3">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#e07a68] font-medium">
            <span className="truncate">Koszty</span>
            <TrendingDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl lg:text-3xl font-light text-[#e07a68] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animTotalCosts.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* Dochód na czysto */}
        <div className="glass-panel rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 border border-[#2b211a] stagger-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium">
            <span className={`truncate ${netProfit >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'}`}>
              Na czysto (Zysk)
            </span>
            <span className="text-sm sm:text-base shrink-0">💰</span>
          </div>
          <div className={`mt-2.5 sm:mt-3 text-[17px] sm:text-2xl lg:text-3xl font-semibold font-mono privacy-mask whitespace-nowrap tracking-tight ${
            netProfit >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'
          }`}>
            {netProfit >= 0 ? '+' : ''}
            {animNetProfit.toLocaleString('pl-PL')} zł
          </div>
        </div>
      </div>

      {/* AUTO-KALKULATOR BEZPIECZNEJ NADPŁATY KREDYTU PEKAO */}
      {isCurrentMonth && (
        <div className="glass-panel border border-[#7ec29a]/30 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#2e231c]">
            <div className="flex items-start sm:items-center gap-3.5">
              <div className="w-10 h-10 rounded-2xl bg-[#7ec29a]/15 border border-[#7ec29a]/35 flex items-center justify-center text-[#7ec29a] shrink-0">
                <Landmark className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-[#f5ede4]">
                    Bezpieczna nadpłata kredytu Pekao
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/30">
                    Autopilot finansowy
                  </span>
                </div>
                <p className="text-xs text-[#9e8f82] mt-0.5">
                  Automatycznie odejmuje podatek, ZUS, stałe opłaty, ratę Pekao oraz cele miesięczne (IKE + Poduszka).
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-left lg:text-right">
                <span className="block text-[10px] font-mono uppercase text-[#9e8f82]">
                  Wolne środki do nadpłaty
                </span>
                <div className="text-2xl sm:text-3xl font-semibold font-mono text-[#7ec29a] privacy-mask whitespace-nowrap">
                  {animSafeOverpayment.toLocaleString('pl-PL')} zł
                </div>
              </div>

              {onBookMortgageOverpayment && safeOverpaymentAmount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Zaksięgować nadpłatę kredytu Pekao w kwocie ${safeOverpaymentAmount.toLocaleString('pl-PL')} zł? Zaktualizuje to zakładkę Kredyt oraz Moje Sprawy.`
                      )
                    ) {
                      return;
                    }
                    onBookMortgageOverpayment(
                      safeOverpaymentAmount,
                      `Nadpłata z kalkulatora Finansów (${POLISH_MONTH_NAMES[currentMonth]} ${currentYear})`
                    );
                    setBookedOverpaymentNotice(
                      `Zaksięgowano nadpłatę ${safeOverpaymentAmount.toLocaleString('pl-PL')} zł w Kredycie i Opłatach!`
                    );
                    setTimeout(() => setBookedOverpaymentNotice(null), 5000);
                  }}
                  className="px-4 py-2.5 rounded-full bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c] text-xs font-bold shadow-lg shadow-[#7ec29a]/20 transition-all active:scale-95 whitespace-nowrap"
                >
                  Zaksięguj nadpłatę →
                </button>
              )}
            </div>
          </div>

          {bookedOverpaymentNotice && (
            <div className="px-4 py-2.5 rounded-2xl bg-[#132219] border border-[#7ec29a]/40 text-xs text-[#9ee2b9] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#7ec29a]" />
              <span>{bookedOverpaymentNotice}</span>
            </div>
          )}

          {/* Quick Tax / ZUS / Buffer Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2a211b] space-y-2">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-[#8a7c70]">
                <span>Stawka podatku (%)</span>
                <span className="text-[#f1c38e]">{plannerCfg.taxRatePercent}%</span>
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {[8.5, 12, 14, 19].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => updatePlannerCfg({ taxRatePercent: rate })}
                    className={`px-2 py-1 rounded-lg text-[10px] font-mono transition-colors ${
                      plannerCfg.taxRatePercent === rate
                        ? 'bg-[#d99b5a] text-[#120d0a] font-bold'
                        : 'bg-[#1d1611] text-[#9e8f82] hover:text-[#f5ede4]'
                    }`}
                  >
                    {rate}%
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2a211b] space-y-1.5">
              <label className="block text-[10px] font-mono uppercase text-[#8a7c70]">
                Stały ZUS (gdy nie wpisano)
              </label>
              <input
                type="number"
                min="0"
                step="50"
                value={plannerCfg.estimatedMonthlyZus}
                onChange={(e) => updatePlannerCfg({ estimatedMonthlyZus: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-[#0c0907] border border-[#2e231c] font-mono text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
              />
            </div>

            <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2a211b] space-y-1.5">
              <label className="block text-[10px] font-mono uppercase text-[#8a7c70]">
                Bufor na życie (opcjonalny)
              </label>
              <input
                type="number"
                min="0"
                step="100"
                value={plannerCfg.safetyBuffer}
                onChange={(e) => updatePlannerCfg({ safetyBuffer: Math.max(0, Number(e.target.value) || 0) })}
                placeholder="0"
                className="w-full px-2.5 py-1.5 rounded-xl bg-[#0c0907] border border-[#2e231c] font-mono text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
              />
            </div>

            <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2a211b] flex flex-col justify-between gap-2">
              <label className="flex items-center justify-between gap-2 cursor-pointer text-[11px] text-[#c4b5a5]">
                <span>Uwzględnij oczekujące</span>
                <input
                  type="checkbox"
                  checked={plannerCfg.includePendingPayments}
                  onChange={(e) => updatePlannerCfg({ includePendingPayments: e.target.checked })}
                  className="accent-[#d99b5a] w-4 h-4 rounded"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer text-[11px] text-[#c4b5a5]">
                <span>Rezerwa IKE + Poduszka</span>
                <input
                  type="checkbox"
                  checked={plannerCfg.reserveGoals}
                  onChange={(e) => updatePlannerCfg({ reserveGoals: e.target.checked })}
                  className="accent-[#7ec29a] w-4 h-4 rounded"
                />
              </label>
            </div>
          </div>

          {/* Live transparent deduction breakdown */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-[11px] font-mono">
            <div className="px-3 py-2 rounded-xl bg-[#140f0c]/70 border border-[#251c16]">
              <span className="text-[#8a7c70] block text-[10px]">Baza przychodu</span>
              <span className="text-[#f5ede4] font-semibold privacy-mask">
                {Math.round(plannerRevenueBase).toLocaleString('pl-PL')} zł
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[#140f0c]/70 border border-[#251c16]">
              <span className="text-[#8a7c70] block text-[10px]">
                {isUsingEnteredTaxesZus ? 'Podatek/ZUS (wpisane)' : `Podatek ${plannerCfg.taxRatePercent}% + ZUS`}
              </span>
              <span className="text-[#e07a68] privacy-mask">
                −{Math.round(effectiveTaxesZus).toLocaleString('pl-PL')} zł
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[#140f0c]/70 border border-[#251c16]">
              <span className="text-[#8a7c70] block text-[10px]">Opłaty + Rata Pekao</span>
              <span className="text-[#e07a68] privacy-mask">
                −{Math.round(fixedBillsExclTaxAndOverpayment).toLocaleString('pl-PL')} zł
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[#140f0c]/70 border border-[#251c16]">
              <span className="text-[#8a7c70] block text-[10px]">IKE + Poduszka</span>
              <span className="text-[#d99b5a] privacy-mask">
                −{Math.round(goalsReserveTotal).toLocaleString('pl-PL')} zł
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[#140f0c]/70 border border-[#251c16]">
              <span className="text-[#8a7c70] block text-[10px]">Już nadpłacone</span>
              <span className="text-[#9ee2b9] privacy-mask">
                −{Math.round(alreadyEnteredOverpayment).toLocaleString('pl-PL')} zł
              </span>
            </div>
          </div>
        </div>
      )}

      {/* PILNOWACZ PŁATNOŚCI (Zrobione, ale jeszcze nieopłacone zlecenia + 1-klik przypomnienie) */}
      {unpaidCompletedList.length > 0 && (
        <div
          className={`glass-panel rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 border ${
            overdueUnpaidCount > 0 ? 'border-[#e07a68]/40' : 'border-[#d99b5a]/30'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-3">
              <div
                className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 ${
                  overdueUnpaidCount > 0
                    ? 'bg-[#e07a68]/15 border border-[#e07a68]/35 text-[#f19b8c]'
                    : 'bg-[#d99b5a]/15 border border-[#d99b5a]/35 text-[#d99b5a]'
                }`}
              >
                <AlertCircle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4] flex items-center gap-2 flex-wrap">
                  <span>Pilnowacz płatności ({unpaidCompletedList.length})</span>
                  {overdueUnpaidCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#e07a68]/20 text-[#f5b4a8] border border-[#e07a68]/40">
                      {overdueUnpaidCount} po terminie ({overdueThreshold}+ dni)
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-[#9e8f82]">
                  Zlecenia oznaczone jako Gotowe, które nadal czekają na przelew od klienta.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[10px] font-mono self-start sm:self-auto">
              <span className="text-[#8a7c70]">Alert po:</span>
              {([7, 14] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => {
                    setOverdueThreshold(days);
                    setPaymentOverdueThreshold(days);
                  }}
                  className={`px-2.5 py-1 rounded-full border transition-colors ${
                    overdueThreshold === days
                      ? 'bg-[#d99b5a] border-[#d99b5a] text-[#120d0a] font-bold'
                      : 'bg-[#1a1410] border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4]'
                  }`}
                >
                  {days} dniach
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            {unpaidCompletedList.map(({ task, daysSinceCompleted, isOverdue }) => {
              const isExpanded = reminderTaskId === task.id;
              const emailDraft = buildPaymentReminderEmail(task, daysSinceCompleted, reminderTone);

              return (
                <div
                  key={task.id}
                  className={`rounded-2xl border p-3.5 transition-all space-y-3 ${
                    isOverdue
                      ? 'bg-[#221210]/70 border-[#e07a68]/40'
                      : 'bg-[#140f0c]/80 border-[#2c221b]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[#f5ede4] truncate">{task.title}</span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono ${
                            isOverdue
                              ? 'bg-[#e07a68]/20 text-[#f5b4a8] border border-[#e07a68]/40 font-semibold'
                              : 'bg-[#241b14] text-[#d99b5a] border border-[#3a2c22]'
                          }`}
                        >
                          <Clock className="w-2.5 h-2.5" />
                          {daysSinceCompleted === 0
                            ? 'Ukończone dziś'
                            : daysSinceCompleted === 1
                            ? '1 dzień bez przelewu'
                            : `${daysSinceCompleted} dni bez przelewu`}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-[#9e8f82] privacy-mask mt-0.5 block">
                        Kwota: <strong className="text-[#f5ede4]">{task.price ? `${task.price.toLocaleString('pl-PL')} zł` : '—'}</strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          setReminderTaskId(isExpanded ? null : task.id);
                          setReminderTone(daysSinceCompleted >= 14 ? 'firm' : 'polite');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                          isExpanded
                            ? 'bg-[#d99b5a] border-[#d99b5a] text-[#120d0a] font-semibold'
                            : 'bg-[#1f1712] hover:bg-[#2a1f18] border-[#3a2c22] text-[#f1c38e]'
                        }`}
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Przypomnienie e-mail</span>
                      </button>

                      {onTogglePaid && (
                        <button
                          type="button"
                          onClick={() => onTogglePaid(task.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/40 text-xs font-medium text-[#9ee2b9] transition-all"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Opłacone</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="pt-3 border-t border-[#2d221b] space-y-2.5 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[10px] font-mono uppercase text-[#d99b5a]">
                          Temat: {emailDraft.subject}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setReminderTone('polite')}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-mono ${
                              reminderTone === 'polite'
                                ? 'bg-[#f5ede4] text-[#120d0a] font-semibold'
                                : 'bg-[#1a1410] text-[#9e8f82] border border-[#2e231c]'
                            }`}
                          >
                            Uprzejme
                          </button>
                          <button
                            type="button"
                            onClick={() => setReminderTone('firm')}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-mono ${
                              reminderTone === 'firm'
                                ? 'bg-[#f5ede4] text-[#120d0a] font-semibold'
                                : 'bg-[#1a1410] text-[#9e8f82] border border-[#2e231c]'
                            }`}
                          >
                            Stanowcze
                          </button>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-[#0c0907] border border-[#2a211b] text-xs text-[#e5d9cc] whitespace-pre-wrap leading-relaxed">
                        {emailDraft.body}
                      </div>

                      <div className="flex items-center justify-end gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(emailDraft.body);
                            setCopiedReminderId(task.id);
                            setTimeout(() => setCopiedReminderId(null), 2500);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120d0a] text-xs font-semibold transition-all"
                        >
                          {copiedReminderId === task.id ? (
                            <Check className="w-3.5 h-3.5 text-[#1f6a40]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedReminderId === task.id ? 'Skopiowano!' : 'Kopiuj treść'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(
                              emailDraft.subject
                            )}&body=${encodeURIComponent(emailDraft.body)}`;
                            window.open(gmailUrl, '_blank', 'noopener,noreferrer');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c] text-xs font-bold transition-all"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>Otwórz w Gmailu →</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Month Orders Table (Pełna szerokość) */}
      <div className="glass-panel border border-[#2b211a] rounded-3xl p-4 sm:p-6 shadow-2xl">
          <h3 className="font-medium text-[#f5ede4] text-sm mb-4 flex items-center justify-between flex-wrap gap-2">
            <span className="flex items-center gap-2">
              <span>Zlecenia w miesiącu: {POLISH_MONTH_NAMES[currentMonth]} {currentYear}</span>
              {isArchivedMonthView && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/30">
                  Z archiwum raportu
                </span>
              )}
            </span>
            <span className="text-xs text-[#9e8f82] font-light">
              Łączna wartość: <strong className="text-[#f5ede4] font-mono privacy-mask">{totalValue.toLocaleString('pl-PL')} zł</strong>
            </span>
          </h3>

          {/* Banner: Przeniesione zlecenia z ubiegłego miesiąca */}
          {carriedOverTasks.length > 0 && (
            <div className="mb-4 px-4 py-2.5 rounded-2xl bg-[#8b5cf6]/10 border border-[#8b5cf6]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#d8b4fe]">
              <span className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-[#c084fc] shrink-0" />
                <span>
                  Przeniesione z poprzedniego miesiąca (nieukończone):{' '}
                  <strong className="text-[#f5ede4] font-medium">{carriedOverTasks.length} {carriedOverTasks.length === 1 ? 'zlecenie' : 'zlecenia'}</strong>
                </span>
              </span>
              <span className="font-mono font-medium text-[#f5ede4] privacy-mask">
                + {carriedOverValue.toLocaleString('pl-PL')} zł
              </span>
            </div>
          )}

          <div className="space-y-2 max-h-[350px] overflow-y-auto pr-1">
            {monthTasks.length === 0 ? (
              <div className="h-32 flex flex-col items-center justify-center border border-dashed border-[#2e231c] rounded-2xl text-xs text-[#7a6b5e] text-center p-3">
                Brak zleceń w wybranym miesiącu
              </div>
            ) : (
              monthTasks.map((t) => {
                const rollover = getTaskRolloverInfo(t, ym);
                return (
                  <div
                    key={t.id}
                    className={`flex items-center justify-between p-3.5 rounded-2xl border transition-colors ${
                      rollover.isCarriedOver
                        ? 'bg-[#181324]/70 border-[#8b5cf6]/30 hover:border-[#a855f7]/50'
                        : 'bg-[#140f0c]/60 border-[#251b14] hover:border-[#382b20]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[#f5ede4] block">
                          {t.title}
                        </span>
                        {rollover.isCarriedOver && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#8b5cf6]/20 text-[#d8b4fe] border border-[#a855f7]/35"
                            title={`Zlecenie nieukończone w poprzednim miesiącu (${rollover.originMonthName}) – automatycznie przeniesione`}
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Przeniesione z: {rollover.originMonthName}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-[#9e8f82]">
                        Termin: {t.dueDate || 'brak'} • Realizacja: {t.status === 'done' ? 'Gotowe' : t.status === 'todo' ? 'Do decyzji' : 'W toku'}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-sm font-mono font-medium text-[#f5ede4] block privacy-mask">
                        {t.price ? `${t.price.toLocaleString('pl-PL')} zł` : '—'}
                      </span>
                      <span className={`text-[10px] font-mono uppercase ${(t.isPaid || t.status === 'paid') ? 'text-[#7ec29a]' : 'text-[#d99b5a]'}`}>
                        {(t.isPaid || t.status === 'paid') ? '✓ Opłacone' : 'Oczekuje'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

      {/* Automatic Monthly Reports Section (Przeniesione na sam dół) */}
      <div className="glass-panel border border-[#382b20] rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#2e231c]">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[#d99b5a]/15 border border-[#d99b5a]/30 flex items-center justify-center text-[#d99b5a] shrink-0">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium text-[#f5ede4]">
                  Automatyczne Raporty Miesięczne
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/30 text-[10px] font-mono">
                  Harmonogram 23:50
                </span>
              </div>
              <p className="text-xs text-[#9e8f82] font-light mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>Generowanie w ostatni dzień miesiąca</span>
                <span className="text-[#55463c] hidden sm:inline">•</span>
                <span className="text-[11px] font-mono text-[#9e8f82]">
                  Najbliższy: <strong className="text-[#d99b5a]">{nextScheduledDateStr}</strong>
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleGeneratePreviewReport}
              className="px-4 py-2 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md transition-all active:scale-95 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>Podgląd bieżącego raportu</span>
            </button>
          </div>
        </div>

        {/* Reports Archive List */}
        <div>
          {reports.length === 0 ? (
            <div className="py-6 px-5 rounded-2xl bg-[#140f0c]/60 border border-[#2b211a] flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3.5 text-center sm:text-left">
                <div className="w-9 h-9 rounded-full bg-[#251b14] border border-[#382b20] flex items-center justify-center text-[#7a6b5e] shrink-0 mx-auto sm:mx-0">
                  <FileText className="w-4 h-4 text-[#d99b5a]" />
                </div>
                <div>
                  <span className="font-medium text-[#f5ede4] block text-sm">
                    Brak zarchiwizowanych raportów
                  </span>
                  <span className="text-xs text-[#9e8f82] mt-0.5 block">
                    Raport wygeneruje się samoczynnie <strong className="text-[#d99b5a] font-mono">{nextScheduledDateStr}</strong> lub możesz utworzyć podgląd już teraz.
                  </span>
                </div>
              </div>
              <button
                onClick={handleGeneratePreviewReport}
                className="px-4 py-2 rounded-full bg-[#251b14] hover:bg-[#322319] text-[#d99b5a] hover:text-[#f1c38e] border border-[#382b20] text-xs font-medium transition-all shrink-0 active:scale-95 whitespace-nowrap"
              >
                Wygeneruj teraz →
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  onClick={() => handleOpenReport(rep)}
                  className="p-4 rounded-2xl bg-[#140f0c] border border-[#2e231c] hover:border-[#d99b5a]/40 transition-all cursor-pointer group flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-[#f5ede4] group-hover:text-[#f1c38e] transition-colors">
                          {rep.monthName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#251b14] text-[10px] font-mono text-[#9e8f82] border border-[#382b20]">
                          {rep.period}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#7a6b5e] font-mono mt-0.5 block">
                        {rep.isAutoGenerated ? '⏱️ Automatyczny (23:50)' : '✨ Podgląd na żądanie'} • {new Date(rep.generatedAt).toLocaleDateString('pl-PL')}
                      </span>
                    </div>

                    <button
                      onClick={(e) => handleDeleteReport(rep.id, e)}
                      className="p-1.5 rounded-lg text-[#6d5e53] hover:text-[#e07a68] hover:bg-[#251b14] transition-colors opacity-0 group-hover:opacity-100"
                      title="Usuń raport z archiwum"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="mt-3 pt-3 border-t border-[#221813] flex items-center justify-between text-xs font-mono">
                    <div>
                      <span className="text-[10px] text-[#9e8f82] block">Przychód</span>
                      <span className="text-[#7ec29a] font-medium privacy-mask">
                        {rep.financials.paidRevenue.toLocaleString('pl-PL')} zł
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9e8f82] block">Koszty</span>
                      <span className="text-[#e07a68] privacy-mask">
                        {rep.financials.totalCosts.toLocaleString('pl-PL')} zł
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9e8f82] block">Zysk netto</span>
                      <span className={`font-semibold privacy-mask ${rep.financials.netProfit >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'}`}>
                        {rep.financials.netProfit >= 0 ? '+' : ''}{rep.financials.netProfit.toLocaleString('pl-PL')} zł
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-[#d99b5a] group-hover:underline flex items-center gap-1">
                        <Eye className="w-3 h-3" /> Zobacz →
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* --- Faktury sprzedażowe (inFakt) --- */}
      {(() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const sortedInvoices = [...invoices].sort((a, b) =>
          String(a.paymentDueDate || '9999-12-31').localeCompare(String(b.paymentDueDate || '9999-12-31'))
        );
        const unpaidInvoices = sortedInvoices.filter((i) => i.status !== 'paid' && i.status !== 'cancelled');
        const overdueInvoices = unpaidInvoices.filter((i) => i.status === 'overdue' || (i.paymentDueDate && i.paymentDueDate < todayStr));
        const unpaidSum = Math.round(unpaidInvoices.reduce((s, i) => s + Math.max(0, (i.grossAmountPln || 0) - (i.paidAmountPln || 0)), 0) * 100) / 100;
        const overdueSum = Math.round(overdueInvoices.reduce((s, i) => s + Math.max(0, (i.grossAmountPln || 0) - (i.paidAmountPln || 0)), 0) * 100) / 100;

        return (
          <div className="bg-[#1a1410] border border-[#2e231c] rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#d99b5a]" />
                  <h3 className="text-sm font-semibold text-[#f5ede4] uppercase tracking-wider">
                    Faktury sprzedażowe (inFakt)
                  </h3>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[#241c16] text-[#9e8f82] border border-[#32261e]">
                    {sortedInvoices.length}
                  </span>
                </div>
                <p className="text-xs text-[#9e8f82] mt-1">
                  Osobne terminy płatności faktur (niezależne od terminu realizacji zlecenia) — synchronizowane przez MCP.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono">
                <div className="px-3 py-1.5 rounded-xl bg-[#140f0c] border border-[#2c211a]">
                  <span className="text-[#9e8f82] mr-1.5">Należności:</span>
                  <span className="text-[#d99b5a] font-semibold privacy-mask">{unpaidSum.toLocaleString('pl-PL')} zł</span>
                </div>
                {overdueSum > 0 && (
                  <div className="px-3 py-1.5 rounded-xl bg-[#2a1513] border border-[#5a2923]">
                    <span className="text-[#e07a68] mr-1.5">Po terminie:</span>
                    <span className="text-[#ff9c8a] font-semibold privacy-mask">{overdueSum.toLocaleString('pl-PL')} zł</span>
                  </div>
                )}
              </div>
            </div>

            {sortedInvoices.length === 0 ? (
              <div className="text-xs text-[#8a7c70] bg-[#140f0c] border border-[#261d17] rounded-xl px-4 py-3">
                Brak zapisanych faktur z inFaktu. Nowe faktury wystawione w inFakcie są wykrywane przez Muse (API read-only) i trafiają tu po dry-runie z osobnym terminem płatności.
              </div>
            ) : (
              <div className="space-y-2">
                {sortedInvoices.map((inv) => {
                  const linkedTask = inv.taskId ? tasks.find((t) => t.id === inv.taskId) : null;
                  const isPaid = inv.status === 'paid';
                  const isCancelled = inv.status === 'cancelled';
                  const isOverdue = !isPaid && !isCancelled && (inv.status === 'overdue' || (inv.paymentDueDate && inv.paymentDueDate < todayStr));
                  return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono font-semibold text-[#f5ede4]">{inv.invoiceNumber}</span>
                          <span className="text-xs text-[#c7b9ab] truncate">
                            {inv.clientName || linkedTask?.title || inv.clientEmail || 'Klient'}
                          </span>
                          {linkedTask && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#221914] text-[#9e8f82] border border-[#32261e]">
                              Zlecenie: {linkedTask.title}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-[#8a7c70] mt-0.5 flex flex-wrap gap-3">
                          <span>Termin płatności: <strong className={isOverdue ? 'text-[#e07a68]' : 'text-[#d9cbbd]'}>{inv.paymentDueDate}</strong></span>
                          {inv.issueDate && <span>Wystawiono: {inv.issueDate}</span>}
                          {inv.clientTaxId && <span>NIP: {inv.clientTaxId}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right font-mono">
                          <div className="text-xs font-semibold text-[#f5ede4] privacy-mask">
                            {inv.grossAmountPln.toLocaleString('pl-PL')} {inv.currency || 'PLN'}
                          </div>
                          <div className={`text-[10px] uppercase ${isPaid ? 'text-[#7ec29a]' : isOverdue ? 'text-[#e07a68]' : isCancelled ? 'text-[#6d5e53]' : 'text-[#d99b5a]'}`}>
                            {isPaid ? 'Opłacona' : isOverdue ? 'Po terminie' : inv.status === 'partially_paid' ? `Częściowo (${inv.paidAmountPln} zł)` : isCancelled ? 'Anulowana' : 'Wystawiona'}
                          </div>
                        </div>
                        {onToggleInvoicePaid && !isCancelled && (
                          <button
                            onClick={() => onToggleInvoicePaid(inv.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                              isPaid
                                ? 'bg-[#17281e] text-[#7ec29a] border-[#2d4e3b] hover:bg-[#1f3528]'
                                : 'bg-[#241c16] text-[#d9cbbd] border-[#382b22] hover:border-[#7ec29a] hover:text-[#7ec29a]'
                            }`}
                            title={isPaid ? 'Cofnij status opłacenia' : 'Oznacz fakturę jako opłaconą'}
                          >
                            {isPaid ? '✓ Opłacona' : 'Oznacz opłaconą'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Monthly Report Full Details & Print Modal */}
      <MonthlyReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        report={activeReport}
      />

      {/* Procedura zamknięcia miesiąca */}
      <CloseMonthModal
        isOpen={isCloseMonthModalOpen}
        onClose={() => setIsCloseMonthModalOpen(false)}
        year={currentYear}
        month={currentMonth + 1}
        tasks={tasks}
        costs={costs}
        onConfirmCloseMonth={handleConfirmCloseMonth}
      />
    </div>
  );
};
