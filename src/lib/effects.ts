import confetti from 'canvas-confetti';

export const AI_TASK_ADDED_EVENT = 'taskhub:ai-task-added';
export const BUSINESS_GOAL_REACHED_EVENT = 'taskhub:business-goal-reached';
export const BUSINESS_GOAL_TARGET = 20000;

/**
 * Wywołuje subtelny zielony puls całego ekranu (zarówno na telefonie, jak i komputerze),
 * sygnalizujący pomyślne dodanie zadania/zlecenia przez sztuczną inteligencję (AI).
 * Na urządzeniach mobilnych dodatkowo aktywuje delikatną wibrację haptyczną.
 */
export function triggerAiTaskAddedEffect() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AI_TASK_ADDED_EVENT));
  }

  // Subtelna wibracja haptyczna na smartfonie (jeśli wspierana przez przeglądarkę)
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([35, 45, 35]);
    } catch {
      // Bezpieczne ignorowanie ewentualnych ograniczeń polityki przeglądarki
    }
  }
}

/**
 * Efekt fajerwerków po osiągnięciu lub przekroczeniu celu biznesowego (20 000 zł).
 * Odpala wielosalwowy pokaz fajerwerków + wibrację i zdarzenie pulsowania karty celu.
 */
export function triggerBusinessGoalFireworks(totalRevenue?: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(BUSINESS_GOAL_REACHED_EVENT, { detail: { totalRevenue } })
    );
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([60, 40, 60, 40, 120]);
    } catch {}
  }

  const palette = ['#d99b5a', '#f1c38e', '#7ec29a', '#f5ede4', '#fbbf24', '#34d399', '#e07a68'];

  // 1. Natychmiastowe podwójne armaty z boków
  confetti({
    particleCount: 55,
    angle: 60,
    spread: 60,
    origin: { x: 0, y: 0.72 },
    colors: palette,
    zIndex: 9999,
  });
  confetti({
    particleCount: 55,
    angle: 120,
    spread: 60,
    origin: { x: 1, y: 0.72 },
    colors: palette,
    zIndex: 9999,
  });

  // 2. Seria rozbłysków fajerwerków na niebie (6 salw w odstępach ~360 ms)
  const bursts = [
    { delay: 220, x: 0.24, y: 0.34, count: 48 },
    { delay: 540, x: 0.76, y: 0.30, count: 48 },
    { delay: 900, x: 0.50, y: 0.24, count: 65 },
    { delay: 1300, x: 0.32, y: 0.42, count: 45 },
    { delay: 1680, x: 0.68, y: 0.38, count: 45 },
    { delay: 2100, x: 0.50, y: 0.32, count: 80 },
  ];

  bursts.forEach(({ delay, x, y, count }) => {
    setTimeout(() => {
      confetti({
        particleCount: count,
        spread: 360,
        startVelocity: 26,
        ticks: 75,
        gravity: 0.75,
        decay: 0.92,
        origin: { x, y },
        colors: palette,
        zIndex: 9999,
      });
    }, delay);
  });
}
