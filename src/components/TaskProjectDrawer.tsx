import React, { useState } from 'react';
import type { ClientReviewIndexItem, Task } from '../types';
import {
  copyRichEmailToClipboard,
  getClientReviewLocalUrl,
  getClientReviewPublicUrl,
  renderClientEmailFormats,
  REVIEW_LINK_PLACEHOLDER,
} from '../lib/clientReview';
import {
  buildUniversalUploadEmailTemplates,
  getUniversalUploadPublicUrl,
} from '../lib/clientUpload';
import { VoiceTaskDetailsButton } from './VoiceTaskDetailsButton';
import {
  Eye,
  FolderOpen,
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
} from 'lucide-react';

interface TaskProjectDrawerProps {
  task: Task;
  clientReview?: ClientReviewIndexItem;
  onOpenClientReview?: (task: Task) => void;
  onEdit: (task: Task) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  apiKey?: string;
  onQuickUpdateTask?: (
    taskId: string,
    updates: { price?: number; startDate?: string; dueDate?: string; needsDetails?: boolean }
  ) => void;
}

export const TaskProjectDrawer: React.FC<TaskProjectDrawerProps> = ({
  task,
  clientReview,
  onOpenClientReview,
  onEdit,
  onToggleSubtask,
  apiKey,
  onQuickUpdateTask,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const handleSendUploadGmail = async () => {
    const tpl = buildUniversalUploadEmailTemplates()[0];
    const bodyWithPlaceholder = `${tpl.bodyBefore}\n👉 ${REVIEW_LINK_PLACEHOLDER}\n\n${tpl.bodyAfter}`;
    const { html, plain } = renderClientEmailFormats(
      bodyWithPlaceholder,
      universalUploadUrl,
      tpl.linkLabel
    );
    await copyRichEmailToClipboard(html, plain);
    markCopied('upload_gmail');
    const toParam = task.clientEmail ? `&to=${encodeURIComponent(task.clientEmail)}` : '';
    window.open(
      `https://mail.google.com/mail/?view=cm&fs=1${toParam}&su=${encodeURIComponent(tpl.subject)}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const handleSendFinalGmail = async () => {
    const finalUrl = task.driveSubfolders?.ujeciaFinalne;
    if (!finalUrl) return;
    const subject = `Finalne wizualizacje 4K – ${task.title}`;
    const bodyText = `Dzień dobry,\n\ndziękuję za akceptację projektu „${task.title}”! Poniżej przesyłam link do folderu z gotowymi wizualizacjami w pełnej rozdzielczości:\n👉 ${REVIEW_LINK_PLACEHOLDER}\n\nPozdrawiam,\nJakub Cieślik`;
    const { html, plain } = renderClientEmailFormats(
      bodyText,
      finalUrl,
      'Pobierz finalne wizualizacje 4K (Dysk Google)'
    );
    await copyRichEmailToClipboard(html, plain);
    markCopied('final_gmail');
    const toParam = task.clientEmail ? `&to=${encodeURIComponent(task.clientEmail)}` : '';
    window.open(
      `https://mail.google.com/mail/?view=cm&fs=1${toParam}&su=${encodeURIComponent(subject)}`,
      '_blank',
      'noopener,noreferrer'
    );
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
          {/* 1. Panel Korekt */}
          <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] p-3 space-y-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#f5ede4] flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-[#d99b5a]" />
                <span>Panel korekt klienta</span>
              </span>
              {clientReview ? (
                <span
                  className={`px-2 py-0.5 rounded-full text-[9px] font-mono border ${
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
                    : `Runda ${clientReview.currentRound} • ${clientReview.shotsCount} ujęć`}
                </span>
              ) : (
                <span className="text-[10px] text-[#7a6b5e]">Brak strony</span>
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
                </>
              )}
            </div>
          </div>

          {/* 2. Dysk Google (Folder główny + 4 podfoldery) */}
          <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] p-3 space-y-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#f5ede4] flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-[#7ec29a]" />
                <span>Dysk Google projektu</span>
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
                  <>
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
                    <button
                      type="button"
                      onClick={handleSendFinalGmail}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#7ec29a] hover:bg-[#93d4ae] text-[#09120c] text-[10px] font-bold active:scale-95"
                      title="Kopiuje gotowego maila z linkiem do Ujęć finalnych i otwiera Gmail"
                    >
                      <Mail className="w-2.5 h-2.5" />
                      <span>{copiedKey === 'final_gmail' ? 'Ctrl+V w Gmailu' : 'Wyślij finały'}</span>
                    </button>
                  </>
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
            ) : (
              <p className="text-[11px] text-[#7a6b5e]">
                Folder utworzy się automatycznie, gdy klient prześle materiały przez link obok.
              </p>
            )}
          </div>

          {/* 3. Odbiór materiałów od klienta (/upload) */}
          <div className="rounded-xl bg-[#120d0a] border border-[#2a2019] p-3 space-y-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#f5ede4] flex items-center gap-1.5">
                <UploadCloud className="w-3.5 h-3.5 text-[#7ec29a]" />
                <span>Link na materiały (/upload)</span>
              </span>
              <span className="text-[10px] font-mono text-[#8a7c70]">Uniwersalny</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleCopyText('upload_link', universalUploadUrl)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1a1410] hover:bg-[#241b15] border border-[#2e231c] text-[11px] text-[#f5ede4]"
              >
                {copiedKey === 'upload_link' ? (
                  <Check className="w-3 h-3 text-[#7ec29a]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedKey === 'upload_link' ? 'Skopiowano' : 'Kopiuj link'}</span>
              </button>
              <button
                type="button"
                onClick={handleSendUploadGmail}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/35 text-[11px] font-medium text-[#9ee2b9]"
                title="Kopiuje gotowego maila z ukrytym linkiem i otwiera Gmail"
              >
                <Mail className="w-3 h-3" />
                <span>{copiedKey === 'upload_gmail' ? 'Wklej Ctrl+V!' : 'Wyślij w Gmailu'}</span>
              </button>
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
