import type { Task } from '../types';
import { POLISH_MONTH_NAMES } from '../lib/monthlyReport';

export interface TaskRolloverInfo {
  isCarriedOver: boolean;
  originYm?: string; // np. "2026-11"
  originMonthName?: string; // np. "Listopad 2026"
  targetYm: string; // np. "2026-12"
}

/**
 * Sprawdza, czy zadanie jest nieskończone (status !== 'done')
 * oraz czy jego data bazowa (dueDate / createdAt / startDate)
 * pochodzi z wcześniejszego miesiąca niż wskazany miesiąc docelowy (domyślnie bieżący).
 */
export function getTaskRolloverInfo(task: Task, targetYm?: string): TaskRolloverInfo {
  const currentYm = targetYm || new Date().toISOString().slice(0, 7);

  // Zlecenia prywatne/osobiste nie podlegają rozliczeniom zleceniowym
  if (task.category === 'personal') {
    return { isCarriedOver: false, targetYm: currentYm };
  }

  // Jeśli zadanie jest już ukończone ('done'), nie przechodzi jako aktywne
  if (task.status === 'done') {
    return { isCarriedOver: false, targetYm: currentYm };
  }

  // Ustal datę bazową zadania (dueDate ma pierwszeństwo, potem createdAt, potem startDate)
  const dueYm = task.dueDate ? task.dueDate.slice(0, 7) : '';
  const createdYm = task.createdAt ? task.createdAt.slice(0, 7) : '';
  const startYm = task.startDate ? task.startDate.slice(0, 7) : '';

  const originYm = dueYm || createdYm || startYm;

  if (originYm && originYm < currentYm) {
    const [yStr, mStr] = originYm.split('-');
    const year = parseInt(yStr, 10);
    const month = parseInt(mStr, 10);
    const originMonthName =
      !isNaN(year) && !isNaN(month) && month >= 1 && month <= 12
        ? `${POLISH_MONTH_NAMES[month - 1]} ${year}`
        : originYm;

    return {
      isCarriedOver: true,
      originYm,
      originMonthName,
      targetYm: currentYm,
    };
  }

  return { isCarriedOver: false, targetYm: currentYm };
}

/**
 * Filtruje zadania dla danego miesiąca YYYY-MM z uwzględnieniem
 * automatycznego przenoszenia (rollover) nieskończonych zadań z ubiegłych miesięcy.
 */
export function filterMonthTasksWithRollover(tasks: Task[], targetYm: string): {
  monthTasks: Task[];
  regularTasks: Task[];
  carriedOverTasks: Task[];
  carriedOverTotalValue: number;
} {
  const monthTasks: Task[] = [];
  const regularTasks: Task[] = [];
  const carriedOverTasks: Task[] = [];

  for (const t of tasks) {
    if (t.category === 'personal') continue;

    const createdYm = t.createdAt ? t.createdAt.slice(0, 7) : '';
    const dueYm = t.dueDate ? t.dueDate.slice(0, 7) : '';
    const startYm = t.startDate ? t.startDate.slice(0, 7) : '';
    const compYm = t.completedAt ? t.completedAt.slice(0, 7) : '';

    const isDirectMatch =
      createdYm === targetYm ||
      dueYm === targetYm ||
      startYm === targetYm ||
      compYm === targetYm;

    if (isDirectMatch) {
      regularTasks.push(t);
      monthTasks.push(t);
    } else {
      // Sprawdź czy kwalifikuje się jako przeniesione z przeszłości
      const rollover = getTaskRolloverInfo(t, targetYm);
      if (rollover.isCarriedOver) {
        carriedOverTasks.push(t);
        monthTasks.push(t);
      }
    }
  }

  const carriedOverTotalValue = carriedOverTasks.reduce(
    (sum, t) => sum + (Number(t.price) || 0),
    0
  );

  return {
    monthTasks,
    regularTasks,
    carriedOverTasks,
    carriedOverTotalValue,
  };
}
