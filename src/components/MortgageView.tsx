import React, { useState, useMemo } from 'react';
import type { MortgageConfig, MortgagePaymentRecord } from '../types';
import {
  DEFAULT_MORTGAGE_CONFIG,
  getStoredMortgageConfig,
  saveStoredMortgageConfig,
  getStoredMortgagePayments,
  saveStoredMortgagePayments,
  getNextMortgagePaymentDate,
  calculateTotalOverpayment,
  calculateOverpaymentInMonth,
  calculateRequiredOverpaymentForTargetDate,
  calculateOverpaymentPacing,
  calculateSingleOverpaymentImpact,
  getOverpaymentBillingMonth,
} from '../lib/mortgage';
import confetti from 'canvas-confetti';
import { sendTaskReminderEmail } from '../lib/email';
import {
  Landmark,
  Target,
  Plus,
  Trash2,
  CheckCircle2,
  Settings,
  X,
  Sparkles,
  ChevronDown,
  ChevronUp,
  TrendingUp,
  Percent,
  CalendarDays,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Mail,
} from 'lucide-react';
import {
  syncMortgagePaymentsToMonthlyBills,
  MORTGAGE_OVERPAYMENT_BILL_ID,
} from '../lib/mortgageSync';

const POLISH_MONTHS = [
  'Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec',
  'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'
];

const POLISH_MONTHS_SHORT = [
  'Sty', 'Lut', 'Mar', 'Kwi', 'Maj', 'Cze',
  'Lip', 'Sie', 'Wrz', 'Paź', 'Lis', 'Gru'
];

export interface MortgageViewProps {
  config?: MortgageConfig;
  onUpdateConfig?: (cfg: MortgageConfig) => void;
  payments?: MortgagePaymentRecord[];
  onUpdatePayments?: (payments: MortgagePaymentRecord[]) => void;
  onUpdateMonthlyBill?: (
    monthKey: string,
    billId: string,
    entry: { amount?: number; paid?: boolean; paidAt?: string; notes?: string }
  ) => void;
}

