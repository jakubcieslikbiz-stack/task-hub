import React, { useEffect, useState, useRef, useMemo } from 'react';
import type {
  ClientReview,
  ClientReviewComment,
  ClientReviewIndexItem,
  ClientReviewShot,
  Task,
} from '../types';
import {
  CLIENT_REVIEW_KEY_PREFIX,
  buildClientShareMessage,
  compressRenderForReview,
  createClientReviewForTask,
  deleteClientReview,
  deleteShotImage,
  getClientReviewLocalUrl,
  getClientReviewPublicUrl,
  loadClientReview,
  loadShotImage,
  saveClientReview,
  saveShotImage,
} from '../lib/clientReview';
import { supabase } from '../lib/supabase';
import confetti from 'canvas-confetti';
import {
  X,
  Copy,
  Check,
  ExternalLink,
  Upload,
  Plus,
  Trash2,
  MapPin,
  CheckCircle2,
  MessageSquare,
  Send,
  Loader2,
  Layers,
  Link2,
  ListChecks,
  Sparkles,
  Image as ImageIcon,
  Settings2,
  Clock,
  Maximize2,
} from 'lucide-react';

interface ClientReviewModalProps {
  isOpen: boolean;
  task: Task | null;
  existingToken?: string | null;
  onClose: () => void;
  onIndexUpdated: (index: ClientReviewIndexItem[]) => void;
  onImportCommentsToSubtasks?: (taskId: string, comments: string[]) => void;
  onToggleWaitingForFeedback?: (taskId: string) => void;
}

