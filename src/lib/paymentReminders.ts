import type { Task } from '../types';

export interface UnpaidOrderInfo {
  task: Task;
  daysSinceCompleted: number;
  referenceDateStr: string;
  isOverdue: boolean;
}

const OVERDUE_THRESHOLD_KEY = 'taskhub_payment_overdue_days';

export function getPaymentOverdueThreshold(): number {
  if (typeof window === 'undefined') return 7;
  const raw = Number(localStorage.getItem(OVERDUE_THRESHOLD_KEY));
  return raw === 14 ? 14 : 7;
}

export function setPaymentOverdueThreshold(days: 7 | 14): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem(OVERDUE_THRESHOLD_KEY, String(days));
  }
}

export function getDaysSinceTaskCompleted(task: Task, now: Date = new Date()): {
  days: number;
  refDateStr: string;
} {
  const refRaw = task.completedAt || task.dueDate || task.createdAt;
  const datePart = refRaw ? refRaw.slice(0, 10) : now.toISOString().slice(0, 10);
  const [y, m, d] = datePart.split('-').map(Number);
  if (!y || !m || !d) return { days: 0, refDateStr: datePart };

  const refDate = new Date(y, m - 1, d);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.max(0, Math.floor((todayStart.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)));

  return { days: diffDays, refDateStr: datePart };
}

/**
 * Returns all completed (status === 'done') yet unpaid work orders, sorted by oldest unpaid first.
 */
export function getUnpaidCompletedOrders(
  tasks: Task[],
  thresholdDays: number = getPaymentOverdueThreshold(),
  now: Date = new Date()
): UnpaidOrderInfo[] {
  return tasks
    .filter((t) => t.category !== 'personal' && t.status === 'done' && !t.isPaid)
    .map((task) => {
      const { days, refDateStr } = getDaysSinceTaskCompleted(task, now);
      return {
        task,
        daysSinceCompleted: days,
        referenceDateStr: refDateStr,
        isOverdue: days >= thresholdDays,
      };
    })
    .sort((a, b) => b.daysSinceCompleted - a.daysSinceCompleted);
}

export type PaymentReminderTone = 'polite' | 'firm';

export function buildPaymentReminderEmail(
  task: Task,
  daysSinceCompleted: number,
  tone: PaymentReminderTone = 'polite'
): { subject: string; body: string } {
  const priceText =
    typeof task.price === 'number' && task.price > 0
      ? `${task.price.toLocaleString('pl-PL')} zł`
      : '';

  if (tone === 'firm') {
    return {
      subject: `Przypomnienie o płatności – ${task.title}`,
      body: `Dzień dobry,

chciałbym uprzejmie przypomnieć o zaległej płatności za zrealizowany projekt „${task.title}”${
        priceText ? ` (kwota: ${priceText})` : ''
      }, zakończony ${daysSinceCompleted} ${daysSinceCompleted === 1 ? 'dzień' : 'dni'} temu.

Będę wdzięczny za informację, kiedy mogę spodziewać się przelewu lub przesłanie potwierdzenia płatności.

Pozdrawiam,
Jakub Cieślik`,
    };
  }

  return {
    subject: `Przypomnienie o rozliczeniu projektu – ${task.title}`,
    body: `Dzień dobry,

piszę z uprzejmym przypomnieniem o rozliczeniu zrealizowanego projektu „${task.title}”${
      priceText ? ` na kwotę ${priceText}` : ''
    }.

Jeśli przelew został już zlecony — z góry dziękuję i proszę uznać wiadomość za nieaktualną. W razie gdyby faktura / dane do przelewu gdzieś umknęły, chętnie podeślę je ponownie.

Pozdrawiam serdecznie,
Jakub Cieślik`,
  };
}
