import React, { useState } from 'react';
import type { ClientReviewIndexItem, ClientUploadIndexItem, Task } from '../types';
import {
  getClientReviewLocalUrl,
  getClientReviewPublicUrl,
} from '../lib/clientReview';
import {
  getClientUploadLocalUrl,
  getUniversalUploadLocalUrl,
  getUniversalUploadPublicUrl,
} from '../lib/clientUpload';
import { VoiceTaskDetailsButton } from './VoiceTaskDetailsButton';
import {
  Eye,
  FolderOpen,
  FolderPlus,
  Loader2,
  UploadCloud,
  Copy,
  Check,
  ExternalLink,
  Mail,
  Pencil,
  Lock,
  Link2,
  Sparkles,
  FileText,
  Trash2,
} from 'lucide-react';

interface TaskProjectDrawerProps {
  task: Task;
  clientReview?: ClientReviewIndexItem;
  onOpenClientReview?: (task: Task) => void;
  onDeleteClientReview?: (review: ClientReviewIndexItem) => Promise<void> | void;
  clientUpload?: ClientUploadIndexItem;
  onOpenClientUpload?: (upload: ClientUploadIndexItem) => void;
  onDeleteClientUpload?: (token: string) => Promise<void> | void;
  onEdit: (task: Task) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  apiKey?: string;
  onQuickUpdateTask?: (
    taskId: string,
    updates: { price?: number; startDate?: string; dueDate?: string; needsDetails?: boolean }
  ) => void;
  onEnsureDriveFolder?: (task: Task) => Promise<{ ok: boolean; error?: string }>;
}

