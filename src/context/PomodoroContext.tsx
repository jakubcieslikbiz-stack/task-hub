import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import confetti from 'canvas-confetti';
import { supabase } from '../lib/supabase';

export type PomodoroMode = 'focus' | 'short_break' | 'long_break';

export interface Preset {
  id: string;
  name: string;
  desc: string;
  focus: number; // in minutes
  shortBreak: number;
  longBreak: number;
}

export interface CompletedSessionItem {
  id: string;
  duration: number; // in minutes
  isLong: boolean;
  completedAt: string;
  taskId?: string;
}

export interface TaskTimeLog {
  taskId: string;
  taskTitle: string;
  price?: number;
  totalSeconds: number;
  sessionsCount: number;
  lastTrackedAt: string;
  completedAt?: string;
  monthKey?: string;
}

export const POMODORO_PRESETS: Preset[] = [
  {
    id: 'flow_1h',
    name: 'Sesja 1h (Deep Flow)',
    desc: '60 min głębokiej pracy 3D bez przerw',
    focus: 60,
    shortBreak: 0,
    longBreak: 0,
  },
];

interface PomodoroContextType {
  mode: PomodoroMode;
  activePreset: Preset;
  selectedPresetId: string;
  timeLeft: number;
  isRunning: boolean;
  selectedTaskId: string;
  soundEnabled: boolean;
  completedSessionsToday: number;
  completedSessionItems: CompletedSessionItem[];
  totalFocusMinutesToday: number;
  progressPercent: number;
  formattedTime: string;
  themeColor: string;
  taskTimeLogs: Record<string, TaskTimeLog>;
  // Actions
  start: () => void;
  pause: () => void;
  toggleRunning: () => void;
  reset: () => void;
  skip: () => void;
  selectPreset: (preset: Preset) => void;
  switchMode: (newMode: PomodoroMode) => void;
  setSelectedTaskId: (id: string) => void;
  setSoundEnabled: (enabled: boolean) => void;
  syncTasksMetadata: (tasks: { id: string; title: string; price?: number; status?: string; completedAt?: string }[]) => void;
  adjustTaskTime: (taskId: string, deltaSeconds: number, fallbackMeta?: { title: string; price?: number }) => void;
  setTaskTimeSeconds: (taskId: string, totalSeconds: number, fallbackMeta?: { title: string; price?: number }) => void;
  deleteTaskTimeLog: (taskId: string) => void;
  startForTask: (taskId: string, meta?: { title: string; price?: number }) => void;
}

const PomodoroContext = createContext<PomodoroContextType | null>(null);

const STORAGE_KEY_STATE = 'jc_pomodoro_active_state';
const STORAGE_KEY_SESSIONS = 'jc_pomodoro_sessions';
const STORAGE_KEY_SESSION_ITEMS = 'jc_pomodoro_session_items';
const STORAGE_KEY_MINUTES = 'jc_pomodoro_minutes';
const STORAGE_KEY_DATE = 'jc_pomodoro_date';
const STORAGE_KEY_TASK_LOGS = 'jc_pomodoro_task_logs';

