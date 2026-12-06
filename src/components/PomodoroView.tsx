import React, { useEffect, useMemo, useState } from 'react';
import type { Task } from '../types';
import { usePomodoro, type TaskTimeLog } from '../context/PomodoroContext';
import {
  Play,
  Pause,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
  Layers,
  Target,
  CheckCircle2,
  TrendingUp,
  Clock,
  Pencil,
  Trash2,
  Check,
  X,
} from 'lucide-react';

interface PomodoroViewProps {
  tasks: Task[];
  onToggleStatus?: (id: string) => void;
}

const formatDurationShort = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
};

const formatDecimalHours = (totalSeconds: number): string => {
  const hrs = Math.max(0, totalSeconds) / 3600;
  return hrs.toLocaleString('pl-PL', {
    minimumFractionDigits: hrs >= 10 ? 1 : 2,
    maximumFractionDigits: hrs >= 10 ? 1 : 2,
  });
};

export const PomodoroView: React.FC<PomodoroViewProps> = ({ tasks, onToggleStatus }) => {
  const {
    isRunning,
    selectedTaskId,
    soundEnabled,
    completedSessionsToday,
    totalFocusMinutesToday,
    progressPercent,
    formattedTime,
    themeColor,
    taskTimeLogs,
    toggleRunning,
    pause,
    reset,
    skip,
    setSelectedTaskId,
    setSoundEnabled,
    syncTasksMetadata,
    adjustTaskTime,
    setTaskTimeSeconds,
    deleteTaskTimeLog,
    startForTask,
  } = usePomodoro();

  const [profitFilter, setProfitFilter] = useState<'all' | 'active' | 'done'>('all');
  const [editingLogTaskId, setEditingLogTaskId] = useState<string | null>(null);
  const [editHoursInput, setEditHoursInput] = useState<string>('0');
  const [editMinutesInput, setEditMinutesInput] = useState<string>('0');

  const trackedLogsCount = Object.keys(taskTimeLogs).length;

  // Keep task title, price, and completion state synced with live tasks (also right when a new log starts)
  useEffect(() => {
    syncTasksMetadata(tasks);
  }, [tasks, trackedLogsCount, syncTasksMetadata]);

  // Circular SVG params
  const radius = 135;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (progressPercent / 100) * circumference;

  const selectedTask = tasks.find((t) => t.id === selectedTaskId);
  const selectedLog = selectedTaskId ? taskTimeLogs[selectedTaskId] : undefined;

  // Work orders grouped for the dropdown
  const workTasks = useMemo(
    () => tasks.filter((t) => t.category !== 'personal'),
    [tasks]
  );
  const activeWorkTasks = useMemo(
    () => workTasks.filter((t) => t.status !== 'done'),
    [workTasks]
  );
  const doneWorkTasks = useMemo(
    () => workTasks.filter((t) => t.status === 'done'),
    [workTasks]
  );

  // Daily target: 6-8 h
  const targetMin = 6;
  const targetMax = 8;
  const slotsCount = 8;

  const hoursCompleted = Math.floor(totalFocusMinutesToday / 60);
  const minutesRemainder = totalFocusMinutesToday % 60;

  // Profitability rows combining persisted logs + live task status/price
  const profitabilityRows = useMemo(() => {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const rows = Object.values(taskTimeLogs)
      .filter((log: TaskTimeLog) => log.totalSeconds > 0 || (isRunning && selectedTaskId === log.taskId))
      .map((log: TaskTimeLog) => {
        const liveTask = taskMap.get(log.taskId);
        const title = liveTask?.title || log.taskTitle;
        const price =
          typeof liveTask?.price === 'number' && !isNaN(liveTask.price)
            ? liveTask.price
            : typeof log.price === 'number' && !isNaN(log.price)
            ? log.price
            : 0;
        const isDone = liveTask ? liveTask.status === 'done' : Boolean(log.completedAt);
        const isActivelyTiming = isRunning && selectedTaskId === log.taskId;
        const hours = log.totalSeconds / 3600;
        const hourlyRate =
          price > 0 && log.totalSeconds >= 60 ? Math.round(price / hours) : null;

        return {
          taskId: log.taskId,
          title,
          price,
          totalSeconds: log.totalSeconds,
          hours,
          hourlyRate,
          isDone,
          isActivelyTiming,
          hasLiveTask: Boolean(liveTask),
          lastTrackedAt: log.lastTrackedAt,
          completedAt: liveTask?.completedAt || log.completedAt,
        };
      });

    // Sort: actively running first -> in progress (newest) -> completed (newest)
    rows.sort((a, b) => {
      if (a.isActivelyTiming !== b.isActivelyTiming) return a.isActivelyTiming ? -1 : 1;
      if (a.isDone !== b.isDone) return a.isDone ? 1 : -1;
      return (b.lastTrackedAt || '').localeCompare(a.lastTrackedAt || '');
    });

    return rows;
  }, [tasks, taskTimeLogs, isRunning, selectedTaskId]);

  const filteredRows = useMemo(() => {
    if (profitFilter === 'active') return profitabilityRows.filter((r) => !r.isDone);
    if (profitFilter === 'done') return profitabilityRows.filter((r) => r.isDone);
    return profitabilityRows;
  }, [profitabilityRows, profitFilter]);

  // Aggregate KPI metrics
  const kpiStats = useMemo(() => {
    const doneRows = profitabilityRows.filter((r) => r.isDone);
    const activeRows = profitabilityRows.filter((r) => !r.isDone);

    const doneSeconds = doneRows.reduce((s, r) => s + r.totalSeconds, 0);
    const activeSeconds = activeRows.reduce((s, r) => s + r.totalSeconds, 0);

    const donePriced = doneRows.filter((r) => r.price > 0 && r.totalSeconds >= 60);
    const donePricedValue = donePriced.reduce((s, r) => s + r.price, 0);
    const donePricedHours = donePriced.reduce((s, r) => s + r.totalSeconds / 3600, 0);
    const weightedAvgRate =
      donePricedHours > 0 ? Math.round(donePricedValue / donePricedHours) : null;

    return {
      doneCount: doneRows.length,
      activeCount: activeRows.length,
      doneSeconds,
      activeSeconds,
      weightedAvgRate,
    };
  }, [profitabilityRows]);

  const selectedLiveRate =
    selectedTask?.price && selectedLog && selectedLog.totalSeconds >= 60
      ? Math.round(selectedTask.price / (selectedLog.totalSeconds / 3600))
      : null;

  const handleOpenEditTime = (taskId: string, totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.round((totalSeconds % 3600) / 60);
    setEditHoursInput(String(hrs));
    setEditMinutesInput(String(mins));
    setEditingLogTaskId(taskId);
  };

  const handleSaveEditTime = (taskId: string, title: string, price?: number) => {
    const h = Math.max(0, parseInt(editHoursInput || '0', 10) || 0);
    const m = Math.max(0, parseInt(editMinutesInput || '0', 10) || 0);
    setTaskTimeSeconds(taskId, h * 3600 + m * 60, { title, price });
    setEditingLogTaskId(null);
  };

  const handleMarkOrderComplete = (taskId: string, isCurrentlyDone: boolean) => {
    if (!onToggleStatus) return;
    // Jeśli zlecenie jest właśnie mierzone i oznaczamy je jako zakończone -> zatrzymaj stoper, żeby zamrozić finalną stawkę
    if (!isCurrentlyDone && isRunning && selectedTaskId === taskId) {
      pause();
    }
    onToggleStatus(taskId);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in duration-200 pb-8">
      {/* Main Timer Card */}
      <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col items-center justify-center relative overflow-hidden">
        {/* Soft radial background glow */}
        <div
          className="absolute inset-0 pointer-events-none opacity-15 blur-3xl transition-all duration-700"
          style={{
            background: `radial-gradient(circle at 50% 50%, ${themeColor}, transparent 65%)`,
          }}
        />

        {/* Top bar: Target indicator & Sound controls */}
        <div className="w-full relative z-10 flex items-center justify-between gap-3 mb-6 pb-4 border-b border-[#2e231c]">
          {/* Target indicator */}
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#140f0c] border border-[#2e231c] text-xs">
            <Target className="w-3.5 h-3.5 text-[#d99b5a]" />
            <span className="text-[#9e8f82]">Cel:</span>
            <span className="font-mono font-medium text-[#f5ede4]">6-8 h</span>
            <span className="text-[#382b20]">•</span>
            <span className="text-[#9e8f82]">Sesje:</span>
            <span className="font-mono font-semibold text-[#f1c38e]">{completedSessionsToday}</span>
          </div>

          {/* Audio Chime Control */}
          <button
            onClick={() => setSoundEnabled(!soundEnabled)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border flex items-center gap-1.5 transition-all ${
              soundEnabled
                ? 'bg-[#140f0c] text-[#7ec29a] border-[#2e231c]'
                : 'bg-[#140f0c] text-[#7a6b5e] border-[#2e231c]'
            }`}
            title={soundEnabled ? 'Dźwięk dzwonka po zakończeniu sesji włączony' : 'Dźwięk wyciszony'}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span className="text-[11px] font-mono">{soundEnabled ? 'Dźwięk' : 'Wyciszony'}</span>
          </button>
        </div>

        {/* Circular SVG Timer */}
        <div className="relative z-10 w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center my-2 select-none">
          <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 320 320">
            {/* Background track circle */}
            <circle
              cx="160"
              cy="160"
              r={radius}
              stroke="#211812"
              strokeWidth="9"
              fill="transparent"
            />
            {/* Active progress stroke */}
            <circle
              cx="160"
              cy="160"
              r={radius}
              stroke={themeColor}
              strokeWidth="9"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              fill="transparent"
              className="transition-all duration-500 ease-linear"
              style={{
                filter: `drop-shadow(0 0 8px ${themeColor}44)`,
              }}
            />
          </svg>

          {/* Centered Numbers */}
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
            <div className="text-5xl sm:text-6xl font-light text-[#f5ede4] tracking-tight font-mono">
              {formattedTime}
            </div>

            {selectedTask && (
              <div className="mt-2.5 flex flex-col items-center gap-1 max-w-[215px]">
                <div className="max-w-full truncate px-3 py-1 rounded-full bg-[#1e1713] border border-[#2e231c] text-[11px] text-[#f1c38e]">
                  📍 {selectedTask.title}
                </div>
                {selectedLog && selectedLog.totalSeconds > 0 && (
                  <div className="text-[11px] font-mono text-[#9e8f82] flex items-center gap-1.5 privacy-mask whitespace-nowrap">
                    <span>{formatDurationShort(selectedLog.totalSeconds)}</span>
                    {selectedLiveRate !== null && (
                      <>
                        <span className="text-[#4a392c]">•</span>
                        <span
                          className={
                            selectedTask.status === 'done'
                              ? 'text-[#7ec29a] font-semibold'
                              : 'text-[#d99b5a] font-medium'
                          }
                        >
                          {selectedTask.status === 'done' ? '' : '~'}
                          {selectedLiveRate.toLocaleString('pl-PL')} zł/h
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Action Controls Bar */}
        <div className="relative z-10 flex items-center gap-3 mt-6">
          <button
            onClick={reset}
            title="Resetuj do 60:00"
            className="p-3.5 rounded-full bg-[#140f0c] hover:bg-[#1f1712] text-[#9e8f82] hover:text-[#f5ede4] border border-[#2e231c] transition-all active:scale-95"
          >
            <RotateCcw className="w-5 h-5" />
          </button>

          <button
            onClick={toggleRunning}
            className={`px-8 py-3.5 rounded-full font-medium text-sm shadow-xl flex items-center gap-2.5 transition-all active:scale-95 ${
              isRunning
                ? 'bg-[#1e1713] text-[#f5ede4] border border-[#3d2c20] hover:bg-[#251b14]'
                : 'bg-[#f5ede4] hover:bg-white text-[#120e0a]'
            }`}
          >
            {isRunning ? (
              <>
                <Pause className="w-5 h-5 fill-current" />
                <span>Wstrzymaj</span>
              </>
            ) : (
              <>
                <Play className="w-5 h-5 fill-current ml-0.5" />
                <span>Rozpocznij (1h)</span>
              </>
            )}
          </button>

          <button
            onClick={skip}
            title="Nowa sesja 1h"
            className="p-3.5 rounded-full bg-[#140f0c] hover:bg-[#1f1712] text-[#9e8f82] hover:text-[#f5ede4] border border-[#2e231c] transition-all active:scale-95"
          >
            <SkipForward className="w-5 h-5" />
          </button>
        </div>

        {/* Session Count & 6-8h Target Visual Indicator */}
        <div className="relative z-10 w-full mt-7 pt-5 border-t border-[#2e231c]/70 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="px-2 py-2 rounded-2xl bg-[#140f0c]/80 border border-[#2e231c]/80">
              <div className="text-[10px] uppercase tracking-wider text-[#9e8f82] font-mono">Sesje dzisiaj</div>
              <div className="text-sm font-semibold text-[#f5ede4] font-mono mt-0.5">{completedSessionsToday}</div>
            </div>

            <div className="px-2 py-2 rounded-2xl bg-[#140f0c]/80 border border-[#2e231c]/80">
              <div className="text-[10px] uppercase tracking-wider text-[#9e8f82] font-mono">Czas</div>
              <div className="text-sm font-semibold text-[#f5ede4] font-mono mt-0.5 whitespace-nowrap">
                {hoursCompleted}h {minutesRemainder}m
              </div>
            </div>

            <div className="px-2 py-2 rounded-2xl bg-[#140f0c]/80 border border-[#2e231c]/80">
              <div className="text-[10px] uppercase tracking-wider text-[#9e8f82] font-mono">Cel</div>
              <div className="text-sm font-semibold font-mono mt-0.5 whitespace-nowrap">
                {completedSessionsToday >= targetMin ? (
                  <span className="inline-flex items-center justify-center gap-1 text-[#7ec29a]">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{completedSessionsToday}/{targetMax}h</span>
                  </span>
                ) : (
                  <span className="text-[#d99b5a]">
                    {targetMin}–{targetMax}h
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 8-slot capsule bar */}
          <div className="grid grid-cols-8 gap-1.5">
            {Array.from({ length: slotsCount }).map((_, idx) => {
              const sessionNum = idx + 1;
              const isCompleted = idx < completedSessionsToday;
              const isCurrent = idx === completedSessionsToday && isRunning;
              const isTargetZone = sessionNum >= targetMin && sessionNum <= targetMax;

              return (
                <div
                  key={idx}
                  title={`Sesja ${sessionNum}h ${isCompleted ? '(ukończona)' : isCurrent ? '(w toku)' : ''} ${isTargetZone ? '• Strefa celu 6-8h' : ''}`}
                  className={`h-4 rounded-full transition-all duration-300 flex items-center justify-center relative ${
                    isCompleted
                      ? 'bg-gradient-to-r from-[#d99b5a] to-[#f1c38e] shadow-sm shadow-[#d99b5a]/30'
                      : isCurrent
                      ? 'border border-[#d99b5a] bg-[#d99b5a]/30 animate-pulse'
                      : isTargetZone
                      ? 'bg-[#1e1713] border border-[#d99b5a]/30'
                      : 'bg-[#140f0c] border border-[#2e231c]'
                  }`}
                >
                  <span className={`text-[9px] font-mono ${isCompleted ? 'text-[#120e0a] font-bold' : isTargetZone ? 'text-[#d99b5a]/60' : 'text-[#524438]'}`}>
                    {sessionNum}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Task Assignment Section */}
      <div className="glass-panel border border-[#2b211a] rounded-3xl p-4 sm:p-5 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <label className="text-xs font-medium text-[#c4b5a5] flex items-center gap-2 flex-shrink-0 cursor-pointer">
          <Layers className="w-4 h-4 text-[#d99b5a]" />
          <span>Mierzone zlecenie:</span>
        </label>
        <select
          value={selectedTaskId}
          onChange={(e) => setSelectedTaskId(e.target.value)}
          className="flex-1 max-w-md px-3.5 py-2 rounded-2xl bg-[#140f0c] border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a] cursor-pointer"
        >
          <option value="">-- Bez przypisania (ogólna praca) --</option>
          {activeWorkTasks.length > 0 && (
            <optgroup label="W toku / Aktywne" className="bg-[#140f0c] text-[#d99b5a]">
              {activeWorkTasks.map((task) => (
                <option key={task.id} value={task.id} className="bg-[#140f0c] text-[#f5ede4]">
                  {task.title} {task.price ? `(${Number(task.price).toLocaleString('pl-PL')} zł)` : ''}
                </option>
              ))}
            </optgroup>
          )}
          {doneWorkTasks.length > 0 && (
            <optgroup label="Zakończone" className="bg-[#140f0c] text-[#7ec29a]">
              {doneWorkTasks.map((task) => (
                <option key={task.id} value={task.id} className="bg-[#140f0c] text-[#9e8f82]">
                  ✓ {task.title} {task.price ? `(${Number(task.price).toLocaleString('pl-PL')} zł)` : ''}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>

      {/* ANALIZA RENTOWNOŚCI ZLECEŃ */}
      <div className="glass-panel border border-[#2b211a] rounded-3xl p-5 sm:p-6 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#7ec29a]/15 border border-[#7ec29a]/35 flex items-center justify-center text-[#7ec29a]">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-medium text-[#f5ede4]">
                Analiza Rentowności Zleceń
              </h2>
              <p className="text-[11px] text-[#8c7b6d]">
                Czas i stawka zł/h liczone na żywo • finalny wynik po zakończeniu
              </p>
            </div>
          </div>

          {/* Filter pills */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#140f0c] border border-[#2e231c] text-[11px]">
            {(
              [
                { id: 'all', label: `Wszystkie (${profitabilityRows.length})` },
                { id: 'active', label: `W trakcie (${kpiStats.activeCount})` },
                { id: 'done', label: `Zakończone (${kpiStats.doneCount})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setProfitFilter(f.id)}
                className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                  profitFilter === f.id
                    ? 'bg-[#2a1f17] text-[#f5ede4] border border-[#3d2d20]'
                    : 'text-[#8c7b6d] hover:text-[#f5ede4]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* 3 Compact KPIs */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2e231c]">
            <div className="text-[10px] font-mono uppercase text-[#8c7b6d] truncate">Śr. stawka (zakończ.)</div>
            <div className="mt-1 text-base sm:text-lg font-semibold font-mono text-[#7ec29a] privacy-mask whitespace-nowrap">
              {kpiStats.weightedAvgRate !== null
                ? `${kpiStats.weightedAvgRate.toLocaleString('pl-PL')} zł/h`
                : '—'}
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2e231c]">
            <div className="text-[10px] font-mono uppercase text-[#8c7b6d] truncate">Zakończone</div>
            <div className="mt-1 text-base sm:text-lg font-semibold font-mono text-[#f5ede4] whitespace-nowrap">
              {kpiStats.doneCount}{' '}
              <span className="text-xs font-normal text-[#9e8f82]">
                ({formatDecimalHours(kpiStats.doneSeconds)} h)
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#140f0c] border border-[#2e231c]">
            <div className="text-[10px] font-mono uppercase text-[#8c7b6d] truncate">W trakcie</div>
            <div className="mt-1 text-base sm:text-lg font-semibold font-mono text-[#d99b5a] whitespace-nowrap">
              {kpiStats.activeCount}{' '}
              <span className="text-xs font-normal text-[#9e8f82]">
                ({formatDecimalHours(kpiStats.activeSeconds)} h)
              </span>
            </div>
          </div>
        </div>

        {/* Rows List */}
        {filteredRows.length === 0 ? (
          <div className="py-10 px-4 text-center rounded-2xl border border-dashed border-[#2e231c] bg-[#140f0c]/50">
            <Clock className="w-7 h-7 text-[#5a4a3e] mx-auto mb-2" />
            <p className="text-xs text-[#9e8f82] max-w-md mx-auto leading-relaxed">
              {profitabilityRows.length === 0
                ? 'Wybierz zlecenie powyżej i uruchom stoper — czas i stawka zł/h będą liczyć się na żywo, a po oznaczeniu zlecenia jako zakończone pojawi się zielone podsumowanie z finalną stawką.'
                : 'Brak zleceń w tym filtrze.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredRows.map((row) => {
              const isEditing = editingLogTaskId === row.taskId;
              return (
                <div
                  key={row.taskId}
                  className={`rounded-2xl border p-3.5 sm:p-4 transition-all ${
                    row.isDone
                      ? 'border-[#7ec29a]/45 bg-[#122017]/85 shadow-md shadow-[#7ec29a]/5'
                      : row.isActivelyTiming
                      ? 'border-[#d99b5a]/60 bg-[#211811]/95 shadow-md shadow-[#d99b5a]/10'
                      : 'border-[#2e231c] bg-[#140f0c]/85 hover:border-[#3e2f24]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    {/* Left: Title + Status + Budget */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-sm font-medium truncate ${
                            row.isDone ? 'text-[#e8f7ee]' : 'text-[#f5ede4]'
                          }`}
                        >
                          {row.title}
                        </span>

                        {row.isDone ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#7ec29a]/20 text-[#9ee2b9] border border-[#7ec29a]/40 whitespace-nowrap">
                            <CheckCircle2 className="w-3 h-3" />
                            Zakończone
                          </span>
                        ) : row.isActivelyTiming ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#d99b5a]/20 text-[#f1c38e] border border-[#d99b5a]/45 whitespace-nowrap">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#d99b5a] animate-ping" />
                            Trwa pomiar
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#221913] text-[#9e8f82] border border-[#33261d] whitespace-nowrap">
                            W trakcie
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] font-mono text-[#9e8f82] flex-wrap">
                        <span className="flex items-center gap-1 text-[#d5c6b8]">
                          <Clock className="w-3 h-3 text-[#d99b5a]" />
                          <span>{formatDurationShort(row.totalSeconds)}</span>
                          <span className="text-[#7a6b5e]">({formatDecimalHours(row.totalSeconds)} h)</span>
                        </span>
                        {row.price > 0 && (
                          <span className="privacy-mask text-[#c4b5a5]">
                            Kwota: <strong className="text-[#f5ede4]">{row.price.toLocaleString('pl-PL')} zł</strong>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right: Hourly Rate Pill + Controls */}
                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      <div
                        className={`px-3 py-1.5 rounded-xl border text-right privacy-mask whitespace-nowrap ${
                          row.isDone
                            ? 'bg-[#7ec29a]/15 border-[#7ec29a]/40 text-[#9ee2b9]'
                            : 'bg-[#1c140f] border-[#33261d] text-[#f1c38e]'
                        }`}
                      >
                        <div className="text-[9px] uppercase font-mono opacity-80 leading-none">
                          {row.isDone ? 'Finalna stawka' : 'Na żywo'}
                        </div>
                        <div className="text-sm sm:text-base font-bold font-mono leading-tight mt-0.5">
                          {row.hourlyRate !== null
                            ? `${row.hourlyRate.toLocaleString('pl-PL')} zł/h`
                            : row.price <= 0
                            ? 'Brak ceny'
                            : '< 1 min'}
                        </div>
                      </div>

                      {/* Quick Action Buttons */}
                      <div className="flex items-center gap-1">
                        {!row.isDone && (
                          <button
                            type="button"
                            onClick={() =>
                              startForTask(row.taskId, {
                                title: row.title,
                                price: row.price || undefined,
                              })
                            }
                            title={row.isActivelyTiming ? 'Wstrzymaj pomiar' : 'Kontynuuj pomiar tego zlecenia'}
                            className={`p-2 rounded-xl border transition-all active:scale-95 ${
                              row.isActivelyTiming
                                ? 'bg-[#d99b5a] border-[#d99b5a] text-[#120e0a]'
                                : 'bg-[#1c140f] border-[#2e231c] text-[#d99b5a] hover:border-[#d99b5a]/50'
                            }`}
                          >
                            {row.isActivelyTiming ? (
                              <Pause className="w-3.5 h-3.5 fill-current" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current" />
                            )}
                          </button>
                        )}

                        {row.hasLiveTask && onToggleStatus && (
                          <button
                            type="button"
                            onClick={() => handleMarkOrderComplete(row.taskId, row.isDone)}
                            title={
                              row.isDone
                                ? 'Przywróć zlecenie w toku'
                                : 'Oznacz zlecenie jako zakończone (finalna stawka)'
                            }
                            className={`p-2 rounded-xl border transition-all active:scale-95 ${
                              row.isDone
                                ? 'bg-[#7ec29a]/20 border-[#7ec29a]/50 text-[#7ec29a] hover:bg-[#7ec29a]/30'
                                : 'bg-[#1c140f] border-[#2e231c] text-[#9e8f82] hover:text-[#7ec29a] hover:border-[#7ec29a]/40'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            isEditing
                              ? setEditingLogTaskId(null)
                              : handleOpenEditTime(row.taskId, row.totalSeconds)
                          }
                          title="Koryguj czas ręcznie"
                          className="p-2 rounded-xl bg-[#1c140f] border border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => deleteTaskTimeLog(row.taskId)}
                          title="Usuń wpis z analizy rentowności"
                          className="p-2 rounded-xl bg-[#1c140f] border border-[#2e231c] text-[#7a6b5e] hover:text-[#e07a68] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Inline Manual Time Adjustment Bar */}
                  {isEditing && (
                    <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            adjustTaskTime(row.taskId, -900, { title: row.title, price: row.price || undefined });
                            const nextSec = Math.max(0, row.totalSeconds - 900);
                            setEditHoursInput(String(Math.floor(nextSec / 3600)));
                            setEditMinutesInput(String(Math.round((nextSec % 3600) / 60)));
                          }}
                          className="px-2 py-1 rounded-lg bg-[#140f0c] border border-[#382b20] text-[#9e8f82] hover:text-[#f5ede4] font-mono"
                        >
                          -15m
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            adjustTaskTime(row.taskId, 900, { title: row.title, price: row.price || undefined });
                            const nextSec = row.totalSeconds + 900;
                            setEditHoursInput(String(Math.floor(nextSec / 3600)));
                            setEditMinutesInput(String(Math.round((nextSec % 3600) / 60)));
                          }}
                          className="px-2 py-1 rounded-lg bg-[#140f0c] border border-[#382b20] text-[#d99b5a] hover:bg-[#251b14] font-mono"
                        >
                          +15m
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={editHoursInput}
                          onChange={(e) => setEditHoursInput(e.target.value)}
                          className="w-14 px-2 py-1 rounded-lg bg-[#140f0c] border border-[#382b20] text-[#f5ede4] font-mono text-center focus:outline-none focus:border-[#d99b5a]"
                        />
                        <span className="text-[#8c7b6d]">h</span>
                        <input
                          type="number"
                          min={0}
                          max={59}
                          value={editMinutesInput}
                          onChange={(e) => setEditMinutesInput(e.target.value)}
                          className="w-14 px-2 py-1 rounded-lg bg-[#140f0c] border border-[#382b20] text-[#f5ede4] font-mono text-center focus:outline-none focus:border-[#d99b5a]"
                        />
                        <span className="text-[#8c7b6d]">m</span>
                        <button
                          type="button"
                          onClick={() => handleSaveEditTime(row.taskId, row.title, row.price || undefined)}
                          className="p-1.5 rounded-lg bg-[#7ec29a] text-[#120e0a] hover:bg-[#93d6ad]"
                          title="Zapisz czas"
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingLogTaskId(null)}
                          className="p-1.5 rounded-lg bg-[#1c140f] text-[#9e8f82] hover:text-[#f5ede4]"
                          title="Anuluj"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