export const MortgageView: React.FC<MortgageViewProps> = ({
  config: propConfig,
  onUpdateConfig,
  payments: propPayments,
  onUpdatePayments,
  onUpdateMonthlyBill,
}) => {
  const [internalConfig, setInternalConfig] = useState<MortgageConfig>(() => getStoredMortgageConfig());
  const [internalPayments, setInternalPayments] = useState<MortgagePaymentRecord[]>(() => getStoredMortgagePayments());

  const config = propConfig || internalConfig;
  const payments = propPayments || internalPayments;

  const setConfig = (newConfig: MortgageConfig) => {
    setInternalConfig(newConfig);
    if (onUpdateConfig) onUpdateConfig(newConfig);
  };

  const setPayments = (newPayments: MortgagePaymentRecord[]) => {
    setInternalPayments(newPayments);
    if (onUpdatePayments) onUpdatePayments(newPayments);
  };

  // Zwijane sekcje szczegółowe
  const [showComparison, setShowComparison] = useState(false);
  const [showHistory, setShowHistory] = useState(true);

  // Modal: Zarejestruj wpłatę / nadpłatę
  const [isAddPaymentOpen, setIsAddPaymentOpen] = useState(false);
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [paymentOverpayment, setPaymentOverpayment] = useState('4645');
  const [paymentNotes, setPaymentNotes] = useState('Spłata kapitału (nadpłata)');

  // Modal: Edycja parametrów kredytu
  const [isEditConfigOpen, setIsEditConfigOpen] = useState(false);
  const [tempConfig, setTempConfig] = useState<MortgageConfig>(config);

  // Docelowy termin spłaty wprowadzany przez użytkownika
  const [customTargetYear, setCustomTargetYear] = useState<number>(() => {
    if (config.targetPayoffDate) {
      const y = parseInt(config.targetPayoffDate.split('-')[0], 10);
      if (!isNaN(y)) return y;
    }
    return 2033;
  });
  const [customTargetMonth, setCustomTargetMonth] = useState<number>(() => {
    if (config.targetPayoffDate) {
      const m = parseInt(config.targetPayoffDate.split('-')[1], 10);
      if (!isNaN(m)) return m;
    }
    return 10;
  });

  // Toast powiadomień
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const [isSendingReminder, setIsSendingReminder] = useState(false);

  // Sprawdzenie czy dziś jest ostatni dzień miesiąca lub przedostatni
  const isMonthEnd = useMemo(() => {
    const nowDate = new Date();
    const daysInMonth = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0).getDate();
    return nowDate.getDate() >= daysInMonth - 1;
  }, []);

  // Ręczne natychmiastowe wysłanie przypomnienia o dyspozycji na e-mail
  const handleSendReminderEmail = async () => {
    setIsSendingReminder(true);
    const nowDate = new Date();
    const curYear = nowDate.getFullYear();
    const curMonth = nowDate.getMonth();
    const daysInMonth = new Date(curYear, curMonth + 1, 0).getDate();
    const targetOverpayment = config.targetMonthlyOverpayment || 4670;

    try {
      const res = await sendTaskReminderEmail({
        title: 'Dyspozycja nadpłaty kredytu (Bank Pekao)',
        subject: `🏦 [Ważne] Dzisiaj ostatni dzień miesiąca – złóż dyspozycję nadpłaty kredytu!`,
        dueDate: `${curYear}-${String(curMonth + 1).padStart(2, '0')}-${daysInMonth}`,
        dueTime: '10:00',
        description: `Cześć Jakub! Pamiętaj o złożeniu w banku Pekao dyspozycji wcześniejszej częściowej spłaty (nadpłaty) kapitału w kwocie bazowej ok. ${targetOverpayment.toLocaleString('pl-PL')} zł. Rata bankowa (${config.regularInstallment.toLocaleString('pl-PL')} zł) pobierze się automatycznie.`,
        price: targetOverpayment,
        category: 'Kredyt & Finanse',
        notes: 'Złożenie dyspozycji nadpłaty kapitału w aplikacji Pekao24 lub w serwisie internetowym Pekao.',
        forceImmediate: true,
      });

      if (res.success) {
        showToast('Wysłano powiadomienie e-mail o dyspozycji nadpłaty na Twój adres!');
      } else {
        showToast(`Błąd wysyłki: ${res.error || 'Nie udało się wysłać'}`);
      }
    } catch (e: any) {
      showToast(`Błąd: ${e.message}`);
    } finally {
      setIsSendingReminder(false);
    }
  };

  // Najbliższa data pobrania raty kredytu
  const nextPaymentInfo = useMemo(() => {
    return getNextMortgagePaymentDate();
  }, []);

  // Aktualny miesiąc YYYY-MM
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const nextMonthIndex = (now.getMonth() + 1) % 12;
  const nextMonthYear = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  const nextMonthShort = `${POLISH_MONTHS_SHORT[nextMonthIndex]} ${nextMonthYear}`;

  // Kluczowe obliczenia dla wybranego terminu
  const sim = useMemo(() => {
    return calculateRequiredOverpaymentForTargetDate({
      currentBalance: config.currentRemainingCapital || DEFAULT_MORTGAGE_CONFIG.currentRemainingCapital || 563761.20,
      annualInterestRate: config.interestRate,
      regularInstallment: config.regularInstallment,
      targetYear: customTargetYear,
      targetMonth: customTargetMonth,
      fromYear: now.getFullYear(),
      fromMonth: now.getMonth() + 1,
      alreadyPaidInterest: 32833.09,
      originalLoanAmount: config.originalAmount,
      originalTermMonths: config.loanTermMonths || 360,
    });
  }, [config, customTargetYear, customTargetMonth]);

  // Statystyki wpłat z bieżącego miesiąca
  const overpaymentThisMonth = useMemo(() => {
    return calculateOverpaymentInMonth(payments, currentYm);
  }, [payments, currentYm]);

  const totalOverpaid = useMemo(() => {
    return calculateTotalOverpayment(payments);
  }, [payments]);

  // Rozliczenie spłaconego kapitału do tej pory
  const initialLoanAmount = config.originalAmount || 624029.47;
  const currentRemainingCapital = config.currentRemainingCapital ?? DEFAULT_MORTGAGE_CONFIG.currentRemainingCapital ?? 563761.20;
  const totalPaidCapital = Math.max(0, Math.round((initialLoanAmount - currentRemainingCapital) * 100) / 100);
  const paidCapitalPercent = initialLoanAmount > 0 ? (totalPaidCapital / initialLoanAmount) * 100 : 0;
  const capitalFromInstallments = Math.max(0, Math.round((totalPaidCapital - totalOverpaid) * 100) / 100);

  // Bazowy cel nadpłaty ustalony w konfiguracji
  const baseTarget = config.targetMonthlyOverpayment || 4670;

  // Automatyczna analiza tempa nadpłat: średnia, porównanie do bazy i powrót na tory
  const pacingStats = useMemo(() => {
    return calculateOverpaymentPacing({
      payments,
      baseTargetMonthlyOverpayment: baseTarget,
      regularInstallment: config.regularInstallment,
    });
  }, [payments, baseTarget, config.regularInstallment]);

  // Nazwa kredytu bez zbędnego dopisku Pekao w nawiasie
  const displayLoanName = (config.loanName || 'Kredyt mieszkaniowy').replace(/\s*\(?Bank Pekao\)?/gi, '').trim();

  // Live podgląd oszczędności i skrócenia czasu przy wpisywaniu kwoty nadpłaty w modalu
  const previewOverpaymentNum = parseFloat(paymentOverpayment) || 0;
  const liveSavingsPreview = useMemo(() => {
    if (previewOverpaymentNum <= 0) return null;

    const currentBal = config.currentRemainingCapital || DEFAULT_MORTGAGE_CONFIG.currentRemainingCapital || 563761.20;

    return calculateSingleOverpaymentImpact({
      currentBalance: currentBal,
      overpaymentAmount: previewOverpaymentNum,
      annualInterestRate: config.interestRate,
      regularInstallment: config.regularInstallment,
      targetMonthlyOverpayment: sim.requiredMonthlyOverpayment,
      originalLoanAmount: config.originalAmount,
      originalTermMonths: config.loanTermMonths,
    });
  }, [config, previewOverpaymentNum, sim.requiredMonthlyOverpayment]);

  // Wymagana nadpłata miesięczna do trzymania się terminu
  const requiredMonthlyOverpayment = Math.round(sim.requiredMonthlyOverpayment);

  // Analiza kolejnego miesiąca (uwzględnienie nadwyżki lub zaległości z tego miesiąca)
  const currentMonthDiff = overpaymentThisMonth - requiredMonthlyOverpayment;
  const hasSurplus = currentMonthDiff > 0;
  const hasGap = currentMonthDiff < 0 && overpaymentThisMonth > 0;

  // Zalecenia kwotowe na kolejny miesiąc:
  const nextOverpaymentStandard = requiredMonthlyOverpayment;
  const nextOverpaymentMin = hasSurplus ? Math.max(0, requiredMonthlyOverpayment - currentMonthDiff) : requiredMonthlyOverpayment + Math.abs(currentMonthDiff);
  const nextTotalStandard = config.regularInstallment + nextOverpaymentStandard;
  const nextTotalMin = config.regularInstallment + nextOverpaymentMin;

  // Szybki wybór terminu (np. 5, 7, 10, 15 lat)
  const handleSetQuickTerm = (years: number) => {
    const targetDate = new Date(now.getFullYear() + years, now.getMonth(), 1);
    setCustomTargetYear(targetDate.getFullYear());
    setCustomTargetMonth(targetDate.getMonth() + 1);
  };

  const isQuickSelected = (years: number) => {
    const targetDate = new Date(now.getFullYear() + years, now.getMonth(), 1);
    return customTargetYear === targetDate.getFullYear() && customTargetMonth === targetDate.getMonth() + 1;
  };

  // Ustawienie wyliczonej nadpłaty jako cel bazowy
  const handleApplyAsTarget = () => {
    if (!sim.isValid) return;
    const targetDateStr = `${customTargetYear}-${String(customTargetMonth).padStart(2, '0')}`;
    const updated = {
      ...config,
      targetMonthlyOverpayment: requiredMonthlyOverpayment,
      targetPayoffDate: targetDateStr,
    };
    setConfig(updated);
    saveStoredMortgageConfig(updated);
    showToast(`Ustawiono ${requiredMonthlyOverpayment.toLocaleString('pl-PL')} zł/mc jako Twój stały cel nadpłaty!`);
  };

  // Zapis nowej nadpłaty z natychmiastowym przeliczeniem kapitału i oszczędności
  const handleAddPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const overpaymentNum = parseFloat(paymentOverpayment) || 0;
    if (overpaymentNum <= 0) return;

    const currentBal = config.currentRemainingCapital || DEFAULT_MORTGAGE_CONFIG.currentRemainingCapital || 563761.20;
    const totalPrincipalReduction = overpaymentNum;

    // Przeliczenie oszczędności na odsetkach oraz skrócenia czasu kredytu z tej konkretnej wpłaty
    const impact = calculateSingleOverpaymentImpact({
      currentBalance: currentBal,
      overpaymentAmount: overpaymentNum,
      annualInterestRate: config.interestRate,
      regularInstallment: config.regularInstallment,
      targetMonthlyOverpayment: sim.requiredMonthlyOverpayment,
      originalLoanAmount: config.originalAmount,
      originalTermMonths: config.loanTermMonths,
    });

    const newRecord: MortgagePaymentRecord = {
      id: `pekao-${Date.now()}`,
      date: paymentDate,
      regularInstallment: 0,
      overpayment: overpaymentNum,
      totalPaid: overpaymentNum,
      notes: paymentNotes.trim() || 'Spłata kapitału (nadpłata)',
      createdAt: new Date().toISOString(),
    };

    const updatedPayments = [newRecord, ...payments].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );

    // Automatycznie obniżamy kapitał kredytu o spłacony kapitał!
    let updatedConfig = config;
    if (totalPrincipalReduction > 0) {
      const newCapital = Math.max(0, Math.round((currentBal - totalPrincipalReduction) * 100) / 100);
      updatedConfig = {
        ...config,
        currentRemainingCapital: newCapital,
      };
      setConfig(updatedConfig);
      saveStoredMortgageConfig(updatedConfig);
    }

    setPayments(updatedPayments);
    saveStoredMortgagePayments(updatedPayments);

    // Automatyczna dwukierunkowa synchronizacja: Kredyt -> Moje Sprawy
    // Nadpłaty z początku miesiąca (dni 1–5) przypisywane są do poprzedniego miesiąca rozliczeniowego
    let billingMonthLabel = '';
    if (overpaymentNum > 0) {
      const ym = getOverpaymentBillingMonth(paymentDate);
      const [bmY, bmM] = ym.split('-').map(Number);
      if (bmY && bmM) {
        billingMonthLabel = `${POLISH_MONTHS[bmM - 1]} ${bmY}`;
      }
      const totalMonthOver = updatedPayments
        .filter((p) => (p.overpayment || 0) > 0 && getOverpaymentBillingMonth(p.date) === ym)
        .reduce((sum, p) => sum + (p.overpayment || 0), 0);

      syncMortgagePaymentsToMonthlyBills(updatedPayments);

      if (onUpdateMonthlyBill) {
        onUpdateMonthlyBill(ym, MORTGAGE_OVERPAYMENT_BILL_ID, {
          amount: totalMonthOver,
          paid: true,
          paidAt: paymentDate,
          notes: 'Nadpłata kapitału kredytu (zsynchronizowano z sekcji Kredyt)',
        });
      }
    }

    setIsAddPaymentOpen(false);
    setPaymentNotes('Spłata kapitału (nadpłata)');

    if (overpaymentNum > 0) {
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.65 },
        colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
      });
    }

    const shortenedMsg = impact.bankMonthsReduced > 0 ? ` i skracasz okres kredytu o ${impact.monthsShortenedText}` : '';
    const billingHint = billingMonthLabel ? ` – rozliczono w kosztach za ${billingMonthLabel}` : '';
    showToast(
      impact.savedInterestFromPayment > 0
        ? `Zarejestrowano nadpłatę ${overpaymentNum.toLocaleString('pl-PL')} zł${billingHint}! Oszczędzasz dodatkowo ~${impact.savedInterestFromPayment.toLocaleString('pl-PL')} zł na odsetkach${shortenedMsg}.`
        : `Zarejestrowano nadpłatę ${overpaymentNum.toLocaleString('pl-PL')} zł${billingHint}!`
    );
  };

  // Usunięcie wpisu z przywróceniem kapitału
  const handleDeletePayment = (id: string) => {
    if (!window.confirm('Usunąć ten wpis z historii płatności?')) return;
    const toDelete = payments.find((p) => p.id === id);
    const updated = payments.filter((p) => p.id !== id);
    setPayments(updated);
    saveStoredMortgagePayments(updated);

    if (toDelete) {
      const currentBal = config.currentRemainingCapital || DEFAULT_MORTGAGE_CONFIG.currentRemainingCapital || 563761.20;
      const monthlyRate = (config.interestRate / 100) / 12;
      const currentMonthInterest = currentBal * monthlyRate;
      const regularPrincipalPart = (toDelete.regularInstallment || 0) > 0
        ? Math.max(0, (toDelete.regularInstallment || 0) - currentMonthInterest)
        : 0;
      const restoredPrincipal = (toDelete.overpayment || 0) + regularPrincipalPart;

      if (restoredPrincipal > 0) {
        const restoredConfig = {
          ...config,
          currentRemainingCapital: Math.round((currentBal + restoredPrincipal) * 100) / 100,
        };
        setConfig(restoredConfig);
        saveStoredMortgageConfig(restoredConfig);
      }

      // Synchronizacja usunięcia wpisu z Moimi Sprawami
      const deletedYm = toDelete.date ? getOverpaymentBillingMonth(toDelete.date) : null;
      if (deletedYm && (toDelete.overpayment || 0) > 0) {
        const remainingMonthOver = updated
          .filter((p) => (p.overpayment || 0) > 0 && getOverpaymentBillingMonth(p.date) === deletedYm)
          .reduce((sum, p) => sum + (p.overpayment || 0), 0);

        syncMortgagePaymentsToMonthlyBills(updated);

        if (onUpdateMonthlyBill) {
          onUpdateMonthlyBill(deletedYm, MORTGAGE_OVERPAYMENT_BILL_ID, {
            amount: remainingMonthOver,
            paid: remainingMonthOver > 0,
            paidAt: remainingMonthOver > 0 ? new Date().toISOString() : undefined,
            notes: remainingMonthOver > 0 ? 'Nadpłata kapitału kredytu' : 'Brak nadpłaty w kredycie (usunięto)',
          });
        }
      }
    }

    showToast('Usunięto wpis i zaktualizowano kapitał.');
  };

  // Zapis edycji parametrów
  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    setConfig(tempConfig);
    saveStoredMortgageConfig(tempConfig);
    setIsEditConfigOpen(false);
    showToast('Zaktualizowano parametry kredytu!');
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-[#18261e]/95 text-[#4ade80] border border-[#22c55e]/40 shadow-2xl backdrop-blur-md text-xs font-medium animate-in slide-in-from-top-2 duration-200">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="ml-2 text-white/50 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* BANER: OSTATNI DZIEŃ MIESIĄCA – DYSPOZYCJA NADPŁATY PEKAO */}
      {isMonthEnd && (
        <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-[#241710] to-[#1c120c] border border-[#d99b5a]/40 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[#d99b5a]/20 border border-[#d99b5a]/40 flex items-center justify-center text-[#d99b5a] flex-shrink-0 shadow-inner">
              <Bell className="w-5 h-5 animate-bounce" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-medium text-[#f5ede4]">
                  Dzisiaj koniec miesiąca – złóż dyspozycję nadpłaty w banku Pekao!
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#d99b5a]/25 text-[#f1c38e] border border-[#d99b5a]/40 font-mono font-bold">
                  Ważne
                </span>
              </div>
              <p className="text-xs text-[#9e8f82] mt-0.5 font-light">
                Złóż dyspozycję w Pekao24 na kwotę <strong className="text-[#7ec29a] font-mono">{baseTarget.toLocaleString('pl-PL')} zł</strong> (baza). Rata stała ({config.regularInstallment.toLocaleString('pl-PL')} zł) pobiera się w tle.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end md:self-center flex-shrink-0">
            <button
              type="button"
              onClick={handleSendReminderEmail}
              disabled={isSendingReminder}
              className="px-3.5 py-2 rounded-2xl bg-[#2a1e16] hover:bg-[#382b20] text-[#f1c38e] text-xs font-mono border border-[#d99b5a]/30 transition-all flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
              title="Wyślij powiadomienie e-mail na Twój adres"
            >
              <Mail className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>{isSendingReminder ? 'Wysyłanie...' : 'Wyślij mail teraz'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPaymentOverpayment(String(baseTarget));
                setPaymentNotes('Spłata kapitału (nadpłata)');
                setIsAddPaymentOpen(true);
              }}
              className="px-4 py-2 rounded-2xl bg-[#d99b5a] hover:bg-[#e6ab6e] text-[#120e0a] text-xs font-semibold shadow-md transition-all active:scale-95 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Zarejestruj nadpłatę</span>
            </button>
          </div>
        </div>
      )}

      {/* NAGŁÓWEK GŁÓWNY: Kredyt Pekao + Akcje */}
      <div className="glass-panel p-5 sm:p-6 rounded-3xl border border-[#2e231c] flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#2a1e16] border border-[#d99b5a]/30 flex items-center justify-center text-[#d99b5a] shadow-lg flex-shrink-0">
              <Landmark className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl sm:text-2xl font-light text-[#f5ede4]">
                  {displayLoanName}
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-medium bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/30">
                  {config.interestRate}%
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-medium bg-[#7ec29a]/20 text-[#7ec29a] border border-[#7ec29a]/40 shadow-sm">
                  Spłacono {paidCapitalPercent.toFixed(1)}% kapitału
                </span>
              </div>
              <p className="text-xs text-[#9e8f82] mt-1 font-light flex items-center gap-3 flex-wrap">
                <span>Rata bankowa: <strong className="text-[#f5ede4] font-medium font-mono privacy-mask">{config.regularInstallment.toLocaleString('pl-PL')} zł</strong></span>
                <span>•</span>
                <span>Średnia nadpłat: <strong className={`font-medium font-mono privacy-mask ${pacingStats.isBelowBase ? 'text-[#f19b8c]' : 'text-[#7ec29a]'}`}>{pacingStats.averageOverpayment.toLocaleString('pl-PL')} zł/mc</strong> <span className="text-[#9e8f82]">(baza: {baseTarget.toLocaleString('pl-PL')} zł)</span></span>
                <span>•</span>
                <span>Najbliższa rata: <strong className="text-[#d99b5a] font-medium">{nextPaymentInfo.dateString}</strong> (za {nextPaymentInfo.daysLeft} dni)</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-end md:self-center">
            <button
              onClick={() => {
                setTempConfig(config);
                setIsEditConfigOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-2xl text-xs font-medium bg-[#1e1712] hover:bg-[#2b2019] text-[#d99b5a] border border-[#d99b5a]/30 transition-all active:scale-95"
              title="Edytuj kwoty i parametry kredytu"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Parametry</span>
            </button>

            <button
              onClick={() => {
                setPaymentOverpayment(String(requiredMonthlyOverpayment));
                setPaymentNotes('Spłata kapitału (nadpłata)');
                setIsAddPaymentOpen(true);
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#f5ede4] hover:bg-white text-[#120e0a] rounded-2xl text-xs font-semibold shadow-md transition-all active:scale-95"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Dodaj nadpłatę</span>
            </button>
          </div>
        </div>

        {/* BELKA: ŁĄCZNIE SPŁACONY KAPITAŁ DO TEJ PORY & POSTĘP */}
        <div className="pt-3.5 border-t border-[#2e231c]/80 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs font-mono gap-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[#c4b5a5]">Łącznie spłacony kapitał do tej pory:</span>
              <strong className="text-sm font-semibold text-[#7ec29a] privacy-mask">
                {totalPaidCapital.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł
              </strong>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#7ec29a]/20 text-[#9ee2b9] border border-[#7ec29a]/30">
                {paidCapitalPercent.toFixed(1)}% zaciągniętego długu
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#9e8f82]">
              <span>Pozostały kapitał do spłaty:</span>
              <strong className="text-[#f5ede4] font-medium privacy-mask">
                {currentRemainingCapital.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł
              </strong>
              <span className="text-[11px] text-[#7a6b5e]">(z {initialLoanAmount.toLocaleString('pl-PL')} zł)</span>
            </div>
          </div>

          {/* Wizualny pasek postępu spłaty kapitału */}
          <div className="w-full h-2.5 rounded-full bg-[#140e0a] border border-[#2e231c] overflow-hidden flex">
            <div
              style={{ width: `${Math.min(100, Math.max(1, paidCapitalPercent))}%` }}
              className="bg-gradient-to-r from-[#5ea378] to-[#7ec29a] h-full transition-all duration-500 rounded-full"
              title={`Spłacony kapitał: ${totalPaidCapital.toLocaleString('pl-PL')} zł (${paidCapitalPercent.toFixed(1)}%)`}
            />
          </div>

          <div className="flex justify-between items-center text-[10px] font-mono text-[#8c7e73] pt-0.5 flex-wrap gap-2">
            <span>• W tym spłacone z Twoich nadpłat: <strong className="text-[#9ee2b9] font-medium privacy-mask">{totalOverpaid.toLocaleString('pl-PL')} zł</strong> ({totalPaidCapital > 0 ? Math.round((totalOverpaid / totalPaidCapital) * 100) : 0}% całego spłaconego kapitału)</span>
            <span>• W tym spłacone z kapitału w ratach Pekao: <strong className="text-[#c4b5a5] font-medium privacy-mask">{capitalFromInstallments.toLocaleString('pl-PL')} zł</strong></span>
          </div>
        </div>
      </div>

      {/* SELEKTOR TERMINU SPŁATY (PROSTY, INTUICYJNY, BEZ PRZEŁADOWANIA) */}
      <div className="p-4 sm:p-5 rounded-3xl border border-[#d99b5a]/35 bg-gradient-to-r from-[#1c140e] via-[#16100c] to-[#120e0a] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#d99b5a]" />
            <span className="text-xs font-medium text-[#f5ede4]">Wskaż kiedy chcesz spłacić kredyt:</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-[#9e8f82] font-mono">
            <span>Docelowo: <strong className="text-[#f1c38e] font-semibold">{sim.payoffDateFormatted}</strong></span>
            <span>•</span>
            <span>za {sim.yearsRemaining} l. {sim.monthsRemainder} m. • <strong className="text-[#f5ede4] font-semibold">{sim.monthsRemaining} rat</strong> do końca</span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Szybkie przyciski */}
          <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#120e0a] border border-[#2e231c]">
            {[5, 7, 10, 15].map((yr) => (
              <button
                key={yr}
                onClick={() => handleSetQuickTerm(yr)}
                className={`px-3 py-1.5 rounded-xl text-xs font-mono font-medium transition-all ${
                  isQuickSelected(yr)
                    ? 'bg-[#d99b5a] text-[#120e0a] shadow-md'
                    : 'text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14]'
                }`}
              >
                {yr} lat
              </button>
            ))}
          </div>

          {/* Ręczny wybór miesiąca i roku */}
          <div className="flex items-center gap-1.5">
            <select
              value={customTargetMonth}
              onChange={(e) => setCustomTargetMonth(parseInt(e.target.value, 10))}
              className="bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] text-[#f5ede4] text-xs rounded-xl px-2.5 py-1.5 outline-none cursor-pointer"
            >
              {POLISH_MONTHS.map((m, idx) => (
                <option key={idx} value={idx + 1} className="bg-[#140f0c]">
                  {m}
                </option>
              ))}
            </select>

            <select
              value={customTargetYear}
              onChange={(e) => setCustomTargetYear(parseInt(e.target.value, 10))}
              className="bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] text-[#f5ede4] text-xs font-mono rounded-xl px-2.5 py-1.5 outline-none cursor-pointer"
            >
              {Array.from({ length: 29 }).map((_, i) => {
                const yr = 2027 + i;
                return (
                  <option key={yr} value={yr} className="bg-[#140f0c]">
                    {yr}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </div>

      {/* 3 KLUCZOWE KARTY: ODPOWIEDZI NA 3 GŁÓWNE PYTANIA UŻYTKOWNIKA */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* KARTA 1: ILE ŁĄCZNIE PRZELAĆ NA RATĘ + NADPŁATĘ */}
        <div className="p-5 sm:p-6 rounded-3xl border border-[#d99b5a]/45 bg-gradient-to-b from-[#1c1610]/95 via-[#16120e]/95 to-[#120e0a]/95 shadow-xl flex flex-col space-y-4 relative overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wide text-[#d99b5a] flex items-center gap-1.5 font-semibold whitespace-nowrap min-w-0 truncate">
              <Sparkles className="w-3.5 h-3.5 text-[#d99b5a] shrink-0" />
              <span className="truncate">Łączny przelew ({nextMonthShort})</span>
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#d99b5a]/20 text-[#f1c38e] font-mono border border-[#d99b5a]/30 whitespace-nowrap shrink-0">
              Termin: {nextPaymentInfo.dateString}
            </span>
          </div>

          <div className="flex-1 flex flex-col">
            <span className="text-xs text-[#c4b5a5] block font-medium">
              Łącznie na ratę + nadpłatę:
            </span>
            <div className="flex items-baseline gap-1.5 mt-1 whitespace-nowrap">
              <span className="text-3xl sm:text-4xl font-light text-[#f1c38e] font-mono privacy-mask">
                {nextTotalStandard.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className="text-sm text-[#d99b5a] font-mono font-medium">zł</span>
            </div>

            <div className="mt-3 p-3 rounded-2xl bg-[#140e0a] border border-[#2e231c] space-y-1.5 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 text-[#c4b5a5]">
                <span className="whitespace-nowrap">1. Rata banku:</span>
                <span className="text-[#f5ede4] privacy-mask whitespace-nowrap shrink-0">{config.regularInstallment.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#7ec29a]">
                <span className="whitespace-nowrap">2. Nadpłata kapitału:</span>
                <span className="font-semibold privacy-mask whitespace-nowrap shrink-0">+{nextOverpaymentStandard.toLocaleString('pl-PL')} zł</span>
              </div>
              <div className="pt-2 border-t border-[#2e231c] flex items-center justify-between gap-2 font-semibold text-[#f1c38e]">
                <span className="whitespace-nowrap">= Łącznie do przelania:</span>
                <span className="privacy-mask whitespace-nowrap shrink-0">{nextTotalStandard.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</span>
              </div>
            </div>

            {/* Informacja o zaliczce lub nadwyżce */}
            {hasSurplus && (
              <div className="mt-3 p-3 rounded-2xl bg-[#1e2a20] border border-[#7ec29a]/30 text-[11px] text-[#9ee2b9] space-y-1 font-mono">
                <div className="font-medium whitespace-nowrap">+{currentMonthDiff.toLocaleString('pl-PL')} zł nadwyżki</div>
                <div className="text-[#7ec29a] whitespace-nowrap">
                  Możesz wpłacić: <strong className="text-[#f5ede4] font-semibold">{nextTotalMin.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</strong>
                </div>
              </div>
            )}

            {hasGap && (
              <div className="mt-3 p-3 rounded-2xl bg-[#2a1c18] border border-[#e07a68]/30 text-[11px] text-[#f19b8c] space-y-1 font-mono">
                <div className="font-medium whitespace-nowrap">Brakuje {Math.abs(currentMonthDiff).toLocaleString('pl-PL')} zł do celu</div>
                <div className="text-[#e07a68] whitespace-nowrap">
                  Możesz wpłacić: <strong className="text-[#f5ede4] font-semibold">{nextTotalMin.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</strong>
                </div>
              </div>
            )}

            {/* Wskazówka powrotu na tory ze średniej do bazy */}
            {pacingStats.isBelowBase && (
              <div className="mt-3 p-3 rounded-2xl bg-[#251814] border border-[#e07a68]/45 text-[11px] text-[#f19b8c] space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-mono font-medium">
                  <span className="flex items-center gap-1 text-[#e07a68] whitespace-nowrap">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Powrót na tory ({nextMonthShort}):</span>
                  </span>
                  <span className="text-[#f5ede4] font-semibold privacy-mask whitespace-nowrap shrink-0">
                    {pacingStats.catchUpTotalTransfer.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł
                  </span>
                </div>
                <div className="text-[11px] text-[#c4b5a5] leading-relaxed">
                  Dopłać <strong className="text-[#f87171] whitespace-nowrap">+{pacingStats.extraNeededNextMonth.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</strong> wyrównania (nadpłata <strong className="text-[#f5ede4] whitespace-nowrap">{pacingStats.catchUpOverpayment.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</strong>), by średnia wróciła do bazy <span className="whitespace-nowrap">{baseTarget.toLocaleString('pl-PL')} zł/mc</span>.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* KARTA 2: ILE ODSETEK OSZCZĘDZAM I ILE PŁACĘ */}
        <div className="p-5 sm:p-6 rounded-3xl border border-[#d99b5a]/40 bg-gradient-to-b from-[#201812]/90 to-[#140e0a]/95 shadow-xl flex flex-col space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wide text-[#d99b5a] flex items-center gap-1.5 font-semibold whitespace-nowrap">
              <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              <span>Bilans odsetek</span>
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#7ec29a]/20 text-[#9ee2b9] font-mono border border-[#7ec29a]/30 whitespace-nowrap shrink-0">
              -{Math.round((sim.totalInterestSaved / sim.baselineTotalInterest) * 100)}% odsetek
            </span>
          </div>

          <div className="flex-1 flex flex-col">
            <span className="text-xs text-[#9e8f82] block">Zaoszczędzone odsetki (w kieszeni):</span>
            <div className="flex items-baseline gap-1.5 mt-0.5 whitespace-nowrap">
              <span className="text-3xl sm:text-4xl font-light text-[#7ec29a] font-mono privacy-mask">
                ~{sim.totalInterestSaved.toLocaleString('pl-PL')}
              </span>
              <span className="text-sm text-[#7ec29a] font-mono">zł</span>
            </div>

            {/* Wizualny pasek odsetek */}
            <div className="mt-3 space-y-1.5">
              <div className="w-full h-2 rounded-full bg-[#1e1713] overflow-hidden flex border border-[#2e231c]">
                <div
                  style={{ width: `${Math.max(4, (sim.totalInterestOverall / sim.baselineTotalInterest) * 100)}%` }}
                  className="bg-[#d99b5a] h-full"
                  title="Odsetki do zapłacenia w Twoim planie"
                />
                <div
                  style={{ width: `${Math.max(10, (sim.totalInterestSaved / sim.baselineTotalInterest) * 100)}%` }}
                  className="bg-[#7ec29a] h-full"
                  title="Odsetki zaoszczędzone"
                />
              </div>
              <div className="flex justify-between text-[10px] font-mono text-[#9e8f82]">
                <span className="whitespace-nowrap">Płacisz: {Math.round((sim.totalInterestOverall / sim.baselineTotalInterest) * 100)}%</span>
                <span className="text-[#7ec29a] whitespace-nowrap">Oszczędzasz: {Math.round((sim.totalInterestSaved / sim.baselineTotalInterest) * 100)}%</span>
              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-[#2e231c]/80 space-y-1.5 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 text-[#c4b5a5]">
                <span className="whitespace-nowrap">Odsetki łącznie w planie:</span>
                <strong className="text-[#f5ede4] privacy-mask whitespace-nowrap shrink-0">~{sim.totalInterestOverall.toLocaleString('pl-PL')} zł</strong>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#9e8f82]">
                <span className="whitespace-nowrap">• Spłacone dotychczas:</span>
                <span className="privacy-mask whitespace-nowrap shrink-0">{sim.alreadyPaidInterest.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#9e8f82]">
                <span className="whitespace-nowrap">• Pozostało do spłaty:</span>
                <span className="privacy-mask whitespace-nowrap shrink-0">~{sim.totalInterestRemaining.toLocaleString('pl-PL')} zł</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#c4b5a5] pt-1.5 border-t border-[#2e231c]/60">
                <span className="whitespace-nowrap">Łącznie spłacony kapitał:</span>
                <strong className="text-[#7ec29a] privacy-mask whitespace-nowrap shrink-0">
                  {totalPaidCapital.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#9e8f82]">
                <span className="whitespace-nowrap">• Postęp spłaty kapitału:</span>
                <span className="text-[#7ec29a] font-medium whitespace-nowrap shrink-0">
                  {paidCapitalPercent.toFixed(1)}% z {initialLoanAmount.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł
                </span>
              </div>
            </div>

            <div className="mt-auto pt-4 text-[11px] text-[#9ee2b9] flex items-center gap-1.5 font-mono">
              <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0 text-[#7ec29a]" />
              <span>Oszczędzasz {Math.round((sim.totalInterestSaved / sim.baselineTotalInterest) * 100)}% wszystkich odsetek dzięki nadpłatom</span>
            </div>
          </div>
        </div>

        {/* KARTA 3: ILE NADPŁATY, ABY TRZYMAĆ SIĘ TERMINU SPŁATY & POWRÓT NA TORY */}
        <div className="p-5 sm:p-6 rounded-3xl border border-[#2e231c] bg-gradient-to-b from-[#18120d]/90 to-[#120e0a]/95 shadow-xl flex flex-col space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wide text-[#d99b5a] flex items-center gap-1.5 font-semibold whitespace-nowrap min-w-0 truncate">
              <Target className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Tempo & Stała nadpłata</span>
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#d99b5a]/20 text-[#f1c38e] font-mono border border-[#d99b5a]/30 whitespace-nowrap shrink-0">
              Cel: {sim.payoffDateFormatted}
            </span>
          </div>

          <div className="flex-1 flex flex-col">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs text-[#9e8f82] block whitespace-nowrap">Wymagana stała nadpłata:</span>
                <div className="flex items-baseline gap-1.5 mt-0.5 whitespace-nowrap">
                  <span className="text-3xl sm:text-4xl font-light text-[#f5ede4] font-mono privacy-mask">
                    {requiredMonthlyOverpayment.toLocaleString('pl-PL')}
                  </span>
                  <span className="text-xs text-[#9e8f82] font-mono">zł / mc</span>
                </div>
              </div>

              {/* Status porównania średniej z bazowym celem */}
              <div className="pt-0.5 shrink-0">
                {pacingStats.isBelowBase ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[#2a1714] text-[#f87171] border border-[#e07a68]/40 shadow-sm whitespace-nowrap">
                    <AlertTriangle className="w-3 h-3 text-[#f87171] shrink-0" />
                    <span>Poniżej (-{Math.abs(pacingStats.diffToBase).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł)</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[#162118] text-[#9ee2b9] border border-[#7ec29a]/40 shadow-sm whitespace-nowrap">
                    <CheckCircle2 className="w-3 h-3 text-[#7ec29a] shrink-0" />
                    <span>Na torze (+{pacingStats.diffToBase.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł)</span>
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-[#2e231c]/80 space-y-1.5 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 text-[#c4b5a5]">
                <span className="whitespace-nowrap">Bazowy cel nadpłaty:</span>
                <strong className="text-[#f5ede4] font-mono privacy-mask whitespace-nowrap shrink-0">{baseTarget.toLocaleString('pl-PL')} zł/mc</strong>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#c4b5a5]">
                <span className="whitespace-nowrap">Średnia z {pacingStats.monthsCount} msc wpłat:</span>
                <strong className={`font-mono privacy-mask whitespace-nowrap shrink-0 ${pacingStats.isBelowBase ? 'text-[#f87171]' : 'text-[#7ec29a]'}`}>
                  {pacingStats.averageOverpayment.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł/mc
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 text-[#c4b5a5]">
                <span className="whitespace-nowrap">Skrócenie umowy:</span>
                <strong className="text-[#7ec29a] whitespace-nowrap shrink-0">o {sim.yearsReduced} lat!</strong>
              </div>
            </div>

            {/* Boks powrotu na tory, jeśli średnia jest poniżej bazy */}
            {pacingStats.isBelowBase ? (
              <div className="mt-3 p-3 rounded-2xl bg-[#221612] border border-[#e07a68]/45 space-y-2 text-[11px] animate-in fade-in duration-200">
                <div className="flex items-center justify-between gap-2 text-[#f19b8c] font-medium font-mono">
                  <span className="flex items-center gap-1 whitespace-nowrap">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#e07a68] shrink-0" />
                    <span>Dopłata ({nextMonthShort}):</span>
                  </span>
                  <strong className="text-[#f5ede4] text-xs font-semibold whitespace-nowrap shrink-0">
                    +{pacingStats.extraNeededNextMonth.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł
                  </strong>
                </div>

                <div className="text-[11px] text-[#c4b5a5] space-y-1 font-mono bg-[#140e0a]/70 p-2.5 rounded-xl border border-[#2e231c]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="whitespace-nowrap">• Nadpłata wyrównująca:</span>
                    <strong className="text-[#f19b8c] whitespace-nowrap shrink-0">{pacingStats.catchUpOverpayment.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="whitespace-nowrap">• Rata banku Pekao:</span>
                    <span className="text-[#f5ede4] whitespace-nowrap shrink-0">{config.regularInstallment.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#2e231c] text-[#f5ede4] font-semibold">
                    <span className="whitespace-nowrap">= Przelew ({nextMonthShort}):</span>
                    <strong className="text-[#f1c38e] whitespace-nowrap shrink-0">{pacingStats.catchUpTotalTransfer.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł</strong>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPaymentOverpayment(String(pacingStats.catchUpOverpayment));
                    setPaymentNotes(`Nadpłata wyrównująca (powrót na tory do bazy ${baseTarget} zł)`);
                    setIsAddPaymentOpen(true);
                  }}
                  className="w-full py-2 px-2.5 rounded-xl bg-[#e07a68]/20 hover:bg-[#e07a68]/30 text-[#f19b8c] hover:text-white text-[11px] font-mono font-medium border border-[#e07a68]/40 transition-all flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                >
                  <span>Wpłać wyrównanie ({pacingStats.catchUpOverpayment.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł)</span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            ) : (
              <div className="mt-3 p-3 rounded-2xl bg-[#162118] border border-[#7ec29a]/35 space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2 text-[#9ee2b9] font-medium font-mono">
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#7ec29a] shrink-0" />
                    <span>Średnia powyżej bazy</span>
                  </span>
                  <span className="text-[#7ec29a] font-mono whitespace-nowrap shrink-0">+{pacingStats.diffToBase.toLocaleString('pl-PL')} zł/mc</span>
                </div>
                <p className="text-[11px] text-[#c4b5a5]">
                  Tempo spłat jest wzorowe. W kolejnym miesiącu wystarczy bazowe <span className="whitespace-nowrap">{baseTarget.toLocaleString('pl-PL')} zł</span>.
                </p>
              </div>
            )}

            <div className="mt-auto pt-3">
              <button
                onClick={handleApplyAsTarget}
                className="w-full py-2 px-3 rounded-xl bg-[#2a1e16] hover:bg-[#382b20] text-[#f1c38e] text-[11px] font-medium border border-[#d99b5a]/30 transition-all flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Target className="w-3.5 h-3.5 text-[#d99b5a] shrink-0" />
                <span>Ustaw {requiredMonthlyOverpayment.toLocaleString('pl-PL')} zł jako cel bazowy</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* SEKCJA ZWIJANA: PORÓWNANIE ZE STANDARDEM BANKOWYM (CZYTELNE, ZWIĘZŁE) */}
      <div className="glass-panel rounded-3xl border border-[#2e231c] overflow-hidden">
        <button
          onClick={() => setShowComparison(!showComparison)}
          className="w-full p-4 sm:p-5 flex items-center justify-between text-left hover:bg-[#1a1410]/50 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <Percent className="w-4 h-4 text-[#d99b5a]" />
            <div>
              <h3 className="text-sm font-medium text-[#f5ede4]">
                Porównanie: Standard banku (30 lat) vs Twój plan nadpłat ({sim.yearsRemaining} lat)
              </h3>
              <p className="text-xs text-[#9e8f82]">
                Zobacz ile zyskujesz nadpłacając kredyt zamiast płacić samą ratę do 2055 roku
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-[#d99b5a]">
            <span>{showComparison ? 'Zwiń' : 'Rozwiń'}</span>
            {showComparison ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {showComparison && (
          <div className="p-5 pt-0 border-t border-[#2e231c]/60 space-y-4 animate-in fade-in duration-200">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono pt-4">
              {/* Kolumna 1: Umowa bankowa */}
              <div className="p-4 rounded-2xl bg-[#140e0a] border border-[#2e231c] space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-[#2e231c]">
                  <span className="text-[10px] uppercase text-[#9e8f82]">Wariant 1: Bez nadpłat (umowa)</span>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-[#2e231c] text-[#9e8f82]">Standard</span>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Czas trwania:</span>
                  <span className="text-[#f5ede4]">30 lat (do listopada 2055)</span>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Miesięczny przelew:</span>
                  <span className="text-[#f5ede4] privacy-mask">{config.regularInstallment.toLocaleString('pl-PL')} zł</span>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Łączne odsetki dla banku:</span>
                  <strong className="text-[#e07a68] privacy-mask">~{sim.baselineTotalInterest.toLocaleString('pl-PL')} zł</strong>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Całkowity koszt kredytu:</span>
                  <span className="text-[#e07a68] privacy-mask">~{(config.originalAmount + sim.baselineTotalInterest).toLocaleString('pl-PL')} zł</span>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Zaoszczędzone odsetki:</span>
                  <span className="text-[#9e8f82]">0 zł</span>
                </div>
              </div>

              {/* Kolumna 2: Twój plan nadpłat */}
              <div className="p-4 rounded-2xl bg-[#162118]/80 border border-[#7ec29a]/30 space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-[#7ec29a]/20">
                  <span className="text-[10px] uppercase text-[#7ec29a] font-semibold">Wariant 2: Twój plan nadpłat</span>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-[#7ec29a]/20 text-[#9ee2b9]">Aktywny</span>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Czas trwania:</span>
                  <strong className="text-[#7ec29a]">{sim.yearsRemaining} l. {sim.monthsRemainder} m. (do {sim.payoffDateFormatted})</strong>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Miesięczny przelew:</span>
                  <span className="text-[#f5ede4] privacy-mask">~{(config.regularInstallment + requiredMonthlyOverpayment).toLocaleString('pl-PL')} zł</span>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Łączne odsetki dla banku:</span>
                  <strong className="text-[#7ec29a] privacy-mask">~{sim.totalInterestOverall.toLocaleString('pl-PL')} zł</strong>
                </div>
                <div className="flex justify-between text-[#c4b5a5]">
                  <span>Całkowity koszt kredytu:</span>
                  <strong className="text-[#7ec29a] privacy-mask">~{sim.totalLoanCost.toLocaleString('pl-PL')} zł</strong>
                </div>
                <div className="flex justify-between text-[#c4b5a5] pt-1 border-t border-[#7ec29a]/20">
                  <span className="text-[#7ec29a] font-semibold">Zaoszczędzone odsetki w kieszeni:</span>
                  <strong className="text-[#7ec29a] font-semibold text-sm privacy-mask">~{sim.totalInterestSaved.toLocaleString('pl-PL')} zł</strong>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SEKCJA: HISTORIA OPERACJI PEKAO (CZYSTA, PRZEJRZYSTA) */}
      <div className="glass-panel rounded-3xl border border-[#2e231c] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#2e231c] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-medium text-[#f5ede4]">
                Historia spłat i nadpłat
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#d99b5a]/20 text-[#f1c38e] border border-[#d99b5a]/30">
                {payments.length} wpisów
              </span>
            </div>
            <span className="text-xs text-[#9e8f82] hidden sm:inline">•</span>
            <span className="text-xs text-[#9e8f82] hidden sm:inline">
              Spłacony kapitał łącznie: <strong className="text-[#7ec29a] font-mono privacy-mask">{totalPaidCapital.toLocaleString('pl-PL')} zł</strong> ({paidCapitalPercent.toFixed(1)}%)
            </span>
            <span className="text-xs text-[#9e8f82] hidden sm:inline">•</span>
            <span className="text-xs text-[#9e8f82] hidden sm:inline">
              Suma nadpłat: <strong className="text-[#f1c38e] font-mono privacy-mask">{totalOverpaid.toLocaleString('pl-PL')} zł</strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowHistory(!showHistory)}
              className="px-3 py-1.5 text-xs text-[#9e8f82] hover:text-[#f5ede4]"
            >
              {showHistory ? 'Zwiń tabelę' : 'Rozwiń tabelę'}
            </button>
            <button
              onClick={() => {
                setPaymentOverpayment(String(requiredMonthlyOverpayment));
                setPaymentNotes('Spłata kapitału (nadpłata)');
                setIsAddPaymentOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#d99b5a] hover:bg-[#e6ab6e] text-[#120e0a] rounded-xl text-xs font-semibold shadow-md transition-all active:scale-95"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Dodaj nadpłatę</span>
            </button>
          </div>
        </div>

        {showHistory && (
          <div className="overflow-x-auto">
            {payments.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9e8f82]">
                Brak historii wpłat. Kliknij „Dodaj wpłatę”, aby zarejestrować ratę lub nadpłatę.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-[#140e0b] border-b border-[#2e231c] text-[#9e8f82] font-mono uppercase text-[10px]">
                  <tr>
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-4">Typ operacji</th>
                    <th className="py-2.5 px-4">Rata bankowa</th>
                    <th className="py-2.5 px-4 text-[#7ec29a]">Nadpłata kapitału</th>
                    <th className="py-2.5 px-4">Łącznie</th>
                    <th className="py-2.5 px-4">Uwagi</th>
                    <th className="py-2.5 px-4 text-right">Akcje</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2e231c]/60">
                  {payments.map((p) => {
                    const total = (p.regularInstallment || 0) + (p.overpayment || 0);
                    const isOverpaymentOnly = (p.regularInstallment || 0) === 0 && (p.overpayment || 0) > 0;
                    const isRegularOnly = (p.regularInstallment || 0) > 0 && (p.overpayment || 0) === 0;

                    return (
                      <tr key={p.id} className="hover:bg-[#1a1410]/50 transition-colors">
                        <td className="py-2.5 px-4 font-mono text-[#f5ede4]">
                          {p.date}
                        </td>
                        <td className="py-2.5 px-4">
                          {isOverpaymentOnly ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/30">
                              Spłata kapitału
                            </span>
                          ) : isRegularOnly ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[#d99b5a]/15 text-[#f1c38e] border border-[#d99b5a]/30">
                              Spłata raty
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[#f5ede4]/15 text-[#f5ede4] border border-[#f5ede4]/30">
                              Rata + Nadpłata
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-[#c4b5a5] font-mono">
                          {p.regularInstallment && p.regularInstallment > 0 ? (
                            <span className="privacy-mask">
                              {p.regularInstallment.toLocaleString('pl-PL', { minimumFractionDigits: 2 })} zł
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-[#7ec29a] font-mono">
                          {p.overpayment && p.overpayment > 0 ? (
                            <span className="privacy-mask">
                              +{p.overpayment.toLocaleString('pl-PL', { minimumFractionDigits: 2 })} zł
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-[#f5ede4] font-mono">
                          <span className="privacy-mask">
                            {total.toLocaleString('pl-PL', { minimumFractionDigits: 2 })} zł
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-[#9e8f82] max-w-xs truncate">
                          {p.notes || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            onClick={() => handleDeletePayment(p.id)}
                            className="p-1 rounded-lg text-[#9e8f82] hover:text-[#f87171] hover:bg-[#2a1310] transition-colors"
                            title="Usuń wpis"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* MODAL: DODAJ NOWĄ WPŁATĘ */}
      {isAddPaymentOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-md glass-panel rounded-3xl p-6 border border-[#3d2c20] shadow-2xl relative">
            <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-2xl bg-[#d99b5a]/15 border border-[#d99b5a]/30 flex items-center justify-center text-[#d99b5a]">
                  <Plus className="w-4 h-4" />
                </div>
                <h3 className="text-base font-light text-[#f5ede4]">
                  Zarejestruj nadpłatę kredytu
                </h3>
              </div>
              <button onClick={() => setIsAddPaymentOpen(false)} className="text-[#9e8f82] hover:text-[#f5ede4]">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddPayment} className="space-y-4 pt-4">
              <div className="p-3 rounded-2xl bg-[#1c140e] border border-[#7ec29a]/30 text-[11px] text-[#c4b5a5] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7ec29a] flex-shrink-0 mt-0.5" />
                <span>
                  Rata Pekao (<strong>{config.regularInstallment.toLocaleString('pl-PL')} zł</strong>) księguje się automatycznie w każdy ostatni dzień roboczy miesiąca. Wpisujesz tutaj wyłącznie swoje nadpłaty.
                </span>
              </div>
              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                  Data wpłaty *
                </label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  required
                />
                {(() => {
                  const billingYm = getOverpaymentBillingMonth(paymentDate);
                  if (paymentDate && billingYm && billingYm !== paymentDate.slice(0, 7)) {
                    const [by, bm] = billingYm.split('-').map(Number);
                    const prevMonthLabel = by && bm ? `${POLISH_MONTHS[bm - 1]} ${by}` : billingYm;
                    return (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-xl bg-[#251b14] border border-[#d99b5a]/35 text-[10px] font-mono text-[#f1c38e]">
                        Wpłata z początku miesiąca (dni 1–5) — w kosztach wpadnie do <strong>{prevMonthLabel}</strong>.
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#7ec29a]">
                    Kwota nadpłaty kapitału (zł) *
                  </label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setPaymentOverpayment(String(baseTarget))}
                      className="px-2 py-0.5 rounded-lg bg-[#251b14] hover:bg-[#342419] text-[#f1c38e] text-[10px] font-mono border border-[#d99b5a]/30 transition-all"
                      title="Wstaw kwotę bazową"
                    >
                      Baza: {baseTarget.toLocaleString('pl-PL')} zł
                    </button>
                    {pacingStats.isBelowBase && (
                      <button
                        type="button"
                        onClick={() => setPaymentOverpayment(String(pacingStats.catchUpOverpayment))}
                        className="px-2 py-0.5 rounded-lg bg-[#2a1714] hover:bg-[#3d1e19] text-[#f87171] text-[10px] font-mono border border-[#e07a68]/50 transition-all font-semibold"
                        title="Kwota wyrównująca do powrotu na tory"
                      >
                        Wyrównanie: {pacingStats.catchUpOverpayment.toLocaleString('pl-PL')} zł
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={paymentOverpayment}
                  onChange={(e) => setPaymentOverpayment(e.target.value)}
                  placeholder="Wpisz kwotę nadpłaty (np. 4645)"
                  className="w-full bg-[#120e0a] border border-[#7ec29a]/40 focus:border-[#7ec29a] rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[#f5ede4] outline-none"
                  required
                  autoFocus
                />
              </div>

              {/* Dynamiczny podgląd oszczędności i skrócenia czasu w czasie rzeczywistym */}
              {liveSavingsPreview && previewOverpaymentNum > 0 && (
                <div className="p-3.5 rounded-2xl bg-[#162118] border border-[#7ec29a]/40 text-xs font-mono text-[#9ee2b9] space-y-2 shadow-inner animate-in fade-in duration-150">
                  <div className="flex items-center justify-between">
                    <span className="text-[#c4b5a5]">Zaoszczędzone odsetki z tej wpłaty:</span>
                    <strong className="text-sm font-semibold text-[#7ec29a]">
                      + ~{liveSavingsPreview.savedInterestFromPayment.toLocaleString('pl-PL')} zł
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#c4b5a5]">Skrócenie okresu kredytu:</span>
                    <strong className="text-sm font-semibold text-[#7ec29a]">
                      o {liveSavingsPreview.monthsShortenedText}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#9e8f82]">
                    <span>Nowy kapitał do spłaty:</span>
                    <span className="text-[#f5ede4] font-medium">
                      {liveSavingsPreview.newBalance.toLocaleString('pl-PL', { minimumFractionDigits: 2 })} zł
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#9e8f82]">
                    <span>Termin spłaty w Twoim planie:</span>
                    <span className="text-[#f5ede4] font-medium">
                      {liveSavingsPreview.payoffDateFormatted} ({liveSavingsPreview.totalShortenedFormatted})
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#9e8f82]">
                    <span>Łącznie zaoszczędzisz w całym okresie:</span>
                    <span className="text-[#7ec29a]">
                      ~{liveSavingsPreview.totalSavedProjected.toLocaleString('pl-PL')} zł
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#2e231c]">
                <button
                  type="button"
                  onClick={() => setIsAddPaymentOpen(false)}
                  className="px-4 py-2 text-xs text-[#9e8f82] hover:text-[#f5ede4]"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#d99b5a] hover:bg-[#e6ab6e] text-[#120e0a] font-semibold text-xs rounded-xl shadow-lg transition-all active:scale-95"
                >
                  Zapisz nadpłatę
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: PARAMETRY KREDYTU */}
      {isEditConfigOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-lg glass-panel rounded-3xl p-6 border border-[#3d2c20] shadow-2xl relative">
            <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-2xl bg-[#d99b5a]/15 border border-[#d99b5a]/30 flex items-center justify-center text-[#d99b5a]">
                  <Settings className="w-4 h-4" />
                </div>
                <h3 className="text-base font-light text-[#f5ede4]">
                  Parametry Kredytu Hipotecznego
                </h3>
              </div>
              <button onClick={() => setIsEditConfigOpen(false)} className="text-[#9e8f82] hover:text-[#f5ede4]">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-4 pt-4">
              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                  Nazwa kredytu
                </label>
                <input
                  type="text"
                  value={tempConfig.loanName}
                  onChange={(e) => setTempConfig({ ...tempConfig, loanName: e.target.value })}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                    Kapitał początkowy (zł)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={tempConfig.originalAmount}
                    onChange={(e) => setTempConfig({ ...tempConfig, originalAmount: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                    Aktualny kapitał pozostały (zł)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={tempConfig.currentRemainingCapital || 0}
                    onChange={(e) => setTempConfig({ ...tempConfig, currentRemainingCapital: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                    Rata banku (zł)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={tempConfig.regularInstallment}
                    onChange={(e) => setTempConfig({ ...tempConfig, regularInstallment: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                    Oprocentowanie roczne (%)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={tempConfig.interestRate}
                    onChange={(e) => setTempConfig({ ...tempConfig, interestRate: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-[#d99b5a] mb-1">
                  Bazowy cel nadpłaty (zł / miesiąc)
                </label>
                <input
                  type="number"
                  step="1"
                  value={tempConfig.targetMonthlyOverpayment || 0}
                  onChange={(e) => setTempConfig({ ...tempConfig, targetMonthlyOverpayment: parseFloat(e.target.value) || 0 })}
                  className="w-full bg-[#120e0a] border border-[#d99b5a]/40 focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none font-mono"
                  placeholder="np. 4670"
                  required
                />
                <span className="text-[10px] text-[#7a6b5e] block mt-0.5">
                  Twój stały pułap, z którym aplikacja automatycznie porównuje średnią z historii i wylicza dopłatę powrotną na tory
                </span>
              </div>

              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-[#9e8f82] mb-1">
                  Numer rachunku Pekao do nadpłat
                </label>
                <input
                  type="text"
                  value={tempConfig.accountNumber || ''}
                  onChange={(e) => setTempConfig({ ...tempConfig, accountNumber: e.target.value })}
                  className="w-full bg-[#120e0a] border border-[#382b20] focus:border-[#d99b5a] rounded-xl px-3 py-2 text-xs text-[#f5ede4] outline-none font-mono"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#2e231c]">
                <button
                  type="button"
                  onClick={() => setIsEditConfigOpen(false)}
                  className="px-4 py-2 text-xs text-[#9e8f82] hover:text-[#f5ede4]"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#d99b5a] hover:bg-[#e6ab6e] text-[#120e0a] font-semibold text-xs rounded-xl shadow-lg transition-all active:scale-95"
                >
                  Zapisz parametry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
