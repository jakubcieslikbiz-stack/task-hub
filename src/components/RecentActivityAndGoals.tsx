import React, { useState, useEffect } from 'react';
import type { Task } from '../types';
import { useAnimatedCounter } from '../hooks/useAnimatedCounter';
import {
  BUSINESS_GOAL_TARGET,
  BUSINESS_GOAL_REACHED_EVENT,
  triggerBusinessGoalFireworks,
} from '../lib/effects';
import {
  Target,
  ChevronRight,
  Sparkles,
  Trophy,
} from 'lucide-react';

interface RecentActivityAndGoalsProps {
  tasks: Task[];
  onNavigateToFinances?: () => void;
  // Kept for backward compatibility
  costs?: any;
  onNavigateToPipeline?: () => void;
}

export const RecentActivityAndGoals: React.FC<RecentActivityAndGoalsProps> = ({
  tasks,
  onNavigateToFinances,
}) => {
  const [isLoaded, setIsLoaded] = useState(false);
  const [isCelebrating, setIsCelebrating] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoaded(true);
    }, 60);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onGoalReached = () => {
      setIsCelebrating(true);
      const t = setTimeout(() => setIsCelebrating(false), 4500);
      return () => clearTimeout(t);
    };
    window.addEventListener(BUSINESS_GOAL_REACHED_EVENT, onGoalReached);
    return () => window.removeEventListener(BUSINESS_GOAL_REACHED_EVENT, onGoalReached);
  }, []);

  const paidTasks = tasks.filter((t) => t.category !== 'personal' && (t.isPaid || t.status === 'paid'));
  const totalPaidRevenue = paidTasks.reduce((sum, t) => sum + (t.price || 0), 0);

  // Targets
  const q4RevenueTarget = BUSINESS_GOAL_TARGET;
  const isGoalReached = totalPaidRevenue >= q4RevenueTarget;
  const surplusOverGoal = Math.max(0, totalPaidRevenue - q4RevenueTarget);
  const q4RevenueProgress = Math.min(100, Math.round((totalPaidRevenue / q4RevenueTarget) * 100));

  // Animated counters for smooth ticking numbers
  const animQ4Progress = useAnimatedCounter(q4RevenueProgress, 1200);
  const animTotalPaidRevenue = useAnimatedCounter(totalPaidRevenue, 1200);

  return (
    <div className="mt-5">
      {/* Studio Goals Card (Full Width) */}
      <div
        className={`glass-panel rounded-3xl p-6 shadow-2xl space-y-5 transition-all duration-500 ${
          isCelebrating
            ? 'ring-2 ring-[#7ec29a]/70 shadow-[0_0_40px_rgba(126,194,154,0.28)]'
            : isGoalReached
            ? 'border border-[#7ec29a]/35'
            : ''
        }`}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
          <div>
            <span className="text-xs font-mono uppercase tracking-wider text-[#9e8f82] block">
              Studio goals
            </span>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              <h3 className="text-base font-medium text-[#f5ede4]">
                Cel biznesowy JC Studio
              </h3>
              {isGoalReached && (
                <button
                  type="button"
                  onClick={() => triggerBusinessGoalFireworks(totalPaidRevenue)}
                  title="Kliknij, aby powtórzyć fajerwerki!"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[#7ec29a]/20 text-[#9ee2b9] border border-[#7ec29a]/40 hover:bg-[#7ec29a]/30 transition-all active:scale-95"
                >
                  <Trophy className="w-3 h-3 text-[#fbbf24]" />
                  <span>
                    Cel osiągnięty{surplusOverGoal > 0 ? ` (+${surplusOverGoal.toLocaleString('pl-PL')} zł)` : '!'}
                  </span>
                  <Sparkles className="w-3 h-3 text-[#fbbf24]" />
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <span className="text-[10px] font-mono uppercase text-[#7a6b5e] block">
                Cel miesięczny
              </span>
              <span className="text-sm font-medium text-[#7ec29a] font-mono privacy-mask">
                {animQ4Progress}% realizacji
              </span>
            </div>
            {onNavigateToFinances && (
              <button
                onClick={onNavigateToFinances}
                className="hidden sm:flex items-center gap-1 text-xs text-[#d99b5a] hover:text-[#f1c38e] font-medium transition-colors"
              >
                <span>Finanse</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Goal Card: Przychód miesięczny */}
        <div
          className={`p-4 sm:p-5 rounded-2xl bg-[#140f0c] border space-y-3 transition-all duration-300 card-hover-lift ${
            isGoalReached
              ? 'border-[#7ec29a]/45 shadow-[0_0_24px_rgba(126,194,154,0.12)]'
              : 'border-[#2e231c] hover:border-[#3d2f24]'
          }`}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#f5ede4] font-medium flex items-center gap-1.5">
              <Target className={`w-4 h-4 ${isGoalReached ? 'text-[#7ec29a]' : 'text-[#d99b5a]'}`} />
              Przychód miesięczny (opłacone zlecenia)
            </span>
            <span className={`font-mono font-medium text-sm privacy-mask ${isGoalReached ? 'text-[#7ec29a]' : 'text-[#d99b5a]'}`}>
              {animQ4Progress}%
            </span>
          </div>

          {/* Animated filling progress bar with shimmer sweep */}
          <div className="w-full h-3 rounded-full bg-[#201712] overflow-hidden my-1 relative border border-[#2e231c] privacy-mask">
            <div
              className={`h-full rounded-full relative overflow-hidden ${
                isGoalReached
                  ? 'bg-gradient-to-r from-[#7ec29a] via-[#d99b5a] to-[#fbbf24] shadow-[0_0_16px_rgba(126,194,154,0.6)]'
                  : 'bg-gradient-to-r from-[#d99b5a]/70 via-[#f5ede4] to-white shadow-[0_0_12px_rgba(245,237,228,0.45)]'
              }`}
              style={{
                width: isLoaded ? `${q4RevenueProgress}%` : '0%',
                transition: 'width 1.3s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer" />
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-[#9e8f82] font-mono pt-0.5">
            <span className="privacy-mask">Zrealizowano: <strong className="text-[#f5ede4] font-semibold">{animTotalPaidRevenue.toLocaleString('pl-PL')} zł</strong></span>
            <span className="privacy-mask">Cel: <strong className="text-[#d99b5a] font-semibold">{q4RevenueTarget.toLocaleString('pl-PL')} zł</strong></span>
          </div>
        </div>

        <div className="text-[11px] text-[#7a6b5e] pt-1 text-center font-mono">
          {isGoalReached
            ? 'Gratulacje! Cel miesięczny JC Studio został osiągnięty 🎉'
            : 'Automatyczna kalkulacja celów studia na podstawie opłaconych zleceń'}
        </div>
      </div>
    </div>
  );
};
