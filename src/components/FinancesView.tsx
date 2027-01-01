import React, { useState, useEffect } from 'react';
import type { Task, MonthlyCosts, MonthlyReport, MonthlyBillsData, FixedBillItem, SalesInvoice } from '../types';
import { DEFAULT_FIXED_BILLS, calculateMonthlyBillsSummary } from '../data/fixedBills';
import { useAnimatedCounter } from '../hooks/useAnimatedCounter';
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  ChevronDown,
  FileText,
  Flag,
  Clock,
} from 'lucide-react';
import {
  getStoredMonthlyReports,
  POLISH_MONTH_NAMES
} from '../lib/monthlyReport';
import { MonthlyReportModal } from './MonthlyReportModal';
import { CloseMonthModal } from './CloseMonthModal';
import { FinanceSummaryBoxes } from './FinanceSummaryBoxes';

interface FinancesViewProps {
  tasks: Task[];
  costs: MonthlyCosts;
  fixedBills?: FixedBillItem[];
  monthlyBills?: MonthlyBillsData;
  monthlyReports?: MonthlyReport[];
  invoices?: SalesInvoice[];
  onToggleInvoicePaid?: (invoiceId: string) => void;
  onSaveCosts?: (costs: MonthlyCosts) => void;
  onCloseMonth?: (year: number, month: number) => Promise<MonthlyReport | null> | MonthlyReport | null;
  onTogglePaid?: (taskId: string) => void;
}

