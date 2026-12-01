import type {
  MortgageConfig,
  MortgagePaymentRecord,
  MonthlyBillsData,
} from '../types';
import {
  getStoredMortgagePayments,
  saveStoredMortgagePayments,
  getStoredMortgageConfig,
  saveStoredMortgageConfig,
  DEFAULT_MORTGAGE_CONFIG,
  getOverpaymentBillingMonth,
} from './mortgage';
import {
  getStoredMonthlyBills,
  saveStoredMonthlyBills,
} from '../data/fixedBills';
import { supabase } from './supabase';

export const MORTGAGE_OVERPAYMENT_BILL_ID = 'mortgage_overpayment';

/**
 * Synchronizacja: Sekcja Kredyt -> Moje Sprawy
 * Po dodaniu lub usunięciu nadpłaty w sekcji Kredyt,
 * automatycznie aktualizuje kwotę i status 'opłacone' w rachunku 'mortgage_overpayment'
 * dla danego miesiąca w zakładce Moje Sprawy.
 */
export function syncMortgagePaymentsToMonthlyBills(
  payments: MortgagePaymentRecord[],
  existingMonthlyBills?: MonthlyBillsData
): MonthlyBillsData {
  const bills: MonthlyBillsData = existingMonthlyBills
    ? { ...existingMonthlyBills }
    : getStoredMonthlyBills();

  // Grupujemy nadpłaty według miesięcy rozliczeniowych (dni 1–5 należą do poprzedniego miesiąca)
  const monthlyOverpaymentMap = new Map<string, { total: number; latestDate: string }>();

  for (const p of payments) {
    if (p.overpayment && p.overpayment > 0) {
      const ym = getOverpaymentBillingMonth(p.date);
      const cur = monthlyOverpaymentMap.get(ym) || { total: 0, latestDate: p.date };
      cur.total = Math.round((cur.total + p.overpayment) * 100) / 100;
      if (p.date > cur.latestDate) cur.latestDate = p.date;
      monthlyOverpaymentMap.set(ym, cur);
    }
  }

  let hasChanges = false;

  // 1. Uzupełniamy / aktualizujemy wpisy dla miesięcy, które mają nadpłatę w kredycie
  for (const [ym, { total, latestDate }] of monthlyOverpaymentMap.entries()) {
    const curMonth = bills[ym] || {};
    const existingEntry = curMonth[MORTGAGE_OVERPAYMENT_BILL_ID];

    if (
      !existingEntry ||
      existingEntry.amount !== total ||
      existingEntry.paid !== true
    ) {
      hasChanges = true;
      bills[ym] = {
        ...curMonth,
        [MORTGAGE_OVERPAYMENT_BILL_ID]: {
          amount: total,
          paid: true,
          paidAt: existingEntry?.paidAt || latestDate,
          notes: 'Nadpłata kapitału kredytu (zsynchronizowano z sekcji Kredyt)',
        },
      };
    }
  }

  // 2. Jeśli w rachunkach jest wpis oznaczony jako synchronizowany z kredytu, ale w kredycie nie ma już nadpłaty w tym miesiącu (np. po usunięciu wpisu)
  for (const ym of Object.keys(bills)) {
    if (!monthlyOverpaymentMap.has(ym)) {
      const entry = bills[ym]?.[MORTGAGE_OVERPAYMENT_BILL_ID];
      if (entry && (entry.notes?.includes('sekcji Kredyt') || entry.notes?.includes('Kredyt'))) {
        if (entry.amount > 0 || entry.paid) {
          hasChanges = true;
          bills[ym] = {
            ...bills[ym],
            [MORTGAGE_OVERPAYMENT_BILL_ID]: {
              ...entry,
              amount: 0,
              paid: false,
              notes: 'Brak nadpłaty w kredycie (usunięto)',
            },
          };
        }
      }
    }
  }

  if (hasChanges) {
    saveStoredMonthlyBills(bills);
    if (supabase) {
      Promise.resolve(
        supabase
          .from('taskhub_state')
          .upsert(
            {
              key: 'monthly_bills',
              data: bills,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'key' }
          )
      ).catch(() => {});
    }
  }

  return bills;
}

/**
 * Synchronizacja: Moje Sprawy -> Sekcja Kredyt
 * Gdy użytkownik w zakładce Moje Sprawy wpisze kwotę nadpłaty lub zaznaczy opłacenie,
 * automatycznie tworzy lub aktualizuje wpis nadpłaty w sekcji Kredyt,
 * przeliczając pozostały kapitał kredytu oraz zaoszczędzone odsetki.
 */
