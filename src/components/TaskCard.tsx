import React, { useState, useRef, useEffect } from 'react';
import type { Task, Priority, Status, ClientReviewIndexItem, ClientUploadIndexItem } from '../types';
import { getInitialPreviewsInfo } from '../utils/initialPreviews';
import {
  Calendar,
  AlertCircle,
  MoreVertical,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Trash2,
  Edit2,
  ListTodo,
  DollarSign,
  Check,
  MessageSquare,
  RotateCcw,
  Eye,
  FolderOpen,
  FileText,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { getTaskRolloverInfo } from '../utils/taskRollover';
import { VoiceTaskDetailsButton } from './VoiceTaskDetailsButton';
import { TaskProjectDrawer } from './TaskProjectDrawer';

interface TaskCardProps {
  task: Task;
  onToggleStatus: (id: string) => void;
  onTogglePaid?: (id: string) => void;
  onUpdateStatus: (id: string, status: Status) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => void;
  onToggleWaitingForFeedback?: (id: string) => void;
  clientReview?: ClientReviewIndexItem;
  onOpenClientReview?: (task: Task) => void;
  onDeleteClientReview?: (review: ClientReviewIndexItem) => Promise<void> | void;
  clientUpload?: ClientUploadIndexItem;
  onOpenClientUpload?: (upload: ClientUploadIndexItem) => void;
  onDeleteClientUpload?: (token: string) => Promise<void> | void;
  apiKey?: string;
  onQuickUpdateTask?: (
    taskId: string,
    updates: { price?: number; startDate?: string; dueDate?: string; needsDetails?: boolean }
  ) => void;
  onEnsureDriveFolder?: (task: Task) => Promise<{ ok: boolean; error?: string }>;
}

const PRIORITY_CONFIG: Record<Priority, { label: string; color: string; badge: string }> = {
  urgent: { label: 'Pilne', color: 'text-[#e07a68]', badge: 'bg-[#e07a68]/15 text-[#f19b8c] border-[#e07a68]/30' },
  high: { label: 'Wysoki', color: 'text-[#d99b5a]', badge: 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/30' },
  medium: { label: 'Średni', color: 'text-[#8c9db5]', badge: 'bg-[#8c9db5]/15 text-[#b9cbe0] border-[#8c9db5]/30' },
  low: { label: 'Niski', color: 'text-[#9e8f82]', badge: 'bg-[#251b14] text-[#9e8f82] border-[#382b20]' },
};

function getDaysRemainingInfo(
  dueDate?: string,
  dueTime?: string,
  isDone?: boolean,
  isPaid?: boolean
): { text: string; className: string } | null {
  if (isPaid) {
    return {
      text: dueTime ? `opłacone • godz. ${dueTime}` : 'opłacone',
      className: 'text-[#7ec29a]',
    };
  }
  if (isDone) {
    return {
      text: dueTime ? `gotowe • godz. ${dueTime}` : 'gotowe',
      className: 'text-[#7ec29a]',
    };
  }
  if (!dueDate) {
    if (dueTime) return { text: `godz. ${dueTime}`, className: 'text-[#d99b5a]' };
    return null;
  }
  const parts = dueDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) {
    if (dueTime) return { text: `godz. ${dueTime}`, className: 'text-[#d99b5a]' };
    return null;
  }
  const due = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  let label = '';
  let className = 'text-[#d99b5a]';
  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    label = abs === 1 ? '1 dzień po terminie' : `${abs} dni po terminie`;
    className = 'text-[#e07a68] font-semibold';
  } else if (diffDays === 0) {
    label = 'termin dzisiaj';
    className = 'text-[#e07a68] font-semibold';
  } else if (diffDays === 1) {
    label = 'został 1 dzień (jutro)';
    className = 'text-[#d99b5a] font-semibold';
  } else {
    const lastDigit = diffDays % 10;
    const lastTwo = diffDays % 100;
    label =
      lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 10 || lastTwo >= 20)
        ? `zostały ${diffDays} dni`
        : `zostało ${diffDays} dni`;
  }
  if (dueTime) label = `${label} • godz. ${dueTime}`;
  return { text: label, className };
}

