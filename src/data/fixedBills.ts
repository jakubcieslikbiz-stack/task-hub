import type { FixedBillItem, MonthlyBillsData, MonthlyBillEntry } from '../types';

export const STORAGE_KEY_FIXED_BILLS = 'taskhub_personal_fixed_bills';
export const STORAGE_KEY_MONTHLY_BILLS = 'taskhub_personal_monthly_bills';

export const DEFAULT_FIXED_BILLS: FixedBillItem[] = [
  {
    id: 'rent',
    title: 'Czynsz',
    dueDayDescription: 'Zawsze do 10. każdego miesiąca',
    reminderDayDescription: 'Przypomnienie: 8. każdego miesiąca',
    dueDay: 10,
    reminderDay: 8,
    category: 'home',
    iconName: 'Home',
    defaultAmount: 750,
    notes: 'Opłata za mieszkanie / lokal (stała kwota 750 zł)',
  },
  {
    id: 'electricity',
    title: 'Prąd',
    dueDayDescription: 'Zawsze do 25. każdego miesiąca',
    reminderDayDescription: 'Przypomnienie: 23. każdego miesiąca',
    dueDay: 25,
    reminderDay: 23,
    category: 'utilities',
    iconName: 'Zap',
  },
  {
    id: 'accounting',
    title: 'Księgowość',
    dueDayDescription: 'Zawsze do 10. każdego miesiąca',
    reminderDayDescription: 'Przypomnienie: 9. każdego miesiąca',
    dueDay: 10,
    reminderDay: 9,
    category: 'business',
    iconName: 'Receipt',
    defaultAmount: 343.17,
    notes: 'Faktura za biuro rachunkowe JC Studio (stała kwota 343,17 zł)',
  },
  {
    id: 'mortgage_installment',
    title: 'Rata kredytu',
    dueDayDescription: 'Ostatni dzień roboczy każdego miesiąca',
    reminderDayDescription: 'Pobierana automatycznie (Bank Pekao)',
    dueDay: -1, // ostatni dzień miesiąca
    reminderDay: -1, // ostatni dzień miesiąca
    category: 'finance',
    iconName: 'Landmark',
    defaultAmount: 3759.64,
    notes: 'Stała rata kredytu hipotecznego Pekao (3 759,64 zł)',
  },
  {
    id: 'mortgage_overpayment',
    title: 'Dyspozycja',
    dueDayDescription: 'W ostatni dzień każdego miesiąca',
    reminderDayDescription: 'Przypomnienie: W ostatni dzień miesiąca',
    dueDay: -1, // ostatni dzień miesiąca
    reminderDay: -1, // ostatni dzień miesiąca
    category: 'finance',
    iconName: 'TrendingDown',
  },
  {
    id: 'taxes_zus',
    title: 'Podatki i ZUS',
    dueDayDescription: 'Zazwyczaj do 20. każdego miesiąca',
    reminderDayDescription: 'Przypomnienie: 18. każdego miesiąca',
    dueDay: 20,
    reminderDay: 18,
    category: 'business',
    iconName: 'Landmark',
  },
];

/**
 * Oblicza dni dla danego rachunku w konkretnym miesiącu i roku
 */
export function getBillDaysInfo(bill: FixedBillItem, year: number, monthIndex: number) {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const actualDueDay = bill.dueDay === -1 ? daysInMonth : Math.min(bill.dueDay, daysInMonth);
  const actualReminderDay = bill.reminderDay === -1 ? daysInMonth : Math.min(bill.reminderDay, daysInMonth);
  return { daysInMonth, actualDueDay, actualReminderDay };
}

/**
 * Zwraca status płatności rachunku dla wybranego miesiąca
 */
export type BillPaymentStatus = 'paid' | 'reminder_active' | 'overdue' | 'upcoming';