export const FinancesView: React.FC<FinancesViewProps> = ({
  tasks,
  costs,
  fixedBills = DEFAULT_FIXED_BILLS,
  monthlyBills,
  monthlyReports,
  invoices = [],
  onToggleInvoicePaid,
  onSaveCosts: _onSaveCosts,
  onCloseMonth,
  onTogglePaid: _onTogglePaid,
}) => {
  const now = new Date();
  const [currentYear, setCurrentYear] = useState(now.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(now.getMonth()); // 0-indexed

  // Monthly Reports Archive State
  const [reports, setReports] = useState<MonthlyReport[]>(() =>
    monthlyReports && monthlyReports.length > 0 ? monthlyReports : getStoredMonthlyReports()
  );
  const [activeReport, setActiveReport] = useState<MonthlyReport | null>(null);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isCloseMonthModalOpen, setIsCloseMonthModalOpen] = useState(false);
  const [showPaidInvoices, setShowPaidInvoices] = useState(false);

  useEffect(() => {
    if (monthlyReports && monthlyReports.length > 0) {
      setReports(monthlyReports);
    } else {
      setReports(getStoredMonthlyReports());
    }
  }, [monthlyReports]);

  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();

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

  // W trakcie: zadania w realizacji w miesiącu (in_progress, todo, waiting_for_feedback)
  const inProgressTasks = monthTasks.filter((t) => t.status !== 'done' && t.status !== 'paid');
  const inProgressValue = inProgressTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);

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

  // Animated counters for KPI boxes
  const animTotalValue = useAnimatedCounter(totalValue, 1000);
  const animEarnings = useAnimatedCounter(earnings, 1000);
  const animPendingValue = useAnimatedCounter(pendingValue, 1000);
  const animInProgressValue = useAnimatedCounter(inProgressValue, 1000);
  const animTotalCosts = useAnimatedCounter(totalCosts, 1000);
  const animNetProfit = useAnimatedCounter(netProfit, 1000);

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
            onClick={() => setIsCloseMonthModalOpen(true)}
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-gradient-to-r from-[#d99b5a] to-[#e6ab6e] hover:from-[#e6ab6e] hover:to-[#f1c38e] text-[#120e0a] border border-[#f1c38e]/40 text-xs font-semibold shadow-lg shadow-[#d99b5a]/15 transition-all active:scale-95 whitespace-nowrap"
            title={`Awaryjne ręczne zamknięcie miesiąca ${POLISH_MONTH_NAMES[currentMonth]}`}
          >
            <Flag className="w-3.5 h-3.5 text-[#120e0a] shrink-0" />
            <span>Zakończ miesiąc</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Grid - 5 cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        {/* Zarobki (Opłacone) */}
        <div className="glass-panel border border-[#7ec29a]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-1">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#7ec29a] font-medium">
            <span className="truncate">Zarobiono (Opłacone)</span>
            <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl font-light text-[#f5ede4] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animEarnings.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* Oczekujące płatności */}
        <div className="glass-panel border border-[#d99b5a]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-2">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#d99b5a] font-medium">
            <span className="truncate">Oczekujące płatności</span>
            <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl font-light text-[#f5ede4] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animPendingValue.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* W trakcie */}
        <div className="glass-panel border border-[#b49be2]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-3">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#d4bcf6] font-medium">
            <span className="truncate">W trakcie</span>
            <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl font-light text-[#f5ede4] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animInProgressValue.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* Koszty miesięczne */}
        <div className="glass-panel border border-[#e07a68]/30 rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 stagger-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#e07a68] font-medium">
            <span className="truncate">Koszty</span>
            <TrendingDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          </div>
          <div className="mt-2.5 sm:mt-3 text-[17px] sm:text-2xl font-light text-[#e07a68] font-mono privacy-mask whitespace-nowrap tracking-tight">
            {animTotalCosts.toLocaleString('pl-PL')} zł
          </div>
        </div>

        {/* Dochód na czysto */}
        <div className="glass-panel rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col justify-between min-w-0 border border-[#2b211a] col-span-2 md:col-span-1">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium">
            <span className={`truncate ${netProfit >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'}`}>
              Na czysto (Zysk)
            </span>
            <span className="text-sm sm:text-base shrink-0">💰</span>
          </div>
          <div className={`mt-2.5 sm:mt-3 text-[17px] sm:text-2xl font-semibold font-mono privacy-mask whitespace-nowrap tracking-tight ${
            netProfit >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'
          }`}>
            {netProfit >= 0 ? '+' : ''}
            {animNetProfit.toLocaleString('pl-PL')} zł
          </div>
        </div>
      </div>

      {/* Wykres zrealizowanego przychodu dla wybranego miesiąca */}
      <FinanceSummaryBoxes
        tasks={tasks}
        costs={costs}
        fixedBills={fixedBills}
        monthlyBills={monthlyBills}
        statusFilter="all"
        onFilterChange={() => {}}
        onSaveCosts={() => {}}
        onOpenFinancesView={() => {}}
        mode="chart-only"
        displayYear={currentYear}
        displayMonth={currentMonth}
      />

      {/* --- Faktury sprzedażowe (inFakt) --- */}
      {(() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const parseInvoiceSeq = (num?: string): number => {
          const match = String(num || '').match(/\d+/);
          return match ? parseInt(match[0], 10) : 0;
        };
        const sortedInvoices = [...invoices].sort((a, b) => {
          const dateA = String(a.issueDate || a.paymentDueDate || '');
          const dateB = String(b.issueDate || b.paymentDueDate || '');
          const dateCmp = dateB.localeCompare(dateA);
          if (dateCmp !== 0) return dateCmp;
          const dueCmp = String(b.paymentDueDate || '').localeCompare(String(a.paymentDueDate || ''));
          if (dueCmp !== 0) return dueCmp;
          const seqCmp = parseInvoiceSeq(b.invoiceNumber) - parseInvoiceSeq(a.invoiceNumber);
          if (seqCmp !== 0) return seqCmp;
          return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        });
        const unpaidInvoices = sortedInvoices.filter((i) => i.status !== 'paid' && i.status !== 'cancelled');
        const paidInvoicesCount = sortedInvoices.filter((i) => i.status === 'paid').length;
        const visibleInvoices = showPaidInvoices
          ? sortedInvoices.filter((i) => i.status !== 'cancelled')
          : unpaidInvoices;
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
                    {unpaidInvoices.length}
                  </span>
                </div>
                <p className="text-xs text-[#9e8f82] mt-1">
                  Wystawione i nieopłacone faktury (od najnowszej) — synchronizowane przez MCP.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono">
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
                {paidInvoicesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowPaidInvoices((prev) => !prev)}
                    className={`px-3 py-1.5 rounded-xl border text-[11px] transition-colors ${
                      showPaidInvoices
                        ? 'bg-[#17281e] text-[#7ec29a] border-[#2d4e3b]'
                        : 'bg-[#140f0c] text-[#8a7c70] border-[#2c211a] hover:text-[#d9cbbd] hover:border-[#3e2f24]'
                    }`}
                    title={showPaidInvoices ? 'Ukryj opłacone faktury' : 'Pokaż również opłacone faktury'}
                  >
                    {showPaidInvoices ? `Ukryj opłacone (${paidInvoicesCount})` : `Opłacone (${paidInvoicesCount})`}
                  </button>
                )}
              </div>
            </div>

            {visibleInvoices.length === 0 ? (
              <div className="text-xs text-[#8a7c70] bg-[#140f0c] border border-[#261d17] rounded-xl px-4 py-3">
                {invoices.length > 0
                  ? 'Wszystkie wystawione faktury są opłacone.'
                  : 'Brak zapisanych faktur z inFaktu. Nowe faktury wystawione w inFakcie są wykrywane przez Muse (API read-only) i trafiają tu po dry-runie z osobnym terminem płatności.'}
              </div>
            ) : (
              <div className="space-y-2">
                {visibleInvoices.map((inv) => {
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
        fixedBills={fixedBills}
        monthlyBills={monthlyBills}
        monthlyReports={reports}
        onConfirmCloseMonth={handleConfirmCloseMonth}
      />
    </div>
  );
};