export const TaskProjectDrawer: React.FC<TaskProjectDrawerProps> = ({
  task,
  clientReview,
  onOpenClientReview,
  onDeleteClientReview,
  clientUpload,
  onOpenClientUpload,
  onDeleteClientUpload,
  onEdit,
  onToggleSubtask,
  apiKey,
  onQuickUpdateTask,
  onEnsureDriveFolder,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [confirmDeleteReview, setConfirmDeleteReview] = useState(false);
  const [isDeletingReview, setIsDeletingReview] = useState(false);
  const [confirmDeleteUpload, setConfirmDeleteUpload] = useState(false);
  const [isDeletingUpload, setIsDeletingUpload] = useState(false);

  const handleDeleteReview = async () => {
    if (!clientReview || !onDeleteClientReview || isDeletingReview) return;
    setIsDeletingReview(true);
    try {
      await onDeleteClientReview(clientReview);
      setConfirmDeleteReview(false);
    } finally {
      setIsDeletingReview(false);
    }
  };

  const handleDeleteUpload = async () => {
    if (!clientUpload || !onDeleteClientUpload || isDeletingUpload) return;
    setIsDeletingUpload(true);
    try {
      await onDeleteClientUpload(clientUpload.token);
      setConfirmDeleteUpload(false);
    } finally {
      setIsDeletingUpload(false);
    }
  };

  const handleEnsureFolder = async () => {
    if (!onEnsureDriveFolder || isCreatingFolder) return;
    setIsCreatingFolder(true);
    setFolderError(null);
    try {
      const res = await onEnsureDriveFolder(task);
      if (res && !res.ok) {
        setFolderError(res.error || 'Nie udało się utworzyć folderu.');
      }
    } catch (err: any) {
      setFolderError(err?.message || 'Błąd połączenia z Dyskiem Google.');
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const isPersonal = task.category === 'personal';
  const universalUploadUrl = getUniversalUploadPublicUrl();
  const completedSubtasks = task.subtasks.filter((s) => s.completed).length;

  const markCopied = (key: string) => {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2200);
  };

  const handleCopyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    markCopied(key);
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`p-3.5 sm:p-4 rounded-2xl border space-y-3.5 animate-in fade-in duration-150 ${
        isPersonal
          ? 'bg-[#231a13] border-[#3d2f24]'
          : 'bg-[#16110d] border-[#2e231c]'
      }`}
    >
      {/* Top bar: Client email, voice fill (if needed), edit settings */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#261d17]">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-mono uppercase tracking-wider text-[#9e8f82] flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-[#d99b5a]" />
            <span>Centrum projektu</span>
          </span>

          {task.clientEmail && (
            <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#1f1813] border border-[#352920] text-[#e7ddd3]">
              <Mail className="w-3 h-3 text-[#7ec29a]" />
              <span className="font-mono text-[10px]">{task.clientEmail}</span>
              <button
                type="button"
                onClick={() => handleCopyText('email', task.clientEmail!)}
                className="ml-1 text-[#9e8f82] hover:text-[#f5ede4]"
                title="Kopiuj e-mail klienta"
              >
                {copiedKey === 'email' ? (
                  <Check className="w-3 h-3 text-[#7ec29a]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
              <a
                href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(task.clientEmail)}&su=${encodeURIComponent(task.title)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#7ec29a] hover:text-[#9ee2b9]"
                title="Napisz maila do klienta w Gmailu"
              >
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          {task.needsDetails && onQuickUpdateTask && (
            <VoiceTaskDetailsButton
              task={task}
              apiKey={apiKey}
              onApplyDetails={onQuickUpdateTask}
              compact
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => onEdit(task)}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#221a14] hover:bg-[#2d2219] border border-[#382b20] text-[11px] text-[#d99b5a] font-medium transition-colors"
        >
          <Pencil className="w-3 h-3" />
          <span>Edytuj ustawienia</span>
        </button>
      </div>

      {/* Main 3-column studio links grid (hidden only for personal errands) */}
      {!isPersonal && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* 1. Panel Korekt */}
          <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] p-3.5 space-y-2.5 flex flex-col justify-between min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
              <span className="text-xs font-medium text-[#f5ede4] flex items-center gap-1.5 whitespace-nowrap">
                <Eye className="w-3.5 h-3.5 text-[#d99b5a] shrink-0" />
                <span>Panel korekt</span>
              </span>
              {clientReview && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono border shrink-0 whitespace-nowrap ${
                    clientReview.status === 'approved'
                      ? 'bg-[#7ec29a]/15 text-[#9ee2b9] border-[#7ec29a]/35'
                      : clientReview.status === 'changes_requested'
                      ? 'bg-[#e07a68]/20 text-[#f5b4a8] border-[#e07a68]/40'
                      : 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/35'
                  }`}
                >
                  {clientReview.status === 'approved'
                    ? 'Zaakceptowany ✓'
                    : clientReview.status === 'changes_requested'
                    ? `Uwagi (${clientReview.openCommentsCount})`
                    : clientReview.shotsCount > 0
                    ? `R${clientReview.currentRound} • ${clientReview.approvedShotsCount}/${clientReview.shotsCount} ujęć`
                    : `R${clientReview.currentRound} • 0 ujęć`}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenClientReview && (
                <button
                  type="button"
                  onClick={() => onOpenClientReview(task)}
                  className="px-3 py-1.5 rounded-lg bg-[#241b14] hover:bg-[#31241b] border border-[#3a2c22] text-[11px] font-medium text-[#f5ede4] transition-colors"
                >
                  {clientReview ? 'Zarządzaj / Ujęcia' : 'Utwórz panel korekt'}
                </button>
              )}
              {clientReview && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText('review_link', getClientReviewPublicUrl(clientReview.token))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[11px] text-[#f1c38e]"
                    title="Kopiuj publiczny link do panelu korekt"
                  >
                    {copiedKey === 'review_link' ? (
                      <Check className="w-3 h-3 text-[#7ec29a]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedKey === 'review_link' ? 'Skopiowano' : 'Kopiuj link'}</span>
                  </button>
                  <a
                    href={getClientReviewLocalUrl(clientReview.token)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4]"
                    title="Otwórz podgląd jako klient"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  {onDeleteClientReview && (
                    confirmDeleteReview ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isDeletingReview}
                          onClick={handleDeleteReview}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#e07a68]/20 hover:bg-[#e07a68]/30 border border-[#e07a68]/50 text-[10px] font-medium text-[#f5b4a8] transition-colors disabled:opacity-50"
                          title="Potwierdź usunięcie strony korekt"
                        >
                          {isDeletingReview ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>Usuń?</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeletingReview}
                          onClick={() => setConfirmDeleteReview(false)}
                          className="px-1.5 py-1 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[10px] text-[#9e8f82] hover:text-[#f5ede4]"
                        >
                          Anuluj
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReview(true)}
                        className="p-1.5 rounded-lg bg-[#1a1410] hover:bg-[#2a1412] border border-[#2e231c] hover:border-[#e07a68]/45 text-[#8a7c70] hover:text-[#e07a68] transition-colors"
                        title="Usuń stronę korekt dla tego zlecenia"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </>
              )}
            </div>
          </div>

          {/* 2. Dysk Google (Folder główny + 4 podfoldery) */}
          <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] p-3.5 space-y-2.5 flex flex-col justify-between min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
              <span className="text-xs font-medium text-[#f5ede4] flex items-center gap-1.5 whitespace-nowrap">
                <FolderOpen className="w-3.5 h-3.5 text-[#7ec29a] shrink-0" />
                <span>Dysk Google</span>
              </span>
              {task.driveFolderUrl && (
                <a
                  href={task.driveFolderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-[#7ec29a] hover:underline"
                >
                  <span>Folder główny</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>

            {task.driveFolderUrl ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {task.driveSubfolders?.dokumentacja && (
                  <a
                    href={task.driveSubfolders.dokumentacja}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1a1410] hover:bg-[#251c16] border border-[#d99b5a]/30 text-[10px] text-[#f1c38e]"
                    title="Dokumentacja (tylko Twoje konta)"
                  >
                    <Lock className="w-2.5 h-2.5" />
                    <span>Dokumentacja</span>
                  </a>
                )}
                {task.driveSubfolders?.ujeciaWstepne && (
                  <a
                    href={task.driveSubfolders.ujeciaWstepne}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1a1410] hover:bg-[#251c16] border border-[#7ec29a]/30 text-[10px] text-[#9ee2b9]"
                    title="Ujęcia wstępne (auto-sync do Panelu Korekt)"
                  >
                    <Link2 className="w-2.5 h-2.5" />
                    <span>Wstępne</span>
                  </a>
                )}
                {task.driveSubfolders?.korekty && (
                  <a
                    href={task.driveSubfolders.korekty}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1a1410] hover:bg-[#251c16] border border-[#7ec29a]/30 text-[10px] text-[#9ee2b9]"
                    title="Korekty (auto-sync do Rundy 2+)"
                  >
                    <Link2 className="w-2.5 h-2.5" />
                    <span>Korekty</span>
                  </a>
                )}
                {task.driveSubfolders?.ujeciaFinalne && (
                  <a
                    href={task.driveSubfolders.ujeciaFinalne}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/40 text-[10px] font-semibold text-[#9ee2b9]"
                    title="Ujęcia finalne 4K"
                  >
                    <FolderOpen className="w-2.5 h-2.5" />
                    <span>Finalne</span>
                  </a>
                )}
                {!task.driveSubfolders && (
                  <a
                    href={task.driveFolderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/35 text-[11px] font-medium text-[#9ee2b9]"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Otwórz folder na Dysku Google</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ) : onEnsureDriveFolder ? (
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={isCreatingFolder}
                  onClick={handleEnsureFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/40 text-[11px] font-medium text-[#9ee2b9] transition-all active:scale-95 disabled:opacity-50"
                  title="Tworzy na Dysku Google folder projektu oraz 4 podfoldery (Dokumentacja, Ujęcia wstępne, Korekty, Ujęcia finalne)"
                >
                  {isCreatingFolder ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderPlus className="w-3.5 h-3.5" />
                  )}
                  <span>{isCreatingFolder ? 'Tworzenie...' : 'Utwórz folder na Dysku'}</span>
                </button>
                {folderError && (
                  <p className="text-[10px] text-[#f19b8c]">{folderError}</p>
                )}
              </div>
            ) : null}
          </div>

          {/* 3. Odbiór materiałów od klienta (/upload) */}
          <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] p-3.5 space-y-2.5 flex flex-col justify-between min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
              <span className="text-xs font-medium text-[#f5ede4] flex items-center gap-1.5 whitespace-nowrap">
                <UploadCloud className="w-3.5 h-3.5 text-[#7ec29a] shrink-0" />
                <span>Materiały (/upload)</span>
              </span>
              {clientUpload && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono border shrink-0 whitespace-nowrap ${
                    clientUpload.status === 'received' || clientUpload.filesCount > 0
                      ? 'bg-[#7ec29a]/15 text-[#9ee2b9] border-[#7ec29a]/35'
                      : 'bg-[#d99b5a]/15 text-[#f1c38e] border-[#d99b5a]/35'
                  }`}
                >
                  {clientUpload.status === 'received' || clientUpload.filesCount > 0
                    ? `Otrzymano (${clientUpload.filesCount})`
                    : 'Czeka na pliki'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {clientUpload && onOpenClientUpload && (
                <button
                  type="button"
                  onClick={() => onOpenClientUpload(clientUpload)}
                  className="px-3 py-1.5 rounded-lg bg-[#241b14] hover:bg-[#31241b] border border-[#3a2c22] text-[11px] font-medium text-[#f5ede4] transition-colors"
                >
                  Pliki
                </button>
              )}
              <button
                type="button"
                onClick={() => handleCopyText('upload_link', universalUploadUrl)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[11px] text-[#f5ede4]"
                title="Kopiuj link do formularza /upload"
              >
                {copiedKey === 'upload_link' ? (
                  <Check className="w-3 h-3 text-[#7ec29a]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedKey === 'upload_link' ? 'Skopiowano' : 'Kopiuj link'}</span>
              </button>
              <a
                href={clientUpload ? getClientUploadLocalUrl(clientUpload.token) : getUniversalUploadLocalUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1.5 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4]"
                title="Otwórz podgląd formularza /upload"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              {clientUpload && onDeleteClientUpload && (
                confirmDeleteUpload ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={isDeletingUpload}
                      onClick={handleDeleteUpload}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#e07a68]/20 hover:bg-[#e07a68]/30 border border-[#e07a68]/50 text-[10px] font-medium text-[#f5b4a8] transition-colors disabled:opacity-50"
                      title="Usuń wpis odbioru materiałów (pliki na Dysku pozostaną nietknięte)"
                    >
                      {isDeletingUpload ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Trash2 className="w-3 h-3" />
                      )}
                      <span>Usuń?</span>
                    </button>
                    <button
                      type="button"
                      disabled={isDeletingUpload}
                      onClick={() => setConfirmDeleteUpload(false)}
                      className="px-1.5 py-1 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[10px] text-[#9e8f82] hover:text-[#f5ede4]"
                    >
                      Anuluj
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteUpload(true)}
                    className="p-1.5 rounded-lg bg-[#1a1410] hover:bg-[#2a1412] border border-[#2e231c] hover:border-[#e07a68]/45 text-[#8a7c70] hover:text-[#e07a68] transition-colors"
                    title="Usuń wpis odbioru materiałów (pliki na Dysku pozostaną nietknięte)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full Notes / Client Guidelines */}
      {task.notes && (
        <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] px-3 py-2.5 space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[#9e8f82] flex items-center gap-1">
            <FileText className="w-3 h-3 text-[#d99b5a]" />
            <span>Notatki i wytyczne</span>
          </div>
          <p className="text-xs text-[#e7ddd3] whitespace-pre-wrap leading-relaxed break-words">
            {task.notes}
          </p>
        </div>
      )}

      {/* Subtasks (if any) */}
      {task.subtasks.length > 0 && (
        <div className="space-y-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#9e8f82] block">
            Etapy i podzadania ({completedSubtasks}/{task.subtasks.length}):
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
            {task.subtasks.map((st) => (
              <label
                key={st.id}
                className="flex items-center gap-2 p-2 rounded-xl bg-[#1c1510] border border-[#2e231c] hover:border-[#3d2f24] transition-colors cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={st.completed}
                  onChange={() => onToggleSubtask(task.id, st.id)}
                  className="w-3.5 h-3.5 rounded accent-[#d99b5a] cursor-pointer"
                />
                <span
                  className={`text-xs ${
                    st.completed ? 'line-through text-[#7a6b5e]' : 'text-[#f5ede4]'
                  }`}
                >
                  {st.title}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