export const TaskCard: React.FC<TaskCardProps> = ({
  task,
  onToggleStatus,
  onTogglePaid,
  onUpdateStatus,
  onToggleSubtask,
  onEdit,
  onDelete,
  onToggleWaitingForFeedback,
  clientReview,
  onOpenClientReview,
  onDeleteClientReview,
  clientUpload,
  onOpenClientUpload,
  onDeleteClientUpload,
  apiKey,
  onQuickUpdateTask,
  onEnsureDriveFolder,
}) => {
  const [showSubtasks, setShowSubtasks] = useState(false);
  const [showProjectDrawer, setShowProjectDrawer] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Close 3-dots menu when tapping/clicking anywhere outside (works reliably even inside backdrop-filter cards)
  useEffect(() => {
    if (!showMenu) return;

    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMenu(false);
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showMenu]);

  const isDone = task.status === 'done';
  const isPaid = Boolean(task.isPaid || task.status === 'paid');
  const priority = PRIORITY_CONFIG[task.priority];

  const completedSubtasks = task.subtasks.filter((s) => s.completed).length;
  const totalSubtasks = task.subtasks.length;
  const progressPercent = totalSubtasks > 0 ? Math.round((completedSubtasks / totalSubtasks) * 100) : 0;

  const handleToggle = () => {
    if (!isDone && !isPaid) {
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.8 },
        colors: ['#f5ede4', '#d99b5a', '#7ec29a', '#c88d51'],
      });
    }
    onToggleStatus(task.id);
  };

  const isToday = task.dueDate === new Date().toISOString().split('T')[0];
  const isPast = task.dueDate && task.dueDate < new Date().toISOString().split('T')[0] && !isDone && !isPaid;
  const daysRemaining = getDaysRemainingInfo(task.dueDate, task.dueTime, isDone, isPaid);

  return (
    <div
      className={`group relative rounded-3xl border transition-all duration-200 card-hover-lift glass-panel p-4 sm:p-5 shadow-2xl ${
        task.isWaitingForFeedback && !isDone && !isPaid
          ? 'border-[#8a5cb8]/50 bg-[#1c1324]/90 hover:bg-[#251930] shadow-[#8a5cb8]/10'
          : task.category === 'personal'
          ? isPaid
            ? 'border-[#7ec29a]/40 bg-[#28211a]'
            : isDone
            ? 'border-[#7ec29a]/30 bg-[#241d17] opacity-75 hover:opacity-95'
            : 'border-[#7ec29a]/50 bg-[#35291e] hover:bg-[#423326]'
          : isPaid
          ? 'border-[#7ec29a]/40 bg-[#1e1913]/90'
          : isDone
          ? 'border-[#2e231c]/60 opacity-60 hover:opacity-90'
          : task.status === 'todo'
          ? 'border-[#a855f7]/40 bg-[#1a141f]/90 hover:border-[#a855f7]/60'
          : 'border-[#2b211a]'
      } ${showMenu ? 'z-40' : 'z-0'}`}
    >
      {/* Row 1: Expand Arrow + Clean Title + Action Icons (Mail & Menu) */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 flex-1 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowProjectDrawer((prev) => !prev);
            }}
            className={`mt-0.5 p-1 rounded-lg transition-all shrink-0 ${
              showProjectDrawer
                ? 'bg-[#2a1f18] text-[#d99b5a]'
                : 'text-[#8a7c70] hover:text-[#f5ede4] hover:bg-[#251b14]'
            }`}
            title={showProjectDrawer ? 'Zwiń panel projektu' : 'Rozwiń linki, Dysk Google, korekty i ustawienia projektu'}
          >
            {showProjectDrawer ? (
              <ChevronDown className="w-4 h-4 text-[#d99b5a]" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </button>
          <h3
            className={`text-base font-medium leading-snug break-words flex-1 min-w-0 pt-0.5 transition-all ${
              isDone
                ? 'line-through text-[#7a6b5e]'
                : 'text-[#f5ede4]'
            }`}
          >
            {task.title}
          </h3>
        </div>

        {/* Right action buttons: Quick Edit & Menu */}
        <div className="flex items-center gap-0.5 relative shrink-0 -mr-1 -mt-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(task);
            }}
            title="Edytuj zlecenie"
            className="p-2 rounded-full text-[#9e8f82] hover:text-[#d99b5a] hover:bg-[#251b14] transition-colors"
          >
            <Edit2 className="w-3.5 h-3.5" />
          </button>

          <div ref={menuContainerRef} className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowMenu((prev) => !prev);
              }}
              className="p-2 rounded-full text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {showMenu && (
              <div className="absolute right-0 top-9 z-50 w-52 rounded-2xl glass-panel border border-[#382b20] shadow-2xl py-1.5 text-xs text-[#f5ede4]">
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onEdit(task);
                  }}
                  className="flex items-center gap-2.5 w-full px-3.5 py-2 hover:bg-[#251b14] text-left transition-colors"
                >
                  <Edit2 className="w-4 h-4 text-[#9e8f82]" />
                  <span>Edytuj zlecenie</span>
                </button>

                {task.category !== 'personal' && onOpenClientReview && (
                  <button
                    onClick={() => {
                      setShowMenu(false);
                      onOpenClientReview(task);
                    }}
                    className="flex items-center gap-2.5 w-full px-3.5 py-2 hover:bg-[#251b14] text-left transition-colors text-[#9ee2b9]"
                  >
                    <Eye className="w-4 h-4 text-[#7ec29a]" />
                    <span>
                      {clientReview
                        ? `Podgląd klienta (R${clientReview.currentRound})`
                        : 'Podgląd dla klienta'}
                    </span>
                  </button>
                )}

                {onToggleWaitingForFeedback && !isDone && !isPaid && (
                  <button
                    onClick={() => {
                      setShowMenu(false);
                      onToggleWaitingForFeedback(task.id);
                    }}
                    className="flex items-center gap-2.5 w-full px-3.5 py-2 hover:bg-[#251b14] text-left transition-colors text-[#d8b4fe]"
                  >
                    <MessageSquare className="w-4 h-4 text-[#c084fc]" />
                    <span>{task.isWaitingForFeedback ? 'Wyłącz: Czekam na uwagi' : 'Włącz: Czekam na uwagi'}</span>
                  </button>
                )}

                {onTogglePaid && (
                  <>
                    <div className="border-t border-[#2e231c] my-1" />
                    <button
                      onClick={() => {
                        setShowMenu(false);
                        onTogglePaid(task.id);
                      }}
                      className={`flex items-center gap-2.5 w-full px-3.5 py-2 hover:bg-[#251b14] text-left transition-colors ${
                        isPaid ? 'text-[#7ec29a]' : 'text-[#f5ede4]'
                      }`}
                    >
                      <DollarSign className="w-4 h-4 text-[#7ec29a]" />
                      <span>{isPaid ? 'Oznacz jako nieopłacone' : 'Oznacz jako opłacone ✓'}</span>
                    </button>
                  </>
                )}

                <div className="border-t border-[#2e231c] my-1" />

                <div className="px-3.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[#9e8f82]">
                  Status realizacji
                </div>
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onUpdateStatus(task.id, 'todo');
                  }}
                  className={`w-full text-left px-3.5 py-1.5 hover:bg-[#251b14] ${
                    task.status === 'todo' ? 'text-[#c084fc] font-semibold' : 'text-[#9e8f82]'
                  }`}
                >
                  📋 Do decyzji (klient się zastanawia)
                </button>
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onUpdateStatus(task.id, 'in_progress');
                  }}
                  className={`w-full text-left px-3.5 py-1.5 hover:bg-[#251b14] ${
                    task.status === 'in_progress' ? 'text-[#d99b5a] font-semibold' : 'text-[#9e8f82]'
                  }`}
                >
                  ⚡ W toku
                </button>
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onUpdateStatus(task.id, 'done');
                  }}
                  className={`w-full text-left px-3.5 py-1.5 hover:bg-[#251b14] ${
                    task.status === 'done' ? 'text-[#7ec29a] font-semibold' : 'text-[#9e8f82]'
                  }`}
                >
                  ✓ Gotowe
                </button>

                <div className="border-t border-[#2e231c] my-1" />

                <button
                  onClick={() => {
                    setShowMenu(false);
                    onDelete(task.id);
                  }}
                  className="flex items-center gap-2.5 w-full px-3.5 py-2 hover:bg-[#e07a68]/15 text-[#e07a68] text-left transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Usuń zlecenie</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {(task.needsDetails || task.driveFolderUrl || task.driveSubfolders?.dokumentacja) && (
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          {task.needsDetails && onQuickUpdateTask && (
            <VoiceTaskDetailsButton
              task={task}
              apiKey={apiKey}
              onApplyDetails={onQuickUpdateTask}
            />
          )}
          {task.driveFolderUrl && (
            <a
              href={task.driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/35 hover:bg-[#7ec29a]/25 transition-colors"
            >
              <FolderOpen className="w-3 h-3" />
              <span>Folder na Dysku Google</span>
            </a>
          )}
          {task.driveSubfolders?.dokumentacja && (
            <a
              href={task.driveSubfolders.dokumentacja}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              title="Otwórz podfolder Dokumentacja na Dysku Google"
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#d99b5a]/15 text-[#f1c38e] border border-[#d99b5a]/35 hover:bg-[#d99b5a]/25 transition-colors"
            >
              <FileText className="w-3 h-3" />
              <span>Dokumentacja</span>
            </a>
          )}
        </div>
      )}

      {task.description && (
        <p className="mt-1 text-sm text-[#9e8f82] line-clamp-2 leading-relaxed font-light">
          {task.description}
        </p>
      )}

      {task.notes && (
        <div className="mt-2 text-xs text-[#f5ede4] bg-[#251b14]/90 px-3 py-2 rounded-2xl border border-[#382b20]">
          💡 {task.notes}
        </div>
      )}

      {/* Row 2: Compact Symbol Toggles (left) + Green Price Pill (right) */}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleToggle();
            }}
            aria-label={isDone ? 'Oznacz jako w toku' : 'Oznacz jako gotowe'}
            title={isDone ? 'Gotowe — kliknij, aby cofnąć' : 'Oznacz jako gotowe'}
            className={`w-11 h-8 rounded-xl border flex items-center justify-center transition-all active:scale-95 ${
              isDone
                ? 'bg-[#7ec29a]/25 text-[#9ee2b9] border-[#7ec29a]/60 shadow-sm shadow-[#7ec29a]/20'
                : 'bg-[#18120e] text-[#9e8f82] border-[#2e231c] hover:border-[#7ec29a]/40 hover:text-[#f5ede4]'
            }`}
          >
            <Check className={`w-4 h-4 ${isDone ? 'stroke-[2.75] text-[#7ec29a]' : 'stroke-[2]'}`} />
          </button>

          {onTogglePaid && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!isPaid) {
                  confetti({
                    particleCount: 50,
                    spread: 60,
                    origin: { y: 0.8 },
                    colors: ['#f5ede4', '#d99b5a', '#7ec29a', '#c88d51'],
                  });
                }
                onTogglePaid(task.id);
              }}
              aria-label={isPaid ? 'Cofnij status opłacone' : 'Oznacz jako opłacone'}
              title={isPaid ? 'Opłacone — kliknij, aby cofnąć' : 'Oznacz jako opłacone'}
              className={`w-11 h-8 rounded-xl border flex items-center justify-center transition-all active:scale-95 ${
                isPaid
                  ? 'bg-[#7ec29a]/25 text-[#9ee2b9] border-[#7ec29a]/60 shadow-sm shadow-[#7ec29a]/20'
                  : 'bg-[#18120e] text-[#9e8f82] border-[#2e231c] hover:border-[#d99b5a]/40 hover:text-[#f1c38e]'
              }`}
            >
              <DollarSign className={`w-4 h-4 ${isPaid ? 'stroke-[2.5] text-[#7ec29a]' : ''}`} />
            </button>
          )}

          {onToggleWaitingForFeedback && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleWaitingForFeedback(task.id);
              }}
              aria-label="Czekam na uwagi"
              title={
                task.isWaitingForFeedback
                  ? 'Czekam na uwagi — kliknij, aby wyłączyć'
                  : 'Włącz: Czekam na uwagi klienta'
              }
              className={`w-11 h-8 rounded-xl border flex items-center justify-center transition-all active:scale-95 ${
                task.isWaitingForFeedback
                  ? 'bg-[#7c3aed]/25 text-[#e9d5ff] border-[#a855f7]/60 shadow-sm shadow-[#a855f7]/20'
                  : 'bg-[#18120e] text-[#9e8f82] border-[#2e231c] hover:border-[#a855f7]/40 hover:text-[#d8b4fe]'
              }`}
            >
              <MessageSquare className={`w-3.5 h-3.5 ${task.isWaitingForFeedback ? 'text-[#c084fc]' : ''}`} />
            </button>
          )}

          {task.category !== 'personal' && onOpenClientReview && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenClientReview(task);
              }}
              aria-label="Podgląd dla klienta"
              title={
                clientReview
                  ? `Podgląd klienta (Runda ${clientReview.currentRound})`
                  : 'Utwórz prywatny podgląd dla klienta'
              }
              className={`h-8 px-2.5 rounded-xl border flex items-center justify-center gap-1 text-[11px] font-mono transition-all active:scale-95 ${
                clientReview?.status === 'approved'
                  ? 'bg-[#7ec29a]/20 text-[#9ee2b9] border-[#7ec29a]/50'
                  : clientReview?.status === 'changes_requested'
                  ? 'bg-[#e07a68]/20 text-[#f5b4a8] border-[#e07a68]/50'
                  : clientReview
                  ? 'bg-[#d99b5a]/20 text-[#f1c38e] border-[#d99b5a]/50'
                  : 'bg-[#18120e] text-[#9e8f82] border-[#2e231c] hover:border-[#d99b5a]/40 hover:text-[#f1c38e]'
              }`}
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              {clientReview && (
                <span>
                  {clientReview.status === 'approved'
                    ? '✓'
                    : clientReview.status === 'changes_requested'
                    ? clientReview.openCommentsCount
                    : `R${clientReview.currentRound}`}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Green Price Pill on the right */}
        {task.price !== undefined && task.price !== null && (
          <span
            className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium font-mono bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/35 privacy-mask whitespace-nowrap shrink-0"
            title="Kwota zlecenia"
          >
            {Number(task.price).toLocaleString('pl-PL')} zł
          </span>
        )}
      </div>

      {/* Row 3: Priority + End Date right next to Wstępne */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
        {/* Wskaźnik przeniesienia z poprzedniego miesiąca */}
        {(() => {
          const rollover = getTaskRolloverInfo(task);
          if (!rollover.isCarriedOver) return null;
          return (
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-mono bg-[#8b5cf6]/20 text-[#d8b4fe] border-[#a855f7]/40 shadow-sm shadow-[#8b5cf6]/10 whitespace-nowrap"
              title={`Zlecenie nieukończone w poprzednim miesiącu (${rollover.originMonthName}) – automatycznie przeniesione do bieżącego rozliczenia`}
            >
              <RotateCcw className="w-3 h-3 text-[#c084fc]" />
              Przeniesione z: {rollover.originMonthName}
            </span>
          );
        })()}

        {/* Show status badge ONLY for 'Do decyzji' */}
        {task.status === 'todo' && (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-medium bg-[#9333ea]/20 text-[#e9d5ff] border-[#a855f7]/40 whitespace-nowrap">
            📋 Do decyzji
          </span>
        )}

        {/* Priority */}
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${priority.badge}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${priority.color} bg-current`} />
          {priority.label}
        </span>

        {/* Date Range + Days Remaining + Initial Previews */}
        <div className="inline-flex items-center gap-1.5 flex-wrap">
          {(task.startDate || task.dueDate) && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-mono whitespace-nowrap ${
                isPast
                  ? 'bg-[#e07a68]/15 text-[#f19b8c] border-[#e07a68]/30 font-semibold'
                  : isToday
                  ? 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/30'
                  : 'bg-[#251b14] text-[#c4b5a5] border-[#382b20]'
              }`}
              title="Zakres dat realizacji (start → termin końcowy)"
            >
              {isPast ? <AlertCircle className="w-3 h-3 shrink-0" /> : <Calendar className="w-3 h-3 shrink-0" />}
              {task.startDate && task.dueDate && task.startDate !== task.dueDate
                ? `${task.startDate} → ${task.dueDate}`
                : isToday
                ? 'Dzisiaj'
                : task.dueDate || task.startDate}
            </span>
          )}

          {daysRemaining && (
            <span className={`text-[11px] font-mono whitespace-nowrap px-1 ${daysRemaining.className}`}>
              {daysRemaining.text}
            </span>
          )}

          {task.category !== 'personal' && !isDone && !isPaid && (() => {
            const previewInfo = getInitialPreviewsInfo(task);
            if (!previewInfo.isApplicable) return null;
            return (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-mono whitespace-nowrap ${
                  previewInfo.isPast
                    ? 'bg-[#e07a68]/15 text-[#f19b8c] border-[#e07a68]/30 font-semibold'
                    : previewInfo.isToday
                    ? 'bg-[#d99b5a]/25 text-[#f1c38e] border-[#d99b5a]/50 font-semibold animate-pulse'
                    : 'bg-[#2a1e16] text-[#d99b5a] border-[#d99b5a]/30'
                }`}
                title={`Ujęcia wstępne: termin oddania ${previewInfo.previewDateFullFormatted} (${previewInfo.businessDays} dni robocze dla kwoty ${previewInfo.priceThresholdText})`}
              >
                <span>
                  📸 Wstępne: {previewInfo.previewDateFormatted} ({previewInfo.businessDays}d)
                </span>
              </span>
            );
          })()}
        </div>

        {/* Subtask count badge */}
        {totalSubtasks > 0 && (
          <button
            onClick={() => setShowSubtasks(!showSubtasks)}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#251b14] hover:bg-[#322319] text-[#9e8f82] hover:text-[#f5ede4] border border-[#382b20] transition-colors text-[11px] whitespace-nowrap"
          >
            <ListTodo className="w-3.5 h-3.5 text-[#d99b5a]" />
            <span>
              {completedSubtasks}/{totalSubtasks}
            </span>
            {showSubtasks ? (
              <ChevronUp className="w-3 h-3 text-[#9e8f82]" />
            ) : (
              <ChevronDown className="w-3 h-3 text-[#9e8f82]" />
            )}
          </button>
        )}
      </div>

      {/* Subtasks progress bar */}
      {totalSubtasks > 0 && (
        <div className="mt-2.5 w-full bg-[#251b14] rounded-full h-1.5 overflow-hidden">
          <div
            className="bg-[#f5ede4] h-1.5 rounded-full transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}

      {/* Expandable Project Links & Settings Drawer */}
      {showProjectDrawer && (
        <div className="mt-3">
          <TaskProjectDrawer
            task={task}
            clientReview={clientReview}
            onOpenClientReview={onOpenClientReview}
            onDeleteClientReview={onDeleteClientReview}
            clientUpload={clientUpload}
            onOpenClientUpload={onOpenClientUpload}
            onDeleteClientUpload={onDeleteClientUpload}
            onEdit={onEdit}
            onToggleSubtask={onToggleSubtask}
            apiKey={apiKey}
            onQuickUpdateTask={onQuickUpdateTask}
            onEnsureDriveFolder={onEnsureDriveFolder}
          />
        </div>
      )}

      {/* Subtasks expand list (when drawer is closed) */}
      {!showProjectDrawer && showSubtasks && totalSubtasks > 0 && (
        <div className="mt-3 space-y-1.5 pl-2 border-l border-[#382b20]">
          {task.subtasks.map((st) => (
            <div
              key={st.id}
              onClick={() => onToggleSubtask(task.id, st.id)}
              className="flex items-center gap-2 text-xs text-[#9e8f82] cursor-pointer hover:text-[#f5ede4] py-0.5"
            >
              <input
                type="checkbox"
                checked={st.completed}
                onChange={() => {}}
                className="rounded border-[#382b20] bg-[#251b14] text-[#d99b5a] focus:ring-0 cursor-pointer"
              />
              <span className={st.completed ? 'line-through text-[#7a6b5e]' : ''}>{st.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