export function getBillStatus(
  bill: FixedBillItem,
  record: MonthlyBillEntry | undefined,
  year: number,
  monthIndex: number
): {
  status: BillPaymentStatus;
  badgeText: string;
  badgeStyle: 'paid' | 'active' | 'overdue' | 'upcoming';
  daysLeft?: number;
} {
  if (record?.paid) {
    const paidAtFormatted = record.paidAt
      ? new Date(record.paidAt).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' })
      : '';
    return {
      status: 'paid',
      badgeText: paidAtFormatted ? `Opłacone (${paidAtFormatted})` : 'Opłacone',
      badgeStyle: 'paid',
    };
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDay = now.getDate();

  const isCurrentMonth = year === currentYear && monthIndex === currentMonth;
  const isPastMonth = year < currentYear || (year === currentYear && monthIndex < currentMonth);

  const { actualDueDay, actualReminderDay } = getBillDaysInfo(bill, year, monthIndex);

  if (isPastMonth) {
    return {
      status: 'overdue',
      badgeText: `Zaległe (termin: ${actualDueDay}.)`,
      badgeStyle: 'overdue',
    };
  }

  if (isCurrentMonth) {
    if (currentDay > actualDueDay) {
      const daysOver = currentDay - actualDueDay;
      return {
        status: 'overdue',
        badgeText: `Po terminie ${daysOver > 1 ? `o ${daysOver} dni` : 'o 1 dzień'}!`,
        badgeStyle: 'overdue',
      };
    }
    if (currentDay >= actualReminderDay) {
      return {
        status: 'reminder_active',
        badgeText: `Czas opłacić! (przypomnienie z ${actualReminderDay}.)`,
        badgeStyle: 'active',
      };
    }
    const daysUntilReminder = actualReminderDay - currentDay;
    return {
      status: 'upcoming',
      badgeText: `Przypomnienie za ${daysUntilReminder} dni (${actualReminderDay}.)`,
      badgeStyle: 'upcoming',
      daysLeft: daysUntilReminder,
    };
  }

  // Future month
  return {
    status: 'upcoming',
    badgeText: `Termin: ${actualDueDay}. dnia`,
    badgeStyle: 'upcoming',
  };
}

/**
 * Uzupełnia zapisane definicje opłat stałych o domyślne stałe kwoty (Czynsz, Księgowość, Rata kredytu),
 * pilnuje, by opłaty zmienne (Prąd, Podatki i ZUS, Dyspozycja) startowały w nowym miesiącu bez kwoty,
 * oraz migruje termin opłaty za Prąd na 25. dzień miesiąca.
 */
const VARIABLE_BILL_IDS = new Set(['electricity', 'taxes_zus', 'mortgage_overpayment']);

export function normalizeFixedBills(bills: FixedBillItem[]): FixedBillItem[] {
  const normalized = bills.map((bill) => {
    const def = DEFAULT_FIXED_BILLS.find((d) => d.id === bill.id);
    let next = bill;

    if (def?.defaultAmount && next.defaultAmount === undefined) {
      next = {
        ...next,
        defaultAmount: def.defaultAmount,
        notes: next.notes || def.notes,
      };
    }

    // Opłaty zmienne nie powinny mieć stałej kwoty defaultAmount, by w nowym miesiącu pokazywały „wpisz kwotę”
    if (VARIABLE_BILL_IDS.has(next.id) && next.defaultAmount !== undefined) {
      const { defaultAmount: _removed, ...rest } = next;
      next = rest;
    }

    // Migracja starego terminu Prądu (-1 / koniec miesiąca) na 25. dzień miesiąca
    if (next.id === 'electricity' && next.dueDay === -1 && def) {
      next = {
        ...next,
        dueDay: def.dueDay,
        dueDayDescription: def.dueDayDescription,
        reminderDay: def.reminderDay,
        reminderDayDescription: def.reminderDayDescription,
      };
    }

    return next;
  });

  // Upewnij się, że karta "Rata kredytu" istnieje również u użytkowników ze starszą listą w pamięci/chmurze
  const installmentDef = DEFAULT_FIXED_BILLS.find((d) => d.id === 'mortgage_installment');
  if (installmentDef && !normalized.some((b) => b.id === 'mortgage_installment')) {
    const overpaymentIdx = normalized.findIndex((b) => b.id === 'mortgage_overpayment');
    if (overpaymentIdx >= 0) {
      normalized.splice(overpaymentIdx, 0, installmentDef);
    } else {
      normalized.push(installmentDef);
    }
  }

  return normalized;
}

/**
 * Zwraca efektywną kwotę rachunku w danym miesiącu:
 * jeśli wpis dla tego miesiąca istnieje, używa zapisanej kwoty, w przeciwnym razie stałej kwoty defaultAmount.
 */
export function getEffectiveBillAmount(
  bill: FixedBillItem,
  entry?: MonthlyBillEntry
): number {
  if (entry && typeof entry.amount === 'number' && !isNaN(entry.amount)) {
    return entry.amount;
  }
  return bill.defaultAmount ?? 0;
}

/**
 * Tworzy początkowe wpisy dla nowego miesiąca ze stałymi kwotami (np. Księgowość 343,17 zł jako nieopłacona).
 */
export function buildDefaultMonthBills(
  bills: FixedBillItem[]
): Record<string, MonthlyBillEntry> {
  const result: Record<string, MonthlyBillEntry> = {};
  bills.forEach((bill) => {
    if (bill.defaultAmount && bill.defaultAmount > 0) {
      result[bill.id] = {
        amount: bill.defaultAmount,
        paid: false,
      };
    }
  });
  return result;
}

/**
 * Oblicza łączną sumę i liczbę uzupełnionych opłat stałych dla danego miesiąca,
 * uwzględniając stałe kwoty (defaultAmount) nawet przed ręcznym otwarciem miesiąca.
 */
export function calculateMonthlyBillsSummary(
  bills: FixedBillItem[],
  monthEntries?: Record<string, MonthlyBillEntry>
): { total: number; filledCount: number } {
  const entries = monthEntries || {};
  let sum = 0;
  let filledCount = 0;
  const seenIds = new Set<string>();

  bills.forEach((bill) => {
    seenIds.add(bill.id);
    const amount = getEffectiveBillAmount(bill, entries[bill.id]);
    if (amount > 0) {
      sum += amount;
      filledCount++;
    }
  });

  // Uwzględnij ewentualne dodatkowe wpisy zapisane w danym miesiącu spoza aktualnej listy
  Object.entries(entries).forEach(([id, entry]) => {
    if (!seenIds.has(id)) {
      const amount = Number(entry?.amount) || 0;
      if (amount > 0) {
        sum += amount;
        filledCount++;
      }
    }
  });

  return {
    total: Math.round(sum * 100) / 100,
    filledCount,
  };
}

/**
 * Storage helpers
 */
export function getStoredFixedBills(): FixedBillItem[] {
  if (typeof window === 'undefined') return DEFAULT_FIXED_BILLS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_FIXED_BILLS);
    if (!raw) return DEFAULT_FIXED_BILLS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const normalized = normalizeFixedBills(parsed);
      if (JSON.stringify(normalized) !== JSON.stringify(parsed)) {
        saveStoredFixedBills(normalized);
      }
      return normalized;
    }
  } catch {}
  return DEFAULT_FIXED_BILLS;
}

export function saveStoredFixedBills(bills: FixedBillItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_FIXED_BILLS, JSON.stringify(bills));
  } catch {}
}

export function getStoredMonthlyBills(): MonthlyBillsData {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MONTHLY_BILLS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) return parsed;
  } catch {}
  return {};
}

export function saveStoredMonthlyBills(data: MonthlyBillsData): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_MONTHLY_BILLS, JSON.stringify(data));
  } catch {}
}
