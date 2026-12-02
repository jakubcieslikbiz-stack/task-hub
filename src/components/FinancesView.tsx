import React, { useState, useEffect } from 'react';
import type { Task, MonthlyCosts, MonthlyReport, MonthlyBillsData, FixedBillItem } from '../types';
import { DEFAULT_FIXED_BILLS, calculateMonthlyBillsSummary } from '../data/fixedBills';
import { useAnimatedCounter } from '../hooks/useAnimatedCounter';
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Sparkles,
  FileCheck2,
  Trash2,
  Eye,
  RotateCcw,
  Flag
} from 'lucide-react';
import {
  generateMonthlyReport,
  getStoredMonthlyReports,
  saveMonthlyReport,
  deleteMonthlyReport,
  POLISH_MONTH_NAMES
} from '../lib/monthlyReport';
import { getTaskRolloverInfo } from '../utils/taskRollover';
import { MonthlyReportModal } from './MonthlyReportModal';
import { CloseMonthModal } from './CloseMonthModal';

interface FinancesViewProps {
  tasks: Task[];
  costs: MonthlyCosts;
  fixedBills?: FixedBillItem[];
  monthlyBills?: MonthlyBillsData;
  onSaveCosts?: (costs: MonthlyCosts) => void;
  onCloseMonth?: (year: number, month: number) => Promise<MonthlyReport | null> | MonthlyReport | null;
}

export const FinancesView: React.FC<FinancesViewProps> = ({
  tasks,
  costs,
  fixedBills = DEFAULT_FIXED_BILLS,
  monthlyBills,
  onSaveCosts: _onSaveCosts,
  onCloseMonth,
}) => {
  const now = new Date();
  const [currentYear, setCurrentYear] = useState(now.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(now.getMonth()); // 0-indexed

  // Monthly Reports Archive State
  const [reports, setReports] = useState<MonthlyReport[]>(() => getStoredMonthlyReports());
  const [activeReport, setActiveReport] = useState<MonthlyReport | null>(null);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isCloseMonthModalOpen, setIsCloseMonthModalOpen] = useState(false);

  useEffect(() => {
    setReports(getStoredMonthlyReports());
  }, []);

  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const nextScheduledDateStr = `${daysInMonth}.${String(currentMonth + 1).padStart(2, '0')}.${currentYear} o 23:50`;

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

  const handleJumpToCurrent = () => {
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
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

    // Automatyczny rollover: nieskończone zlecenia z ubiegłych miesięcy automatycznie przechodzą na kolejny miesiąc
    const isUnfinished = t.status !== 'done';
    const originYm = dueYm || createdYm || startYm;
    if (isUnfinished && originYm && originYm < ym) return true;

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
          isPaid: o.isPaid !== undefined ? o.isPaid : o.status === 'paid' || o.status === 'done',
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
  const paidCountDisplay =
    isArchivedMonthView && archivedReport
      ? Math.max(paidTasks.length, archivedReport.metrics.paidCount || 0)
      : paidTasks.length;
  const totalTasksCountDisplay =
    isArchivedMonthView && archivedReport
      ? Math.max(monthTasks.length, archivedReport.metrics.totalTasks || 0)
      : monthTasks.length;

  // Total potential value (all orders with price)
  const liveTotalValue = monthTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const totalValue =
    isArchivedMonthView && archivedReport
      ? Math.max(liveTotalValue, archivedReport.financials.totalValue || 0)
      : liveTotalValue;
  const pendingValue =
    isArchivedMonthView && archivedReport
      ? Math.max(0, archivedReport.financials.pendingRevenue || 0)
      : Math.max(0, totalValue - earnings);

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
      {/* Month Navigator Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 glass-panel p-4 sm:p-6 rounded-3xl border border-[#2b211a] shadow-2xl overflow-hidden">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#7ec29a] flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#7ec29a] animate-pulse shrink-0" />
              Rozliczenie miesięczne (1 – {daysInMonth} {POLISH_MONTH_NAMES[currentMonth].slice(0, 3)})
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-light text-[#f5ede4] flex items-center gap-2 mt-0.5">
            <DollarSign className="w-5 h-5 text-[#7ec29a] shrink-0" />
            <span className="truncate">Finanse & Koszty — JC Studio</span>
          </h2>
          <p className="text-xs text-[#9e8f82] mt-0.5 font-light">
            Zarobki ze zleceń, koszty ZUS/podatków oraz dochód netto w wybranym miesiącu
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end">
          <div className="flex items-center justify-between sm:justify-start gap-1.5 flex-1 sm:flex-initial min-w-0">
            <button
              onClick={handlePrevMonth}
              className="p-2 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors shrink-0"
              title="Poprzedni miesiąc"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="px-3.5 sm:px-5 py-2 rounded-full bg-[#1a1410] font-mono font-medium text-xs text-[#f5ede4] border border-[#2e231c] min-w-[130px] sm:min-w-[165px] text-center shadow-inner whitespace-nowrap">
              {POLISH_MONTH_NAMES[currentMonth]} {currentYear}
            </span>
            <button
              onClick={handleNextMonth}
              className="p-2 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors shrink-0"
              title="Następny miesiąc"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {!isCurrentMonth && (
            <button
              onClick={handleJumpToCurrent}
              className="text-xs text-[#d99b5a] hover:text-[#f1c38e] px-3.5 py-2 rounded-full border border-[#d99b5a]/30 bg-[#d99b5a]/10 transition-colors font-medium whitespace-nowrap"
            >
              Bieżący miesiąc
            </button>
          )}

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
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-r from-[#d99b5a] to-[#e6ab6e] hover:from-[#e6ab6e] hover:to-[#f1c38e] text-[#120e0a] border border-[#f1c38e]/40 text-xs font-semibold shadow-lg shadow-[#d99b5a]/15 transition-all active:scale-95 whitespace-nowrap"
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
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#9e8f82]">
            {paidCountDisplay} z {totalTasksCountDisplay} zleceń opłacone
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
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#9e8f82]">
            W toku lub do rozliczenia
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
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#9e8f82]">
            {monthlyBillsTotal > 0
              ? 'Wszystkie opłaty z Moich Spraw (ZUS, podatek, media)'
              : 'Wszystkie koszty stałe'}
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
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#9e8f82]">
            Po odliczeniu wszystkich kosztów
          </div>
        </div>
      </div>

      {/* Month Orders Table (Pełna szerokość) */}
      <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 shadow-2xl">
          <h3 className="font-medium text-[#f5ede4] text-sm mb-1 flex items-center justify-between flex-wrap gap-2">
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
          <p className="text-xs text-[#9e8f82] mb-4 font-light">
            Lista zleceń powiązanych z tym okresem rozliczeniowym (1 – {daysInMonth} {POLISH_MONTH_NAMES[currentMonth].slice(0, 3)})
          </p>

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