export const ClientReviewModal: React.FC<ClientReviewModalProps> = ({
  isOpen,
  task,
  existingToken,
  onClose,
  onIndexUpdated,
  onImportCommentsToSubtasks,
  onToggleWaitingForFeedback,
}) => {
  const [review, setReview] = useState<ClientReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [selectedRound, setSelectedRound] = useState<number>(1);
  const [showMetaSettings, setShowMetaSettings] = useState(false);
  const [editProjectTitle, setEditProjectTitle] = useState('');
  const [editClientName, setEditClientName] = useState('');
  const [editStudioIntro, setEditStudioIntro] = useState('');

  const [showUrlInput, setShowUrlInput] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalTitle, setExternalTitle] = useState('');

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [importedNotice, setImportedNotice] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [previewShot, setPreviewShot] = useState<ClientReviewShot | null>(null);
  const [previewFullUrl, setPreviewFullUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Load existing review when opened
  useEffect(() => {
    if (!isOpen || !task) {
      setReview(null);
      setPreviewShot(null);
      setPreviewFullUrl(null);
      return;
    }

    let mounted = true;
    setShowMetaSettings(false);
    setShowUrlInput(false);
    setCopiedLink(false);
    setCopiedMessage(false);
    setImportedNotice(false);

    if (!existingToken) {
      setReview(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    loadClientReview(existingToken).then((loaded) => {
      if (!mounted) return;
      if (loaded) {
        setReview(loaded);
        setSelectedRound(loaded.currentRound || 1);
        setEditProjectTitle(loaded.projectTitle);
        setEditClientName(loaded.clientName || '');
        setEditStudioIntro(loaded.studioIntro || '');
      }
      setLoading(false);
    });

    if (!supabase) return () => { mounted = false; };

    const channel = supabase
      .channel(`studio-review-${existingToken}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'taskhub_state',
          filter: `key=eq.${CLIENT_REVIEW_KEY_PREFIX}${existingToken}`,
        },
        (payload: any) => {
          if (payload.new?.data && mounted) {
            setReview(payload.new.data as ClientReview);
          }
        }
      )
      .subscribe();

    return () => {
      mounted = false;
      supabase?.removeChannel(channel);
    };
  }, [isOpen, task?.id, existingToken]);

  // Load full image for studio pin preview lightbox
  useEffect(() => {
    if (!previewShot) {
      setPreviewFullUrl(null);
      return;
    }
    let cancelled = false;
    setPreviewFullUrl(previewShot.thumbDataUrl || previewShot.imageUrl || null);
    loadShotImage(previewShot).then((url) => {
      if (!cancelled && url) setPreviewFullUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [previewShot]);

  const rounds = useMemo(() => {
    if (!review) return [1];
    const set = new Set<number>([review.currentRound || 1]);
    review.shots.forEach((s) => set.add(s.round || 1));
    return Array.from(set).sort((a, b) => b - a);
  }, [review]);

  const visibleShots = useMemo(() => {
    if (!review) return [];
    return review.shots.filter((s) => (s.round || 1) === selectedRound);
  }, [review, selectedRound]);

  if (!isOpen || !task) return null;

  const persist = async (next: ClientReview) => {
    setReview(next);
    setIsSaving(true);
    try {
      const { review: saved, index } = await saveClientReview(next);
      setReview(saved);
      onIndexUpdated(index);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateReview = async () => {
    setIsCreating(true);
    try {
      const { review: created, index } = await createClientReviewForTask(task);
      setReview(created);
      setSelectedRound(1);
      setEditProjectTitle(created.projectTitle);
      setEditClientName(created.clientName || '');
      setEditStudioIntro(created.studioIntro || '');
      onIndexUpdated(index);
    } finally {
      setIsCreating(false);
    }
  };

  const handleFilesSelected = async (files: FileList | File[]) => {
    if (!review) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;

    const newShots: ClientReviewShot[] = [];
    for (let i = 0; i < imageFiles.length; i++) {
      const file = imageFiles[i];
      setUploadStatus(`Optymalizacja i wysyłka ujęcia ${i + 1}/${imageFiles.length}...`);
      try {
        const compressed = await compressRenderForReview(file);
        const shotId = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const imageKey = await saveShotImage(shotId, compressed.fullDataUrl);

        newShots.push({
          id: shotId,
          title: compressed.cleanTitle,
          round: selectedRound,
          imageKey,
          thumbDataUrl: compressed.thumbDataUrl,
          width: compressed.width,
          height: compressed.height,
          status: 'pending',
          comments: [],
          createdAt: new Date().toISOString(),
        });
      } catch (err: any) {
        alert(`Nie udało się dodać pliku „${file.name}”: ${err?.message || 'Błąd'}`);
      }
    }

    setUploadStatus(null);
    if (newShots.length > 0) {
      await persist({
        ...review,
        shots: [...review.shots, ...newShots],
      });
    }
  };

  const handleAddExternalUrlShot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review || !externalUrl.trim()) return;
    const shot: ClientReviewShot = {
      id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: externalTitle.trim() || `Ujęcie ${visibleShots.length + 1}`,
      round: selectedRound,
      imageUrl: externalUrl.trim(),
      status: 'pending',
      comments: [],
      createdAt: new Date().toISOString(),
    };
    setExternalUrl('');
    setExternalTitle('');
    setShowUrlInput(false);
    await persist({
      ...review,
      shots: [...review.shots, shot],
    });
  };

  const handleRenameShot = async (shotId: string, newTitle: string) => {
    if (!review) return;
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const nextShots = review.shots.map((s) => (s.id === shotId ? { ...s, title: trimmed } : s));
    await persist({ ...review, shots: nextShots });
  };

  const handleDeleteShot = async (shot: ClientReviewShot) => {
    if (!review) return;
    if (!confirm(`Usunąć ujęcie „${shot.title}” z podglądu klienta?`)) return;
    await deleteShotImage(shot.imageKey);
    const nextShots = review.shots.filter((s) => s.id !== shot.id);
    await persist({ ...review, shots: nextShots });
  };

  const handleToggleCommentResolved = async (shotId: string, commentId: string) => {
    if (!review) return;
    const nextShots = review.shots.map((s) => {
      if (s.id !== shotId) return s;
      const nextComments = s.comments.map((c) =>
        c.id === commentId ? { ...c, resolved: !c.resolved } : c
      );
      const stillOpen = nextComments.some((c) => c.author === 'client' && !c.resolved);
      return {
        ...s,
        comments: nextComments,
        status: !stillOpen && s.status === 'changes_requested' ? ('pending' as const) : s.status,
      };
    });
    await persist({ ...review, shots: nextShots });
  };

  const handleStudioReply = async (shotId: string) => {
    if (!review) return;
    const text = (replyDrafts[shotId] || '').trim();
    if (!text) return;

    const reply: ClientReviewComment = {
      id: `studio-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      author: 'studio',
      authorName: 'Jakub Cieślik • JC Studio',
      text,
      createdAt: new Date().toISOString(),
      resolved: false,
    };

    const nextShots = review.shots.map((s) =>
      s.id === shotId ? { ...s, comments: [...s.comments, reply] } : s
    );
    setReplyDrafts((prev) => ({ ...prev, [shotId]: '' }));
    await persist({ ...review, shots: nextShots });
  };

  const handleStartNewRound = async () => {
    if (!review) return;
    const nextRound = (review.currentRound || 1) + 1;
    setSelectedRound(nextRound);
    await persist({
      ...review,
      currentRound: nextRound,
      status: 'waiting_client',
      approvedAt: undefined,
      approvedBy: undefined,
    });
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review) return;
    await persist({
      ...review,
      projectTitle: editProjectTitle.trim() || task.title,
      clientName: editClientName.trim() || undefined,
      studioIntro: editStudioIntro.trim() || undefined,
    });
    setShowMetaSettings(false);
  };

  const handleDeleteReview = async () => {
    if (!review) return;
    if (!confirm('Czy na pewno usunąć całą stronę podglądu klienta i wszystkie wgrane ujęcia dla tego zlecenia?')) {
      return;
    }
    setIsSaving(true);
    const updatedIndex = await deleteClientReview(review);
    onIndexUpdated(updatedIndex);
    setIsSaving(false);
    setReview(null);
  };

  const handleCopyPublicLink = () => {
    if (!review) return;
    navigator.clipboard.writeText(getClientReviewPublicUrl(review.token));
    setCopiedLink(true);
    confetti({
      particleCount: 40,
      spread: 55,
      origin: { y: 0.75 },
      colors: ['#d99b5a', '#7ec29a', '#f5ede4'],
    });
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleCopyClientMessage = () => {
    if (!review) return;
    navigator.clipboard.writeText(buildClientShareMessage(review));
    setCopiedMessage(true);
    setTimeout(() => setCopiedMessage(false), 2500);
  };

  const openClientComments = review
    ? review.shots
        .filter((s) => (s.round || 1) === (review.currentRound || 1))
        .flatMap((s) =>
          s.comments
            .filter((c) => c.author === 'client' && !c.resolved)
            .map((c) => `[${s.title}] ${c.text}`)
        )
    : [];

  const handleImportComments = () => {
    if (!onImportCommentsToSubtasks || openClientComments.length === 0) return;
    onImportCommentsToSubtasks(task.id, openClientComments);
    setImportedNotice(true);
    setTimeout(() => setImportedNotice(false), 3000);
  };

  const publicUrl = review ? getClientReviewPublicUrl(review.token) : '';
  const localPreviewUrl = review ? getClientReviewLocalUrl(review.token) : '';

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-4xl glass-panel border border-[#3d2f24] rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[93vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#2e231c] flex items-center justify-between gap-3 bg-[#140f0c]/90">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-[#d99b5a]">
              <Sparkles className="w-3 h-3" />
              <span>Client Review • Prywatny podgląd projektu</span>
              {isSaving && (
                <span className="inline-flex items-center gap-1 text-[#9e8f82]">
                  <Loader2 className="w-3 h-3 animate-spin" /> zapis...
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-medium text-[#f5ede4] truncate mt-0.5">
              {review?.projectTitle || task.title}
            </h2>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-full text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 sidebar-scroll">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-[#9e8f82]">
              <Loader2 className="w-6 h-6 animate-spin text-[#d99b5a]" />
              <span>Wczytywanie strony podglądu z chmury...</span>
            </div>
          ) : !review ? (
            /* Empty State: Create Client Review for this Task */
            <div className="py-10 px-4 text-center max-w-lg mx-auto space-y-5">
              <div className="w-16 h-16 rounded-2xl bg-[#1d1611] border border-[#3a2d24] flex items-center justify-center mx-auto text-[#d99b5a] shadow-inner">
                <ImageIcon className="w-7 h-7" />
              </div>
              <div className="space-y-2">
                <h3 className="text-lg font-medium text-[#f5ede4]">
                  Utwórz prywatną stronę podglądu dla klienta
                </h3>
                <p className="text-xs text-[#9e8f82] leading-relaxed">
                  Wygenerujemy unikalny link w ciemnym stylu JC Studio. Wgrasz tutaj ujęcia, a klient bez logowania obejrzy rendery, przypnie uwagi punktowo na obrazku lub kliknie <strong className="text-[#7ec29a]">„Akceptuję projekt”</strong> — dostaniesz wtedy powiadomienie mailem i na żywo w panelu.
                </p>
              </div>

              <button
                onClick={handleCreateReview}
                disabled={isCreating}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-bold shadow-lg transition-all active:scale-95 disabled:opacity-60"
              >
                {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>Utwórz podgląd dla tego zlecenia</span>
              </button>
            </div>
          ) : (
            <>
              {/* Share Link Bar */}
              <div className="rounded-2xl border border-[#35281f] bg-[#140f0c] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">
                      Prywatny link dla klienta
                    </span>
                    {review.status === 'approved' ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[#7ec29a]/20 border border-[#7ec29a]/40 text-[#9ee2b9]">
                        Zaakceptowany ✓
                      </span>
                    ) : review.status === 'changes_requested' ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[#e07a68]/20 border border-[#e07a68]/40 text-[#f5b4a8]">
                        Uwagi do poprawy ({openClientComments.length})
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#d99b5a]/15 border border-[#d99b5a]/35 text-[#f1c38e]">
                        Oczekuje na klienta
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setShowMetaSettings((prev) => !prev)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                        showMetaSettings
                          ? 'bg-[#2a1f18] border-[#d99b5a]/50 text-[#f1c38e]'
                          : 'bg-[#1a1410] border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4]'
                      }`}
                    >
                      <Settings2 className="w-3 h-3" />
                      Ustawienia
                    </button>
                    <a
                      href={localPreviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-[#1a1410] border border-[#2e231c] text-[#c4b5a5] hover:text-[#f5ede4] hover:border-[#d99b5a]/40 transition-colors"
                    >
                      <ExternalLink className="w-3 h-3 text-[#d99b5a]" />
                      Podgląd klienta
                    </a>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1 px-3.5 py-2 rounded-xl bg-[#0c0907] border border-[#2a211b] text-xs font-mono text-[#d9c8b8] truncate select-all flex items-center">
                    {publicUrl}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={handleCopyPublicLink}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold transition-all active:scale-95"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-[#1f6a40]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLink ? 'Skopiowano!' : 'Kopiuj link'}</span>
                    </button>
                    <button
                      onClick={handleCopyClientMessage}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#221a14] hover:bg-[#2c221a] border border-[#3d2f24] text-xs font-medium text-[#f1c38e] transition-all active:scale-95"
                      title="Kopiuje gotową wiadomość e-mail / WhatsApp z linkiem"
                    >
                      {copiedMessage ? <Check className="w-3.5 h-3.5 text-[#7ec29a]" /> : <MessageSquare className="w-3.5 h-3.5" />}
                      <span>{copiedMessage ? 'Skopiowano tekst!' : 'Kopiuj wiadomość'}</span>
                    </button>
                  </div>
                </div>

                {/* Quick toggle Waiting For Feedback on parent Task */}
                {onToggleWaitingForFeedback && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#251d17] text-[11px]">
                    <span className="text-[#8a7c70] flex items-center gap-1.5">
                      <Clock className="w-3 h-3 text-[#d99b5a]" />
                      Status zlecenia w TaskHub:
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleWaitingForFeedback(task.id)}
                      className={`px-3 py-1 rounded-full font-medium border transition-all ${
                        task.isWaitingForFeedback
                          ? 'bg-[#8a5cb8]/25 border-[#8a5cb8]/50 text-[#d8b8f8]'
                          : 'bg-[#1c1510] border-[#332720] text-[#b5a79a] hover:text-[#f5ede4]'
                      }`}
                    >
                      {task.isWaitingForFeedback
                        ? '✓ Oznaczone: Czekam na uwagi klienta'
                        : 'Oznacz jako „Czekam na uwagi klienta”'}
                    </button>
                  </div>
                )}

                {/* Collapsible Project Meta Editor */}
                {showMetaSettings && (
                  <form
                    onSubmit={handleSaveMeta}
                    className="pt-3 mt-1 border-t border-[#2a211b] space-y-3 animate-in fade-in duration-150"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                          Tytuł widoczny dla klienta
                        </label>
                        <input
                          type="text"
                          value={editProjectTitle}
                          onChange={(e) => setEditProjectTitle(e.target.value)}
                          className="w-full rounded-xl bg-[#0e0a08] border border-[#2f251e] px-3 py-2 text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]/60"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                          Klient / Firma (opcjonalnie)
                        </label>
                        <input
                          type="text"
                          value={editClientName}
                          onChange={(e) => setEditClientName(e.target.value)}
                          placeholder="Np. Osiedle Leśna Sp. z o.o."
                          className="w-full rounded-xl bg-[#0e0a08] border border-[#2f251e] px-3 py-2 text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]/60"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                        Krótka wiadomość powitalna na stronie
                      </label>
                      <textarea
                        rows={2}
                        value={editStudioIntro}
                        onChange={(e) => setEditStudioIntro(e.target.value)}
                        className="w-full rounded-xl bg-[#0e0a08] border border-[#2f251e] px-3 py-2 text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]/60 resize-none"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleDeleteReview}
                        className="inline-flex items-center gap-1.5 text-[11px] text-[#e07a68] hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Usuń cały podgląd
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 rounded-full bg-[#d99b5a] hover:bg-[#e5ab6d] text-[#120d0a] text-xs font-bold"
                      >
                        Zapisz dane
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Client general note (if submitted) */}
              {review.generalNote && (
                <div className="rounded-2xl bg-[#1b1410] border border-[#d99b5a]/35 px-4 py-3 text-xs space-y-1">
                  <div className="text-[10px] font-mono uppercase text-[#d99b5a]">
                    Wiadomość ogólna od klienta
                  </div>
                  <p className="text-[#f5ede4] leading-relaxed whitespace-pre-wrap">{review.generalNote}</p>
                </div>
              )}

              {/* Rounds Bar + Import Subtasks Action */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#8a7c70] mr-1" />
                  {rounds.map((r) => (
                    <button
                      key={r}
                      onClick={() => setSelectedRound(r)}
                      className={`px-3 py-1.5 rounded-full text-xs font-mono transition-all ${
                        selectedRound === r
                          ? 'bg-[#f5ede4] text-[#120e0a] font-semibold'
                          : 'bg-[#1a1410] border border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4]'
                      }`}
                    >
                      Runda {r} {r === review.currentRound ? '(aktualna)' : ''}
                    </button>
                  ))}
                  <button
                    onClick={handleStartNewRound}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-mono border border-dashed border-[#44352a] text-[#d99b5a] hover:bg-[#1e1712] transition-colors"
                    title="Rozpocznij nową rundę poprawek (stare ujęcia zostaną w historii)"
                  >
                    <Plus className="w-3 h-3" />
                    Nowa runda
                  </button>
                </div>

                {onImportCommentsToSubtasks && openClientComments.length > 0 && (
                  <button
                    onClick={handleImportComments}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/35 text-[11px] font-medium text-[#9ee2b9] transition-all"
                  >
                    {importedNotice ? <Check className="w-3.5 h-3.5" /> : <ListChecks className="w-3.5 h-3.5" />}
                    <span>
                      {importedNotice
                        ? 'Dodano do podzadań!'
                        : `Wrzuć uwagi (${openClientComments.length}) do podzadań`}
                    </span>
                  </button>
                )}
              </div>

              {/* Drag & Drop Upload Zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    handleFilesSelected(e.dataTransfer.files);
                  }
                }}
                className={`rounded-2xl border-2 border-dashed p-5 text-center transition-all ${
                  isDragging
                    ? 'border-[#d99b5a] bg-[#d99b5a]/10'
                    : 'border-[#332720] bg-[#120d0a]/70 hover:border-[#4c3b2f]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                {uploadStatus ? (
                  <div className="py-2 flex items-center justify-center gap-2.5 text-xs text-[#f1c38e]">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{uploadStatus}</span>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-3 text-left">
                      <div className="w-10 h-10 rounded-xl bg-[#1d1611] border border-[#35281f] flex items-center justify-center text-[#d99b5a] shrink-0">
                        <Upload className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-medium text-[#f5ede4]">
                          Przeciągnij rendery tutaj (Runda {selectedRound})
                        </div>
                        <div className="text-[11px] text-[#8a7c70]">
                          PNG / JPG / WebP — automatyczna optymalizacja do ostrego podglądu 2K
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold transition-all active:scale-95"
                      >
                        Wybierz pliki
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowUrlInput((prev) => !prev)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#1d1611] hover:bg-[#271e18] border border-[#342820] text-xs text-[#b5a79a] hover:text-[#f5ede4]"
                        title="Dodaj obraz z zewnętrznego linku"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        URL
                      </button>
                    </div>
                  </div>
                )}

                {showUrlInput && (
                  <form
                    onSubmit={handleAddExternalUrlShot}
                    className="mt-4 pt-3 border-t border-[#261e18] grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 text-left"
                  >
                    <input
                      type="text"
                      value={externalTitle}
                      onChange={(e) => setExternalTitle(e.target.value)}
                      placeholder="Nazwa ujęcia (np. Elewacja frontowa)"
                      className="rounded-xl bg-[#0c0907] border border-[#2f251e] px-3 py-2 text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]/60"
                    />
                    <input
                      type="url"
                      required
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      placeholder="https://... (bezpośredni link do obrazu)"
                      className="rounded-xl bg-[#0c0907] border border-[#2f251e] px-3 py-2 text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]/60"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-[#d99b5a] hover:bg-[#e5ab6d] text-[#120d0a] text-xs font-bold"
                    >
                      Dodaj
                    </button>
                  </form>
                )}
              </div>

              {/* Shots & Feedback List */}
              {visibleShots.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#8a7c70]">
                  Brak ujęć w Rundzie {selectedRound}. Dodaj pierwsze wizualizacje powyżej, a następnie skopiuj link dla klienta.
                </div>
              ) : (
                <div className="space-y-4">
                  {visibleShots.map((shot) => {
                    const thumbSrc = shot.thumbDataUrl || shot.imageUrl || '';
                    const pinnedComments = shot.comments.filter(
                      (c) => typeof c.pinX === 'number' && typeof c.pinY === 'number'
                    );
                    const openCount = shot.comments.filter((c) => c.author === 'client' && !c.resolved).length;

                    return (
                      <div
                        key={shot.id}
                        className={`rounded-2xl border bg-[#130e0b] overflow-hidden ${
                          shot.status === 'approved'
                            ? 'border-[#7ec29a]/40'
                            : openCount > 0
                            ? 'border-[#e07a68]/40'
                            : 'border-[#2b211a]'
                        }`}
                      >
                        <div className="grid grid-cols-1 md:grid-cols-[260px_1fr]">
                          {/* Thumbnail with client pins */}
                          <div
                            onClick={() => setPreviewShot(shot)}
                            className="relative aspect-[16/10] md:aspect-auto md:min-h-[175px] bg-[#0a0706] cursor-pointer group overflow-hidden"
                          >
                            {thumbSrc && (
                              <img
                                src={thumbSrc}
                                alt={shot.title}
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                              />
                            )}
                            {pinnedComments.map((c, idx) => (
                              <div
                                key={c.id}
                                style={{ left: `${c.pinX}%`, top: `${c.pinY}%` }}
                                className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-[10px] font-mono font-bold flex items-center justify-center shadow-lg border-2 ${
                                  c.resolved
                                    ? 'bg-[#7ec29a] text-[#09120c] border-white'
                                    : 'bg-[#d99b5a] text-[#120d0a] border-white'
                                }`}
                              >
                                {c.resolved ? '✓' : idx + 1}
                              </div>
                            ))}
                            <div className="absolute bottom-2 right-2 p-1.5 rounded-full bg-black/70 text-[#f5ede4] opacity-80 group-hover:opacity-100">
                              <Maximize2 className="w-3.5 h-3.5" />
                            </div>
                          </div>

                          {/* Shot info & revision checklist */}
                          <div className="p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-3">
                              {/* Title row */}
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  defaultValue={shot.title}
                                  onBlur={(e) => {
                                    if (e.target.value.trim() && e.target.value.trim() !== shot.title) {
                                      handleRenameShot(shot.id, e.target.value);
                                    }
                                  }}
                                  className="flex-1 bg-transparent text-sm font-medium text-[#f5ede4] border-b border-transparent hover:border-[#35281f] focus:border-[#d99b5a] focus:outline-none pb-0.5"
                                />

                                <div className="flex items-center gap-2 shrink-0">
                                  {shot.status === 'approved' ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#7ec29a]/20 text-[#9ee2b9]">
                                      <CheckCircle2 className="w-3 h-3" /> Zaakceptowane
                                    </span>
                                  ) : openCount > 0 ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#e07a68]/20 text-[#f5b4a8]">
                                      <MapPin className="w-3 h-3" /> Poprawki ({openCount})
                                    </span>
                                  ) : (
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#221a14] text-[#9e8f82]">
                                      Oczekuje
                                    </span>
                                  )}

                                  <button
                                    onClick={() => handleDeleteShot(shot)}
                                    className="p-1.5 rounded-lg text-[#7a6b5e] hover:text-[#e07a68] hover:bg-[#221614] transition-colors"
                                    title="Usuń ujęcie"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Comments / Revisions */}
                              {shot.comments.length === 0 ? (
                                <p className="text-[11px] text-[#7a6b5e]">
                                  Brak uwag od klienta dla tego ujęcia.
                                </p>
                              ) : (
                                <div className="space-y-1.5">
                                  {shot.comments.map((c, idx) => (
                                    <div
                                      key={c.id}
                                      className={`flex items-start gap-2.5 px-3 py-2 rounded-xl border text-xs ${
                                        c.author === 'studio'
                                          ? 'bg-[#1a140f] border-[#d99b5a]/25'
                                          : c.resolved
                                          ? 'bg-[#111914] border-[#7ec29a]/20'
                                          : 'bg-[#18120e] border-[#2e231c]'
                                      }`}
                                    >
                                      {c.author === 'client' ? (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleCommentResolved(shot.id, c.id)}
                                          className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                            c.resolved
                                              ? 'bg-[#7ec29a] border-[#7ec29a] text-[#09120c]'
                                              : 'border-[#5c4a3c] hover:border-[#7ec29a]'
                                          }`}
                                          title={c.resolved ? 'Oznacz jako niepoprawione' : 'Oznacz poprawkę jako gotową'}
                                        >
                                          {c.resolved && <Check className="w-3 h-3 stroke-[3]" />}
                                        </button>
                                      ) : (
                                        <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#d99b5a]/20 text-[#f1c38e] text-[9px] font-mono font-bold shrink-0">
                                          JC
                                        </span>
                                      )}

                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#8a7c70]">
                                          {c.author === 'client' && typeof c.pinX === 'number' && (
                                            <span className="text-[#d99b5a] font-semibold">Punkt #{idx + 1}</span>
                                          )}
                                          <span>{c.author === 'studio' ? 'Twoja odpowiedź' : c.authorName || 'Klient'}</span>
                                        </div>
                                        <p className={`mt-0.5 leading-relaxed ${c.resolved ? 'line-through text-[#6e6156]' : 'text-[#e8ddd2]'}`}>
                                          {c.text}
                                        </p>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Studio quick reply */}
                            <div className="flex items-center gap-2 pt-2 border-t border-[#211913]">
                              <input
                                type="text"
                                value={replyDrafts[shot.id] || ''}
                                onChange={(e) =>
                                  setReplyDrafts((prev) => ({ ...prev, [shot.id]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleStudioReply(shot.id);
                                  }
                                }}
                                placeholder="Odpowiedz klientowi do tego ujęcia..."
                                className="flex-1 bg-[#0d0a08] border border-[#2a211b] rounded-xl px-3 py-1.5 text-xs text-[#f5ede4] placeholder-[#685b50] focus:outline-none focus:border-[#d99b5a]/50"
                              />
                              <button
                                type="button"
                                onClick={() => handleStudioReply(shot.id)}
                                disabled={!(replyDrafts[shot.id] || '').trim()}
                                className="p-2 rounded-xl bg-[#241b14] hover:bg-[#31251b] text-[#d99b5a] disabled:opacity-40 transition-colors"
                                title="Wyślij odpowiedź"
                              >
                                <Send className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Quick Studio Fullscreen Preview with Pins */}
      {previewShot && (
        <div
          onClick={() => setPreviewShot(null)}
          className="fixed inset-0 z-[80] bg-black/92 backdrop-blur-lg flex items-center justify-center p-4 sm:p-8"
        >
          <button
            onClick={() => setPreviewShot(null)}
            className="absolute top-5 right-5 p-2.5 rounded-full bg-[#1a1410] border border-[#342820] text-[#f5ede4] hover:bg-[#261d17]"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-5xl max-h-[85vh] inline-block"
          >
            {previewFullUrl && (
              <img
                src={previewFullUrl}
                alt={previewShot.title}
                className="max-h-[85vh] max-w-full rounded-2xl border border-[#2e231c] shadow-2xl block"
              />
            )}
            {previewShot.comments.map((c, idx) => {
              if (typeof c.pinX !== 'number' || typeof c.pinY !== 'number') return null;
              return (
                <div
                  key={c.id}
                  style={{ left: `${c.pinX}%`, top: `${c.pinY}%` }}
                  className={`group absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full text-xs font-mono font-bold flex items-center justify-center shadow-xl border-2 ${
                    c.resolved
                      ? 'bg-[#7ec29a] text-[#09120c] border-white'
                      : 'bg-[#d99b5a] text-[#120d0a] border-white'
                  }`}
                >
                  {c.resolved ? '✓' : idx + 1}
                  <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-9 left-1/2 -translate-x-1/2 w-56 p-2.5 rounded-xl bg-[#120d0a]/95 border border-[#3a2d24] text-[11px] font-sans font-normal text-[#f5ede4] shadow-2xl z-30">
                    {c.text}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