export const PomodoroProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Load initial preset
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STATE);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.presetId && POMODORO_PRESETS.some((p) => p.id === parsed.presetId)) {
          return parsed.presetId;
        }
      }
    } catch {}
    return 'flow_1h';
  });

  const activePreset = POMODORO_PRESETS.find((p) => p.id === selectedPresetId) || POMODORO_PRESETS[0];

  const [mode, setMode] = useState<PomodoroMode>('focus');

  // Calculate default mode seconds (always 1h focus)
  const getModeSeconds = useCallback((_m: PomodoroMode, preset: Preset) => {
    return preset.focus * 60;
  }, []);

  // Time left in seconds
  const [timeLeft, setTimeLeft] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STATE);
      if (saved) {
        const parsed = JSON.parse(saved);
        // If it was running with targetEndTime
        if (parsed.isRunning && parsed.targetEndTime) {
          const diff = Math.max(0, Math.round((parsed.targetEndTime - Date.now()) / 1000));
          return diff;
        }
        // If saved state was from previous preset, reset to 1 hour (60 min)
        if (parsed.presetId !== 'flow_1h') {
          return 60 * 60;
        }
        if (typeof parsed.timeLeft === 'number') {
          return parsed.timeLeft;
        }
      }
    } catch {}
    return getModeSeconds('focus', activePreset);
  });

  const [isRunning, setIsRunning] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STATE);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.presetId === 'flow_1h' && parsed.isRunning && parsed.targetEndTime && parsed.targetEndTime > Date.now()) {
          return true;
        }
      }
    } catch {}
    return false;
  });

  // Target epoch time in ms for exact, drift-free background countdown
  const initialTargetEndTime = (() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STATE);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.isRunning && parsed.targetEndTime && parsed.targetEndTime > Date.now()) {
          return parsed.targetEndTime as number;
        }
      }
    } catch {}
    return null;
  })();

  const targetEndTimeRef = useRef<number | null>(initialTargetEndTime);

  const [selectedTaskId, setSelectedTaskId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STATE);
      if (saved) {
        const parsed = JSON.parse(saved);
        return parsed.selectedTaskId || '';
      }
    } catch {}
    return '';
  });

  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Per-task accumulated time logs for profitability analysis (localStorage + Supabase cloud sync)
  const [taskTimeLogs, setTaskTimeLogs] = useState<Record<string, TaskTimeLog>>(() => {
    try {
      const savedLogs = localStorage.getItem(STORAGE_KEY_TASK_LOGS);
      const parsedLogs: Record<string, TaskTimeLog> = savedLogs ? JSON.parse(savedLogs) : {};

      // Odzyskaj sekundy upłynięte w tle, jeśli karta była odświeżona podczas aktywnego pomiaru
      const savedStateRaw = localStorage.getItem(STORAGE_KEY_STATE);
      if (savedStateRaw) {
        const st = JSON.parse(savedStateRaw);
        if (st.isRunning && st.selectedTaskId && st.lastPersistedAt && st.targetEndTime) {
          const effectiveEnd = Math.min(Date.now(), st.targetEndTime);
          const missedSec = Math.max(0, Math.floor((effectiveEnd - st.lastPersistedAt) / 1000));
          if (missedSec > 0 && missedSec < 7200) {
            const existing = parsedLogs[st.selectedTaskId];
            const nowIso = new Date().toISOString();
            parsedLogs[st.selectedTaskId] = {
              taskId: st.selectedTaskId,
              taskTitle: existing?.taskTitle || 'Zlecenie',
              price: existing?.price,
              totalSeconds: (existing?.totalSeconds || 0) + missedSec,
              sessionsCount: existing?.sessionsCount || 1,
              lastTrackedAt: nowIso,
              completedAt: existing?.completedAt,
              monthKey: existing?.monthKey || nowIso.slice(0, 7),
            };
          }
        }
      }
      return parsedLogs;
    } catch {
      return {};
    }
  });

  const taskTimeLogsRef = useRef<Record<string, TaskTimeLog>>(taskTimeLogs);
  useEffect(() => {
    taskTimeLogsRef.current = taskTimeLogs;
    try {
      localStorage.setItem(STORAGE_KEY_TASK_LOGS, JSON.stringify(taskTimeLogs));
    } catch {}
  }, [taskTimeLogs]);

  const lastTickAtRef = useRef<number | null>(initialTargetEndTime ? Date.now() : null);
  const lastCloudSyncAtRef = useRef<number>(0);
  const selectedTaskIdRef = useRef<string>(selectedTaskId);
  useEffect(() => {
    selectedTaskIdRef.current = selectedTaskId;
  }, [selectedTaskId]);

  const syncTaskLogsToCloud = useCallback(async (logsToSync: Record<string, TaskTimeLog>) => {
    if (!supabase) return;
    lastCloudSyncAtRef.current = Date.now();
    try {
      await supabase.from('taskhub_state').upsert({
        key: 'task_time_logs',
        data: logsToSync,
        updated_at: new Date().toISOString(),
      });
    } catch {}
  }, []);

  // Load & subscribe to Supabase task_time_logs on mount
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let mounted = true;

    (async () => {
      try {
        const { data } = await client
          .from('taskhub_state')
          .select('data')
          .eq('key', 'task_time_logs')
          .maybeSingle();
        if (mounted && data?.data && typeof data.data === 'object') {
          const remote = data.data as Record<string, TaskTimeLog>;
          setTaskTimeLogs((prev) => {
            const merged: Record<string, TaskTimeLog> = { ...remote };
            for (const [id, localLog] of Object.entries(prev)) {
              const r = merged[id];
              if (!r || localLog.totalSeconds > r.totalSeconds) {
                merged[id] = localLog;
              }
            }
            return merged;
          });
        }
      } catch {}
    })();

    const channel = client
      .channel('task_time_logs_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'taskhub_state', filter: 'key=eq.task_time_logs' },
        (payload: any) => {
          if (payload.new?.data && typeof payload.new.data === 'object') {
            setTaskTimeLogs(payload.new.data as Record<string, TaskTimeLog>);
          }
        }
      )
      .subscribe();

    return () => {
      mounted = false;
      client.removeChannel(channel);
    };
  }, []);

  const creditTaskSeconds = useCallback(
    (
      taskId: string,
      deltaSec: number,
      opts?: { incrementSession?: boolean; forceCloudSync?: boolean; fallbackMeta?: { title: string; price?: number } }
    ) => {
      if (!taskId || (deltaSec === 0 && !opts?.incrementSession)) return;
      const nowIso = new Date().toISOString();
      setTaskTimeLogs((prev) => {
        const existing = prev[taskId];
        const nextTotal = Math.max(0, (existing?.totalSeconds || 0) + deltaSec);
        const updated: Record<string, TaskTimeLog> = {
          ...prev,
          [taskId]: {
            taskId,
            taskTitle: existing?.taskTitle || opts?.fallbackMeta?.title || 'Zlecenie',
            price: existing?.price ?? opts?.fallbackMeta?.price,
            totalSeconds: nextTotal,
            sessionsCount: (existing?.sessionsCount || 0) + (opts?.incrementSession ? 1 : 0),
            lastTrackedAt: nowIso,
            completedAt: existing?.completedAt,
            monthKey: existing?.monthKey || nowIso.slice(0, 7),
          },
        };
        if (opts?.forceCloudSync || Date.now() - lastCloudSyncAtRef.current > 15000) {
          syncTaskLogsToCloud(updated);
        }
        return updated;
      });
    },
    [syncTaskLogsToCloud]
  );

  const flushActiveElapsed = useCallback(
    (forceCloudSync = false) => {
      if (!lastTickAtRef.current) return;
      const now = Date.now();
      const deltaSec = Math.floor((now - lastTickAtRef.current) / 1000);
      if (deltaSec >= 1) {
        lastTickAtRef.current += deltaSec * 1000;
        if (selectedTaskIdRef.current) {
          creditTaskSeconds(selectedTaskIdRef.current, deltaSec, { forceCloudSync });
        }
      } else if (forceCloudSync && selectedTaskIdRef.current && taskTimeLogsRef.current[selectedTaskIdRef.current]) {
        syncTaskLogsToCloud(taskTimeLogsRef.current);
      }
    },
    [creditTaskSeconds, syncTaskLogsToCloud]
  );

  const syncTasksMetadata = useCallback(
    (tasksList: { id: string; title: string; price?: number; status?: string; completedAt?: string }[]) => {
      setTaskTimeLogs((prev) => {
        let changed = false;
        const next: Record<string, TaskTimeLog> = { ...prev };
        for (const t of tasksList) {
          const existing = next[t.id];
          if (!existing) continue;
          const nextCompletedAt = t.status === 'done' ? (t.completedAt || existing.completedAt || new Date().toISOString()) : undefined;
          if (
            existing.taskTitle !== t.title ||
            existing.price !== t.price ||
            existing.completedAt !== nextCompletedAt
          ) {
            next[t.id] = {
              ...existing,
              taskTitle: t.title,
              price: t.price,
              completedAt: nextCompletedAt,
            };
            changed = true;
          }
        }
        if (changed) {
          syncTaskLogsToCloud(next);
          return next;
        }
        return prev;
      });
    },
    [syncTaskLogsToCloud]
  );

  const adjustTaskTime = useCallback(
    (taskId: string, deltaSeconds: number, fallbackMeta?: { title: string; price?: number }) => {
      creditTaskSeconds(taskId, deltaSeconds, { forceCloudSync: true, fallbackMeta });
    },
    [creditTaskSeconds]
  );

  const setTaskTimeSeconds = useCallback(
    (taskId: string, totalSeconds: number, fallbackMeta?: { title: string; price?: number }) => {
      if (!taskId) return;
      const cleanSec = Math.max(0, Math.round(totalSeconds));
      const nowIso = new Date().toISOString();
      setTaskTimeLogs((prev) => {
        const existing = prev[taskId];
        const updated: Record<string, TaskTimeLog> = {
          ...prev,
          [taskId]: {
            taskId,
            taskTitle: existing?.taskTitle || fallbackMeta?.title || 'Zlecenie',
            price: existing?.price ?? fallbackMeta?.price,
            totalSeconds: cleanSec,
            sessionsCount: existing?.sessionsCount || 1,
            lastTrackedAt: nowIso,
            completedAt: existing?.completedAt,
            monthKey: existing?.monthKey || nowIso.slice(0, 7),
          },
        };
        syncTaskLogsToCloud(updated);
        return updated;
      });
    },
    [syncTaskLogsToCloud]
  );

  const deleteTaskTimeLog = useCallback(
    (taskId: string) => {
      setTaskTimeLogs((prev) => {
        if (!prev[taskId]) return prev;
        const updated = { ...prev };
        delete updated[taskId];
        syncTaskLogsToCloud(updated);
        return updated;
      });
    },
    [syncTaskLogsToCloud]
  );

  // Daily stats with individual session item tracking (short vs long)
  const [completedSessionItems, setCompletedSessionItems] = useState<CompletedSessionItem[]>(() => {
    try {
      const savedDate = localStorage.getItem(STORAGE_KEY_DATE);
      const today = new Date().toISOString().slice(0, 10);
      if (savedDate === today) {
        const savedItems = localStorage.getItem(STORAGE_KEY_SESSION_ITEMS);
        if (savedItems) {
          const parsed = JSON.parse(savedItems);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
        const savedSessions = localStorage.getItem(STORAGE_KEY_SESSIONS);
        const legacyCount = savedSessions ? Number(savedSessions) : 0;
        if (legacyCount > 0) {
          return Array.from({ length: legacyCount }).map((_, i) => ({
            id: `legacy-${i}`,
            duration: 25,
            isLong: false,
            completedAt: new Date().toISOString(),
          }));
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [completedSessionsToday, setCompletedSessionsToday] = useState<number>(() => {
    try {
      const savedDate = localStorage.getItem(STORAGE_KEY_DATE);
      const today = new Date().toISOString().slice(0, 10);
      if (savedDate === today) {
        const savedItems = localStorage.getItem(STORAGE_KEY_SESSION_ITEMS);
        if (savedItems) {
          const parsed = JSON.parse(savedItems);
          if (Array.isArray(parsed)) return parsed.length;
        }
        const saved = localStorage.getItem(STORAGE_KEY_SESSIONS);
        if (saved) return Number(saved);
      }
      return 0;
    } catch {
      return 0;
    }
  });

  const [totalFocusMinutesToday, setTotalFocusMinutesToday] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_MINUTES);
      const savedDate = localStorage.getItem(STORAGE_KEY_DATE);
      const today = new Date().toISOString().slice(0, 10);
      if (savedDate === today && saved) return Number(saved);
      return 0;
    } catch {
      return 0;
    }
  });

  // Play Tibetan bowl / luxury crystalline chime
  const playChime = useCallback(() => {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      // Warm crystalline harmony (C5, G5, E6)
      const freqs = [523.25, 783.99, 1318.51];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);

        gain.gain.setValueAtTime(0.25 / (idx + 1), now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 2.5);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 2.6);
      });
    } catch (e) {
      console.warn('Audio chime could not be played:', e);
    }
  }, [soundEnabled]);

  // Request browser notification permission if not yet decided
  const requestNotificationPermission = useCallback(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    }
  }, []);

  // Send desktop/phone notification when session completes
  const sendCompletionNotification = useCallback(() => {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('JC Studio: Sesja 1h ukończona! ⚡', {
          body: 'Świetna robota! Pełna godzina (60 min) pracy nad zleceniami 3D zaliczona.',
          icon: '/favicon.svg',
        });
      } catch {}
    }
  }, []);

  // Switch Mode (locked to focus)
  const switchMode = useCallback(
    (_newMode?: PomodoroMode) => {
      setMode('focus');
      setIsRunning(false);
      targetEndTimeRef.current = null;
      setTimeLeft(activePreset.focus * 60);
    },
    [activePreset]
  );

  const handleSetSelectedTaskId = useCallback(
    (id: string) => {
      if (isRunning) {
        flushActiveElapsed(true);
        lastTickAtRef.current = Date.now();
      }
      selectedTaskIdRef.current = id;
      setSelectedTaskId(id);
    },
    [isRunning, flushActiveElapsed]
  );

  // Start timer
  const start = useCallback(() => {
    requestNotificationPermission();
    const now = Date.now();
    targetEndTimeRef.current = now + timeLeft * 1000;
    lastTickAtRef.current = now;
    if (selectedTaskIdRef.current) {
      creditTaskSeconds(selectedTaskIdRef.current, 0, { incrementSession: true });
    }
    setIsRunning(true);
  }, [timeLeft, requestNotificationPermission, creditTaskSeconds]);

  // 1-click start/resume for a specific task
  const startForTask = useCallback(
    (taskId: string, meta?: { title: string; price?: number }) => {
      requestNotificationPermission();
      if (isRunning && selectedTaskIdRef.current === taskId) {
        flushActiveElapsed(true);
        if (targetEndTimeRef.current) {
          const remaining = Math.max(0, Math.round((targetEndTimeRef.current - Date.now()) / 1000));
          setTimeLeft(remaining);
          targetEndTimeRef.current = null;
        }
        lastTickAtRef.current = null;
        setIsRunning(false);
        return;
      }
      if (isRunning) {
        flushActiveElapsed(true);
      }
      selectedTaskIdRef.current = taskId;
      setSelectedTaskId(taskId);
      const now = Date.now();
      targetEndTimeRef.current = now + timeLeft * 1000;
      lastTickAtRef.current = now;
      creditTaskSeconds(taskId, 0, { incrementSession: true, fallbackMeta: meta });
      setIsRunning(true);
    },
    [isRunning, timeLeft, requestNotificationPermission, flushActiveElapsed, creditTaskSeconds]
  );

  // Pause timer
  const pause = useCallback(() => {
    flushActiveElapsed(true);
    lastTickAtRef.current = null;
    if (targetEndTimeRef.current) {
      const remaining = Math.max(0, Math.round((targetEndTimeRef.current - Date.now()) / 1000));
      setTimeLeft(remaining);
      targetEndTimeRef.current = null;
    }
    setIsRunning(false);
  }, [flushActiveElapsed]);

  const toggleRunning = useCallback(() => {
    if (isRunning) pause();
    else start();
  }, [isRunning, pause, start]);

  // Reset timer
  const reset = useCallback(() => {
    flushActiveElapsed(true);
    lastTickAtRef.current = null;
    setIsRunning(false);
    targetEndTimeRef.current = null;
    setTimeLeft(getModeSeconds(mode, activePreset));
  }, [mode, activePreset, getModeSeconds, flushActiveElapsed]);

  // Skip to next session (resets to 1h focus)
  const skip = useCallback(() => {
    flushActiveElapsed(true);
    lastTickAtRef.current = null;
    setIsRunning(false);
    targetEndTimeRef.current = null;
    setTimeLeft(activePreset.focus * 60);
  }, [activePreset, flushActiveElapsed]);

  // Select Preset
  const selectPreset = useCallback(
    (preset: Preset) => {
      flushActiveElapsed(true);
      lastTickAtRef.current = null;
      setSelectedPresetId(preset.id);
      setIsRunning(false);
      targetEndTimeRef.current = null;
      setTimeLeft(getModeSeconds(mode, preset));
    },
    [mode, getModeSeconds, flushActiveElapsed]
  );

  // Main background tick effect - runs GLOBALLY across the whole app
  useEffect(() => {
    let interval: any = null;

    if (isRunning) {
      if (!lastTickAtRef.current) {
        lastTickAtRef.current = Date.now();
      }
      interval = setInterval(() => {
        if (!targetEndTimeRef.current) {
          targetEndTimeRef.current = Date.now() + timeLeft * 1000;
        }

        const remaining = Math.max(0, Math.round((targetEndTimeRef.current - Date.now()) / 1000));
        setTimeLeft(remaining);

        // Na bieżąco doliczaj realny czas do wybranego zlecenia
        flushActiveElapsed(remaining <= 0);

        if (remaining <= 0) {
          clearInterval(interval);
          setIsRunning(false);
          targetEndTimeRef.current = null;
          lastTickAtRef.current = null;

          playChime();
          sendCompletionNotification();

          const isLong = true;
          const newItem: CompletedSessionItem = {
            id: `${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
            duration: activePreset.focus,
            isLong,
            completedAt: new Date().toISOString(),
            taskId: selectedTaskIdRef.current || undefined,
          };
          const updatedItems = [...completedSessionItems, newItem];
          setCompletedSessionItems(updatedItems);

          const newSessions = updatedItems.length;
          const newMinutes = totalFocusMinutesToday + activePreset.focus;
          setCompletedSessionsToday(newSessions);
          setTotalFocusMinutesToday(newMinutes);

          try {
            const today = new Date().toISOString().slice(0, 10);
            localStorage.setItem(STORAGE_KEY_DATE, today);
            localStorage.setItem(STORAGE_KEY_SESSION_ITEMS, JSON.stringify(updatedItems));
            localStorage.setItem(STORAGE_KEY_SESSIONS, newSessions.toString());
            localStorage.setItem(STORAGE_KEY_MINUTES, newMinutes.toString());
          } catch {}

          try {
            confetti({
              particleCount: 75,
              spread: 75,
              origin: { y: 0.6 },
              colors: ['#d99b5a', '#f5ede4', '#e6ab6e'],
            });
          } catch {}

          // Reset to 1h for the next session (no breaks!)
          setMode('focus');
          setTimeLeft(activePreset.focus * 60);
        }
      }, 500);
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [
    isRunning,
    timeLeft,
    activePreset,
    completedSessionsToday,
    completedSessionItems,
    totalFocusMinutesToday,
    playChime,
    sendCompletionNotification,
    flushActiveElapsed,
  ]);

  // Global document title update
  useEffect(() => {
    const mins = Math.floor(timeLeft / 60);
    const secs = timeLeft % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    if (isRunning) {
      document.title = `(${formatted}) Praca 1h • JC Studio`;
    } else {
      document.title = 'JC Studio TaskHub';
    }

    return () => {
      document.title = 'JC Studio TaskHub';
    };
  }, [timeLeft, isRunning]);

  // Save active timer state in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY_STATE,
        JSON.stringify({
          mode,
          presetId: selectedPresetId,
          timeLeft,
          isRunning,
          targetEndTime: targetEndTimeRef.current,
          selectedTaskId,
          lastPersistedAt: Date.now(),
        })
      );
    } catch {}
  }, [mode, selectedPresetId, timeLeft, isRunning, selectedTaskId]);

  // Computed values
  const totalModeSeconds = getModeSeconds(mode, activePreset);
  const progressPercent = Math.min(100, Math.max(0, ((totalModeSeconds - timeLeft) / totalModeSeconds) * 100));

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const formattedTime = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const themeColor = '#d99b5a';

  const value: PomodoroContextType = {
    mode,
    activePreset,
    selectedPresetId,
    timeLeft,
    isRunning,
    selectedTaskId,
    soundEnabled,
    completedSessionsToday,
    completedSessionItems,
    totalFocusMinutesToday,
    progressPercent,
    formattedTime,
    themeColor,
    taskTimeLogs,
    start,
    pause,
    toggleRunning,
    reset,
    skip,
    selectPreset,
    switchMode,
    setSelectedTaskId: handleSetSelectedTaskId,
    setSoundEnabled,
    syncTasksMetadata,
    adjustTaskTime,
    setTaskTimeSeconds,
    deleteTaskTimeLog,
    startForTask,
  };

  return <PomodoroContext.Provider value={value}>{children}</PomodoroContext.Provider>;
};

export const usePomodoro = (): PomodoroContextType => {
  const ctx = useContext(PomodoroContext);
  if (!ctx) {
    throw new Error('usePomodoro must be used within a PomodoroProvider');
  }
  return ctx;
};
