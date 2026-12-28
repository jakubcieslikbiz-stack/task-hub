// Shared internal helper (not exposed as a public Vercel route under api/_lib/)
// Pure, idempotent monthly close engine for TaskHub (used by both automated Vercel Cron and manual admin close).

export const POLISH_MONTH_NAMES = [
  'Styczeń',
  'Luty',
  'Marzec',
  'Kwiecień',
  'Maj',
  'Czerwiec',
  'Lipiec',
  'Sierpień',
  'Wrzesień',
  'Październik',
  'Listopad',
  'Grudzień',
];

export const DEFAULT_FIXED_BILLS_SERVER = [
  { id: 'rent', title: 'Czynsz', defaultAmount: 750 },
  { id: 'electricity', title: 'Prąd' },
  { id: 'accounting', title: 'Księgowość', defaultAmount: 343.17 },
  { id: 'mortgage_installment', title: 'Rata kredytu', defaultAmount: 3759.64 },
  { id: 'mortgage_overpayment', title: 'Dyspozycja' },
  { id: 'taxes_zus', title: 'Podatki i ZUS' },
];

const VARIABLE_BILL_IDS_SERVER = new Set(['electricity', 'taxes_zus', 'mortgage_overpayment']);

export function normalizeFixedBillsServer(fixedBills, mortgageConfig = null) {
  const raw = Array.isArray(fixedBills) && fixedBills.length > 0
    ? fixedBills
    : DEFAULT_FIXED_BILLS_SERVER;

  const normalized = raw
    .filter((b) => b && b.id)
    .map((bill) => {
      const def = DEFAULT_FIXED_BILLS_SERVER.find((d) => d.id === bill.id);
      const copy = { ...bill };
      if (VARIABLE_BILL_IDS_SERVER.has(copy.id)) {
        delete copy.defaultAmount;
        return copy;
      }
      if (def && typeof def.defaultAmount === 'number' && copy.defaultAmount === undefined) {
        copy.defaultAmount = def.defaultAmount;
      }
      return copy;
    });

  const installmentDef = DEFAULT_FIXED_BILLS_SERVER.find((d) => d.id === 'mortgage_installment');
  if (installmentDef && !normalized.some((b) => b.id === 'mortgage_installment')) {
    normalized.push({ ...installmentDef });
  }

  const regularInstallment = Number(mortgageConfig?.regularInstallment);
  if (Number.isFinite(regularInstallment) && regularInstallment > 0) {
    const inst = normalized.find((b) => b.id === 'mortgage_installment');
    if (inst) {
      inst.defaultAmount = Math.round(regularInstallment * 100) / 100;
    }
  }

  return normalized;
}

export const CLOSED_MONTHS_KEY = 'closed_months';
export const MONTHLY_REPORTS_KEY = 'monthly_reports';

/**
 * Extracts exact wall-clock components in Europe/Warsaw (handling CET UTC+1 and CEST UTC+2 automatically).
 */