export function syncMonthlyBillToMortgagePayment(
  monthKey: string, // YYYY-MM
  billEntry: { amount?: number; paid?: boolean; paidAt?: string; notes?: string },
  currentPaymentsParam?: MortgagePaymentRecord[],
  currentConfigParam?: MortgageConfig
): {
  payments: MortgagePaymentRecord[];
  config: MortgageConfig;
  changed: boolean;
} {
  const payments = currentPaymentsParam
    ? [...currentPaymentsParam]
    : [...getStoredMortgagePayments()];
  const config = currentConfigParam
    ? { ...currentConfigParam }
    : { ...getStoredMortgageConfig() };

  // Sprawdzamy czy dany rachunek jest traktowany jako opłacony z konkretną kwotą
  const isPaid = billEntry.paid !== false;
  const newAmount = typeof billEntry.amount === 'number' ? Math.max(0, billEntry.amount) : 0;
  const targetOverpayment = isPaid ? newAmount : 0;

  // Szukamy istniejącego wpisu z nadpłatą dla danego miesiąca rozliczeniowego
  const existingIdx = payments.findIndex((p) => {
    const ym = getOverpaymentBillingMonth(p.date);
    return ym === monthKey && ((p.overpayment || 0) > 0 || p.id.includes(monthKey));
  });

  const oldOverpayment = existingIdx >= 0 ? payments[existingIdx].overpayment || 0 : 0;
  const diff = Math.round((targetOverpayment - oldOverpayment) * 100) / 100;

  if (diff === 0 && existingIdx >= 0 && targetOverpayment > 0) {
    // Brak zmiany kwotowej
    return { payments, config, changed: false };
  }

  let changed = false;

  // 1. Aktualizacja kapitału kredytu o różnicę w nadpłacie
  if (diff !== 0) {
    changed = true;
    const currentCapital = config.currentRemainingCapital ?? DEFAULT_MORTGAGE_CONFIG.currentRemainingCapital ?? 563761.20;
    const updatedCapital = Math.max(0, Math.round((currentCapital - diff) * 100) / 100);
    config.currentRemainingCapital = updatedCapital;
    saveStoredMortgageConfig(config);
  }

  // 2. Aktualizacja wpisu w historii płatności kredytu
  if (targetOverpayment > 0) {
    changed = true;
    if (existingIdx >= 0) {
      // Aktualizujemy istniejący wpis
      payments[existingIdx] = {
        ...payments[existingIdx],
        overpayment: targetOverpayment,
        totalPaid: Math.round(((payments[existingIdx].regularInstallment || 0) + targetOverpayment) * 100) / 100,
        notes: payments[existingIdx].notes || 'Spłata kapitału (nadpłata z Moich Spraw)',
      };
      if (billEntry.paidAt) {
        payments[existingIdx].date = billEntry.paidAt.split('T')[0];
      }
    } else {
      // Tworzymy nowy wpis nadpłaty w historii kredytu
      const today = new Date().toISOString().split('T')[0];
      const [mkYear, mkMonth] = monthKey.split('-').map(Number);
      const lastDayOfMonthKey = new Date(mkYear, mkMonth, 0).getDate();
      const candidateDate = billEntry.paidAt
        ? billEntry.paidAt.split('T')[0]
        : today;
      const recordDate =
        getOverpaymentBillingMonth(candidateDate) === monthKey
          ? candidateDate
          : `${monthKey}-${String(lastDayOfMonthKey).padStart(2, '0')}`;

      const newRecord: MortgagePaymentRecord = {
        id: `pekao-overpayment-${monthKey}-${Date.now()}`,
        date: recordDate,
        regularInstallment: 0,
        overpayment: targetOverpayment,
        totalPaid: targetOverpayment,
        notes: 'Spłata kapitału (nadpłata z Moich Spraw)',
        createdAt: new Date().toISOString(),
      };
      payments.push(newRecord);
    }
  } else if (existingIdx >= 0) {
    // Nadpłata została wyzerowana lub oznaczona jako nieopłacona
    changed = true;
    if ((payments[existingIdx].regularInstallment || 0) > 0) {
      // Zachowujemy ratę regularną, ale zerujemy nadpłatę
      payments[existingIdx] = {
        ...payments[existingIdx],
        overpayment: 0,
        totalPaid: payments[existingIdx].regularInstallment,
      };
    } else {
      // Usuwamy wpis samej nadpłaty
      payments.splice(existingIdx, 1);
    }
  }

  if (changed) {
    payments.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    saveStoredMortgagePayments(payments);
  }

  return { payments, config, changed };
}

/**
 * Automatyczna wstępna synchronizacja przy starcie aplikacji.
 * Sprawdza czy dotychczasowe wpłaty w Kredycie są odzwierciedlone w Moich Sprawach.
 */
export function autoAlignMortgageAndBillsOnLoad(
  currentBills: MonthlyBillsData,
  currentPayments: MortgagePaymentRecord[]
): {
  bills: MonthlyBillsData;
  hasChanges: boolean;
} {
  const updatedBills = syncMortgagePaymentsToMonthlyBills(currentPayments, currentBills);
  const hasChanges = JSON.stringify(updatedBills) !== JSON.stringify(currentBills);
  return { bills: updatedBills, hasChanges };
}
