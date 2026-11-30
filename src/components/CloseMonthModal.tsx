import React, { useState } from 'react';
import type { Task, MonthlyCosts, MonthlyReport } from '../types';
import { POLISH_MONTH_NAMES } from '../lib/monthlyReport';
import {
  X,
  Flag,
  CheckCircle2,
  Clock,
  Sparkles,
} from 'lucide-react';

interface CloseMonthModalProps {
  isOpen: boolean;
  onClose: () => void;
  year: number;
  month: number; // 1-12
  tasks: Task[];
  costs: MonthlyCosts;
  onConfirmCloseMonth: (year: number, month: number) => Promise<MonthlyReport | null> | MonthlyReport | null;
}

export const CloseMonthModal: React.FC<CloseMonthModalProps> = ({
  isOpen,
  onClose,
  year,
  month,
  tasks,
  costs,
  onConfirmCloseMonth,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const monthName = POLISH_MONTH_NAMES[month - 1];
  const ym = `${year}-${String(month).padStart(2, '0')}`;

  let nextYear = year;
  let nextMonth = month + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const nextMonthName = POLISH_MONTH_NAMES[nextMonth - 1];

  // Filtrujemy zadania komercyjne powiązane z tym miesiącem
  const commercialTasks = tasks.filter((t) => t.category !== 'personal');

  // Zadania, które zostaną wyczyszczone (gotowe i/lub opłacone)
  const finishedTasks = commercialTasks.filter((t) => {
    const isDoneOrPaid = t.status === 'done' || Boolean(t.isPaid || t.status === 'paid');
    if (!isDoneOrPaid) return false;

    const createdYm = t.createdAt ? t.createdAt.slice(0, 7) : '';
    const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
    const startYm = t.startDate ? t.startDate.slice(0, 7) : '';
    const compYm = t.completedAt ? t.completedAt.slice(0, 7) : '';

    return createdYm === ym || dueYm === ym || startYm === ym || compYm === ym || (t.isCarriedOver && createdYm <= ym);
  });

  // Zadania nieskończone, które przejdą na nowy miesiąc
  const unfinishedTasks = commercialTasks.filter((t) => {
    const isDoneOrPaid = t.status === 'done' || Boolean(t.isPaid || t.status === 'paid');
    if (isDoneOrPaid) return false;

    const createdYm = t.createdAt ? t.createdAt.slice(0, 7) : '';
    const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
    const startYm = t.startDate ? t.startDate.slice(0, 7) : '';

    const originYm = dueYm || createdYm || startYm;
    return originYm ? originYm <= ym : true;
  });

  const paidRevenue = finishedTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const pendingRevenue = unfinishedTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const totalCosts = (Number(costs.zus) || 0) + (Number(costs.tax) || 0);
  const netProfit = paidRevenue - totalCosts;

  const handleConfirm = async () => {
    setIsSubmitting(true);
    try {
      await onConfirmCloseMonth(year, month);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-[#140f0c] border border-[#2e231c] rounded-3xl p-6 sm:p-7 shadow-2xl space-y-6 max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-[#2e231c]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#d99b5a]/25 to-[#d99b5a]/5 border border-[#d99b5a]/40 flex items-center justify-center text-[#d99b5a] shadow-lg shadow-[#d99b5a]/10">
              <Flag className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[11px] font-mono uppercase tracking-wider text-[#d99b5a] block">
                Procedura zamknięcia miesiąca
              </span>
              <h3 className="text-lg font-medium text-[#f5ede4]">
                Zakończ miesiąc: {monthName} {year}
              </h3>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Info Banner */}
        <div className="p-4 rounded-2xl bg-[#1a130f] border border-[#382b20] text-xs text-[#c4b5a5] space-y-1.5 leading-relaxed">
          <div className="flex items-center gap-2 text-[#f5ede4] font-medium">
            <Sparkles className="w-4 h-4 text-[#d99b5a]" />
            <span>Co się wydarzy po zakończeniu miesiąca?</span>
          </div>
          <p>
            1. <strong>Raport miesięczny:</strong> System natychmiast wygeneruje i zarchiwizuje pełny raport za <strong>{monthName} {year}</strong> (przychody, zysk, statystyki).
          </p>
          <p>
            2. <strong>Czyszczenie tabeli:</strong> Wszystkie gotowe i opłacone zlecenia z tego miesiąca zostaną zarchiwizowane (nie będą już zaśmiecać widoku aktywnego).
          </p>
          <p>
            3. <strong>Automatyczny rollover:</strong> Zlecenia nieukończone (w toku) automatycznie przejdą na <strong>{nextMonthName} {nextYear}</strong> z zachowaniem pełnej historii.
          </p>
          <p>
            4. <strong>Wyzerowanie kosztów:</strong> Koszty stałe i rachunki zostaną wyzerowane na nowy miesiąc (<strong>{nextMonthName} {nextYear}</strong>).
          </p>
        </div>

        {/* Financial Highlights */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl bg-[#1e1713] border border-[#2e231c]">
            <span className="text-[10px] font-mono uppercase text-[#7ec29a] block">Przychód zrealizowany</span>
            <div className="text-base sm:text-lg font-mono font-medium text-[#7ec29a] mt-0.5">
              {paidRevenue.toLocaleString('pl-PL')} zł
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-[#1e1713] border border-[#2e231c]">
            <span className="text-[10px] font-mono uppercase text-[#e07a68] block">Koszty stałe</span>
            <div className="text-base sm:text-lg font-mono font-medium text-[#e07a68] mt-0.5">
              {totalCosts.toLocaleString('pl-PL')} zł
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-[#1e1713] border border-[#2e231c]">
            <span className="text-[10px] font-mono uppercase text-[#f5ede4] block">Zysk netto</span>
            <div className="text-base sm:text-lg font-mono font-medium text-[#f5ede4] mt-0.5">
              {netProfit >= 0 ? `+${netProfit.toLocaleString('pl-PL')}` : netProfit.toLocaleString('pl-PL')} zł
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-[#1e1713] border border-[#c084fc]/30">
            <span className="text-[10px] font-mono uppercase text-[#c084fc] block">W toku na nowy m-c</span>
            <div className="text-base sm:text-lg font-mono font-medium text-[#c084fc] mt-0.5">
              {pendingRevenue.toLocaleString('pl-PL')} zł
            </div>
          </div>
        </div>

        {/* 2 Lists: What gets cleared vs What rolls over */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          {/* List 1: Gotowe i opłacone (do wyczyszczenia) */}
          <div className="p-4 rounded-2xl bg-[#120e0a] border border-[#2e231c] space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#251b14]">
              <span className="text-[#7ec29a] font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Do wyczyszczenia ({finishedTasks.length})
              </span>
              <span className="text-[10px] text-[#9e8f82] font-mono">
                {paidRevenue.toLocaleString('pl-PL')} zł
              </span>
            </div>
            {finishedTasks.length === 0 ? (
              <p className="text-xs text-[#7a6b5e] italic py-3 text-center">
                Brak opłaconych zleceń do wyczyszczenia.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {finishedTasks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between py-1 border-b border-[#201813] text-[11px]">
                    <span className="text-[#f5ede4] truncate max-w-[180px]">{t.title}</span>
                    <span className="text-[#7ec29a] font-mono shrink-0">
                      {t.price ? `${t.price.toLocaleString('pl-PL')} zł` : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* List 2: W toku (przechodzące na nowy miesiąc) */}
          <div className="p-4 rounded-2xl bg-[#120e0a] border border-[#2e231c] space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#251b14]">
              <span className="text-[#c084fc] font-medium flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Przechodzą na {nextMonthName} ({unfinishedTasks.length})
              </span>
              <span className="text-[10px] text-[#9e8f82] font-mono">
                {pendingRevenue.toLocaleString('pl-PL')} zł
              </span>
            </div>
            {unfinishedTasks.length === 0 ? (
              <p className="text-xs text-[#7a6b5e] italic py-3 text-center">
                Wszystkie zlecenia zostały zakończone!
              </p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {unfinishedTasks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between py-1 border-b border-[#201813] text-[11px]">
                    <span className="text-[#f5ede4] truncate max-w-[180px]">{t.title}</span>
                    <span className="text-[#c084fc] font-mono shrink-0">
                      {t.price ? `${t.price.toLocaleString('pl-PL')} zł` : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-end gap-3 border-t border-[#2e231c]">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-5 py-2.5 rounded-full text-xs font-medium text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
          >
            Anuluj
          </button>

          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className="px-6 py-2.5 rounded-full bg-gradient-to-r from-[#d99b5a] via-[#e6ab6e] to-[#f1c38e] text-[#120e0a] text-xs font-semibold shadow-xl shadow-[#d99b5a]/20 flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#120e0a]" />
            <span>{isSubmitting ? 'Zamykam miesiąc...' : `Zakończ miesiąc i przejdź na ${nextMonthName}`}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