export function getWarsawClock(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }

  const year = map.year;
  const month = map.month; // 1-12
  const day = map.day;
  const hour = map.hour;
  const minute = map.minute;
  const second = map.second;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  // Compute exact UTC offset in minutes for Europe/Warsaw at this instant (CET = +60, CEST = +120)
  const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetMinutes = Math.round((asUtcMs - d.getTime()) / 60000);
  const tzName = offsetMinutes >= 120 ? 'CEST' : 'CET';

  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const isoLocal = `${ym}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    daysInMonth,
    offsetMinutes,
    tzName,
    ym,
    isoLocal,
  };
}

/**
 * Determines which month should be closed by the automated cron at `date`.
 * - Normal trigger: last day of month in Europe/Warsaw during hour 23 (23:00–23:59 Warsaw -> scheduled at 23:59).
 * - Post-midnight catch-up: 1st day of month between 00:00 and 02:59 Warsaw (in case Vercel Hobby delayed 22:59/21:59 UTC slightly past midnight).
 * - Any other day/time (e.g. 28th–30th of a 31-day month or Feb 28 in a leap year): skipped safely.
 */
export function resolveCronTargetMonth(date = new Date()) {
  const warsaw = getWarsawClock(date);

  if (warsaw.day === warsaw.daysInMonth && warsaw.hour === 23) {
    return {
      shouldRun: true,
      window: 'month_end_23xx',
      year: warsaw.year,
      month: warsaw.month,
      ym: warsaw.ym,
      warsaw,
    };
  }

  if (warsaw.day === 1 && warsaw.hour < 3) {
    let prevYear = warsaw.year;
    let prevMonth = warsaw.month - 1;
    if (prevMonth === 0) {
      prevMonth = 12;
      prevYear -= 1;
    }
    const prevYm = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
    return {
      shouldRun: true,
      window: 'post_midnight_catchup',
      year: prevYear,
      month: prevMonth,
      ym: prevYm,
      warsaw,
    };
  }

  return {
    shouldRun: false,
    reason: 'not_month_end_window',
    warsaw,
  };
}

function getEffectiveBillAmountServer(bill, entry) {
  if (entry && typeof entry.amount === 'number' && !Number.isNaN(entry.amount)) {
    return entry.amount;
  }
  return typeof bill?.defaultAmount === 'number' ? bill.defaultAmount : 0;
}

export function calculateMonthlyBillsTotalServer(fixedBills, monthEntries, mortgageConfig = null) {
  const bills = normalizeFixedBillsServer(fixedBills, mortgageConfig);
  const entries = monthEntries && typeof monthEntries === 'object' ? monthEntries : {};
  let sum = 0;
  const seenIds = new Set();

  for (const bill of bills) {
    if (!bill?.id) continue;
    seenIds.add(bill.id);
    const amount = getEffectiveBillAmountServer(bill, entries[bill.id]);
    if (amount > 0) sum += amount;
  }

  for (const [id, entry] of Object.entries(entries)) {
    if (!seenIds.has(id)) {
      const amount = Number(entry?.amount) || 0;
      if (amount > 0) sum += amount;
    }
  }

  return Math.round(sum * 100) / 100;
}

export function buildDefaultMonthBillsServer(fixedBills, existingNextMonthEntries, nowIso, mortgageConfig = null) {
  const bills = normalizeFixedBillsServer(fixedBills, mortgageConfig);
  const existing = existingNextMonthEntries && typeof existingNextMonthEntries === 'object'
    ? existingNextMonthEntries
    : {};
  const result = { ...existing };

  for (const bill of bills) {
    if (!bill?.id) continue;
    // Tylko opłaty stałe (z defaultAmount > 0) są wstępnie uzupełniane na nowy miesiąc jako nieopłacone.
    // Opłaty zmienne (Prąd, Podatki i ZUS, Dyspozycja) pozostają puste, by w UI pokazywać „wpisz kwotę”.
    if (
      !VARIABLE_BILL_IDS_SERVER.has(bill.id) &&
      typeof bill.defaultAmount === 'number' &&
      bill.defaultAmount > 0 &&
      !result[bill.id]
    ) {
      result[bill.id] = {
        amount: bill.defaultAmount,
        paid: false,
        updatedAt: nowIso,
      };
    }
  }
  return result;
}

function toWarsawDateStr(isoOrDate) {
  try {
    const d = new Date(isoOrDate);
    if (Number.isNaN(d.getTime())) return '';
    const w = getWarsawClock(d);
    return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

export function getTaskMonthlyDateServer(t) {
  if ((t.status === 'paid' || t.isPaid) && t.completedAt) {
    const s = toWarsawDateStr(t.completedAt);
    if (s) return s;
  }
  if (t.dueDate) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(t.dueDate)) return t.dueDate;
    const s = toWarsawDateStr(t.dueDate);
    if (s) return s;
  }
  if (t.completedAt) {
    const s = toWarsawDateStr(t.completedAt);
    if (s) return s;
  }
  if (t.startDate) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(t.startDate)) return t.startDate;
    const s = toWarsawDateStr(t.startDate);
    if (s) return s;
  }
  if (t.createdAt) {
    const s = toWarsawDateStr(t.createdAt);
    if (s) return s;
    if (typeof t.createdAt === 'string' && t.createdAt.length >= 10) return t.createdAt.slice(0, 10);
  }
  return '';
}

function isFinishedCommercialTask(t) {
  // Strictly: only tasks actually marked as done/paid are closed & archived.
  // Active tasks (todo, in_progress, waiting_for_feedback) are NEVER closed or removed, even if paid early.
  return t.status === 'done' || t.status === 'paid';
}

function getTaskOriginYm(t) {
  const dueYm = typeof t.dueDate === 'string' ? t.dueDate.slice(0, 7) : '';
  const createdYm = typeof t.createdAt === 'string' ? t.createdAt.slice(0, 7) : '';
  const startYm = typeof t.startDate === 'string' ? t.startDate.slice(0, 7) : '';
  const compYm = typeof t.completedAt === 'string' ? t.completedAt.slice(0, 7) : '';
  return dueYm || createdYm || startYm || compYm || '';
}

function belongsToClosedMonthOrPrior(t, ym) {
  const cashDate = getTaskMonthlyDateServer(t);
  if (cashDate && cashDate.slice(0, 7) <= ym) return true;
  const originYm = getTaskOriginYm(t);
  return originYm ? originYm <= ym : true;
}

/**
 * Pure, idempotent monthly close calculation.
 * Never mutates input arrays/objects.
 */
export function computeCloseMonthState({
  year,
  month, // 1-12
  tasks = [],
  costs = { zus: 0, tax: 0 },
  fixedBills = DEFAULT_FIXED_BILLS_SERVER,
  monthlyBills = {},
  monthlyReports = [],
  closedMonths = {},
  mortgageConfig = null,
  now = new Date(),
  trigger = 'cron', // 'cron' | 'manual'
}) {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new Error('Invalid year');
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Invalid month (1-12)');
  }

  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const reportId = `report-${ym}`;
  const safeReports = Array.isArray(monthlyReports) ? monthlyReports : [];
  const safeClosedMap = closedMonths && typeof closedMonths === 'object' && !Array.isArray(closedMonths)
    ? closedMonths
    : {};

  // --- Idempotency guard ---
  // Already closed if recorded in closed_months OR if an archived closed report (isClosedMonth or legacy isAutoGenerated) already exists.
  // Note: A manual preview report (isAutoGenerated === false && !isClosedMonth) does NOT block real month closing.
  const existingClosedRecord = safeClosedMap[ym] || null;
  const existingReport = safeReports.find((r) => r && r.id === reportId) || null;
  const hasClosedArchivedReport = Boolean(
    existingReport && (existingReport.isClosedMonth === true || existingReport.isAutoGenerated === true)
  );

  if (existingClosedRecord || hasClosedArchivedReport) {
    return {
      alreadyClosed: true,
      skipped: true,
      ym,
      reportId,
      existingReport,
      closedMeta: existingClosedRecord || {
        ym,
        reportId,
        closedAt: existingReport?.generatedAt || null,
        trigger: existingReport?.closedBy || 'legacy',
      },
    };
  }

  let nextYear = year;
  let nextMonth = month + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const nextYm = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowIso = nowDate.toISOString();

  // --- Split tasks ---
  // Personal tasks -> preserved unchanged.
  // Finished commercial tasks (status === 'done' | 'paid') belonging to <= ym -> archived into report & cleared from active board.
  // Active commercial tasks (in_progress, todo, waiting_for_feedback) -> NEVER closed or deleted;
  // carried over to next month in the EXACT same status with preserved dueDate, price, notes, and client/invoice/review links.
  // Future-month commercial tasks (originYm > ym) -> preserved unchanged.
  const nextTasks = [];
  const archivedTasks = [];
  const carriedOverTasks = [];

  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (!t || typeof t !== 'object') continue;

    if (t.category === 'personal') {
      nextTasks.push(t);
      continue;
    }

    const inClosedOrPrior = belongsToClosedMonthOrPrior(t, ym);

    if (inClosedOrPrior) {
      if (isFinishedCommercialTask(t)) {
        archivedTasks.push(t);
        continue;
      }

      // Active task (in_progress, todo, waiting_for_feedback): preserve status, dueDate, price, notes, and all links intact
      const carried = {
        ...t,
        isCarriedOver: true,
        carriedOverFromMonth: t.carriedOverFromMonth || ym,
        originalDueDate: t.originalDueDate || t.dueDate,
      };
      carriedOverTasks.push(carried);
      nextTasks.push(carried);
      continue;
    }

    // Future month task
    nextTasks.push(t);
  }

  // --- Calculate monthly financials (same logic as FinancesView + monthlyReport.ts) ---
  const paidTasks = archivedTasks.filter((t) => Boolean(t.isPaid || t.status === 'paid'));
  const paidRevenue = Math.round(paidTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0) * 100) / 100;

  const doneUnpaidTasks = archivedTasks.filter((t) => t.status === 'done' && !t.isPaid);
  const pendingRevenue = Math.round(doneUnpaidTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0) * 100) / 100;

  const carriedOverValue = Math.round(
    carriedOverTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0) * 100
  ) / 100;

  const totalValue = Math.round(
    archivedTasks.reduce((sum, t) => sum + (Number(t.price) || 0), 0) * 100
  ) / 100;

  const billsForMonth = monthlyBills && typeof monthlyBills === 'object' ? monthlyBills[ym] : undefined;
  const monthlyBillsTotal = calculateMonthlyBillsTotalServer(fixedBills, billsForMonth, mortgageConfig);
  const fallbackZus = Number(costs?.zus) || 0;
  const fallbackTax = Number(costs?.tax) || 0;
  const fallbackCosts = Math.round((fallbackZus + fallbackTax) * 100) / 100;

  const zus = monthlyBillsTotal > 0 ? monthlyBillsTotal : fallbackZus;
  const tax = monthlyBillsTotal > 0 ? 0 : fallbackTax;
  const totalCosts = monthlyBillsTotal > 0 ? monthlyBillsTotal : fallbackCosts;
  const netProfit = Math.round((paidRevenue - totalCosts) * 100) / 100;
  const profitMargin = paidRevenue > 0 ? Math.round((netProfit / paidRevenue) * 100) : 0;

  const monthName = `${POLISH_MONTH_NAMES[month - 1]} ${year}`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const period = `01.${String(month).padStart(2, '0')}.${year} – ${String(daysInMonth).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`;

  const totalMonthTasks = archivedTasks.length + carriedOverTasks.length;
  const completionRate = totalMonthTasks > 0 ? Math.round((archivedTasks.length / totalMonthTasks) * 100) : 0;

  // Report orders contain ONLY tasks actually finished/paid in the closed month (active tasks roll over untouched)
  const orders = archivedTasks.map((t) => ({
    id: t.id,
    title: t.title,
    price: Number(t.price) || 0,
    status: t.status,
    isPaid: Boolean(t.isPaid || t.status === 'paid'),
    category: t.category,
    dueDate: t.dueDate,
    completedAt: t.completedAt,
  }));

  const triggerLabel =
    trigger === 'cron'
      ? 'Zamknięty automatycznie w ostatni dzień miesiąca o godz. 23:59 (Europe/Warsaw).'
      : 'Zamknięty ręcznie w trybie awaryjnym przez administratora.';

  const executiveNotes = `Miesięczny raport finansowo-operacyjny JC Studio za okres ${period}. ${triggerLabel} Zrealizowano przychód ${paidRevenue.toLocaleString('pl-PL')} zł, zysk netto po kosztach (${totalCosts.toLocaleString('pl-PL')} zł) wyniósł ${netProfit.toLocaleString('pl-PL')} zł.${
    carriedOverTasks.length > 0
      ? ` W toku pozostaje ${carriedOverTasks.length} zleceń (${carriedOverValue.toLocaleString('pl-PL')} zł) przeniesionych na ${POLISH_MONTH_NAMES[nextMonth - 1]} ${nextYear}.`
      : ''
  }`;

  const report = {
    id: reportId,
    year,
    month,
    monthName,
    period,
    generatedAt: nowIso,
    isAutoGenerated: true,
    isClosedMonth: true,
    closedBy: trigger,
    financials: {
      paidRevenue,
      pendingRevenue,
      totalValue,
      zus,
      tax,
      totalCosts,
      netProfit,
      profitMargin,
    },
    metrics: {
      totalTasks: archivedTasks.length,
      paidCount: paidTasks.length,
      doneCount: doneUnpaidTasks.length,
      inProgressCount: carriedOverTasks.length,
      completionRate,
      carriedOverCount: carriedOverTasks.length,
      carriedOverValue,
    },
    orders,
    executiveNotes,
  };

  // Replace only a non-closed preview with the same ID; never touch other archived reports
  const nextMonthlyReports = [
    report,
    ...safeReports.filter((r) => r && r.id !== reportId),
  ].sort((a, b) => (a.year !== b.year ? b.year - a.year : b.month - a.month));

  const nextCosts = { zus: 0, tax: 0 };

  const safeMonthlyBills = monthlyBills && typeof monthlyBills === 'object' ? monthlyBills : {};
  const nextMonthlyBills = {
    ...safeMonthlyBills,
    [nextYm]: buildDefaultMonthBillsServer(fixedBills, safeMonthlyBills[nextYm], nowIso, mortgageConfig),
  };

  const closedMeta = {
    ym,
    nextYm,
    reportId,
    monthName,
    closedAt: nowIso,
    trigger,
    cleanedCount: archivedTasks.length,
    paidCount: paidTasks.length,
    doneUnpaidCount: doneUnpaidTasks.length,
    carriedCount: carriedOverTasks.length,
    paidRevenue,
    pendingRevenue,
    totalCosts,
    netProfit,
  };

  const nextClosedMonths = {
    ...safeClosedMap,
    [ym]: closedMeta,
  };

  return {
    alreadyClosed: false,
    skipped: false,
    ym,
    nextYm,
    reportId,
    report,
    closedMeta,
    nextTasks,
    nextCosts,
    nextMonthlyBills,
    nextMonthlyReports,
    nextClosedMonths,
    cleanedCount: archivedTasks.length,
    carriedCount: carriedOverTasks.length,
  };
}
