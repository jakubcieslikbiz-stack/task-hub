import React, { useEffect, useState, useMemo } from 'react';
import type { ClientReview, ClientReviewComment, ClientReviewShot } from '../types';
import {
  CLIENT_REVIEW_KEY_PREFIX,
  loadClientReview,
  loadShotImage,
  mutateClientReviewInCloud,
  saveClientReview,
  sendClientReviewNotificationEmail,
} from '../lib/clientReview';
import { supabase } from '../lib/supabase';
import { JCStudioLogo } from './brand/JCStudioLogo';
import {
  RenderAnnotationStage,
  EMPTY_DRAFT_ANNOTATION,
  hasDraftAnnotation,
  type DraftAnnotation,
} from './RenderAnnotationStage';
import confetti from 'canvas-confetti';
import {
  Check,
  CheckCircle2,
  MessageSquarePlus,
  X,
  ChevronLeft,
  ChevronRight,
  Send,
  Loader2,
  Download,
  Sparkles,
  Trash2,
  AlertCircle,
  Mail,
  Phone,
  Clock,
  Square,
  PenTool,
  MapPin,
} from 'lucide-react';

interface ClientReviewPublicViewProps {
  token: string;
}

const CLIENT_NAME_STORAGE_KEY = 'jc_review_client_name';

function describeAnnotationType(c: ClientReviewComment): string | null {
  const parts: string[] = [];
  if (c.box) parts.push('obszar');
  if (c.strokes && c.strokes.length > 0) {
    const hasCross = c.strokes.some((s) => s.kind === 'cross');
    const hasArrow = c.strokes.some((s) => s.kind === 'arrow');
    const hasPen = c.strokes.some((s) => s.kind === 'freehand' || s.kind === 'line');
    if (hasCross) parts.push('skreślenie');
    if (hasArrow) parts.push('strzałka');
    if (hasPen) parts.push('rysunek');
  }
  if (typeof c.pinX === 'number' && !c.box) parts.push('punkt');
  return parts.length > 0 ? parts.join(' + ') : null;
}

export const ClientReviewPublicView: React.FC<ClientReviewPublicViewProps> = ({ token }) => {
  const [review, setReview] = useState<ClientReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [selectedRound, setSelectedRound] = useState<number>(1);
  const [clientName, setClientName] = useState<string>(() => {
    try {
      return localStorage.getItem(CLIENT_NAME_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [generalNote, setGeneralNote] = useState<string>('');

  // Per-shot draft annotations & text (synced seamlessly between inline card and fullscreen!)
  const [draftsByShot, setDraftsByShot] = useState<Record<string, DraftAnnotation>>({});
  const [draftTextByShot, setDraftTextByShot] = useState<Record<string, string>>({});
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);

  // Full-resolution image URLs cache
  const [fullImageUrls, setFullImageUrls] = useState<Record<string, string>>({});
  const [loadingFullShotIds, setLoadingFullShotIds] = useState<Record<string, boolean>>({});

  // Optional Fullscreen Lightbox shot ID
  const [fullscreenShotId, setFullscreenShotId] = useState<string | null>(null);

  // Submission / feedback state
  const [isSaving, setIsSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);
  const [isSubmittingEmail, setIsSubmittingEmail] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [showApproveModal, setShowApproveModal] = useState(false);

  const showToast = (type: 'success' | 'info' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  // Load review from Supabase + subscribe to realtime updates
  useEffect(() => {
    let mounted = true;

    async function fetchReview() {
      setLoading(true);
      const data = await loadClientReview(token);
      if (!mounted) return;
      if (!data) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      setReview(data);
      setSelectedRound(data.currentRound || 1);
      if (data.clientName && !clientName) {
        setClientName(data.clientName);
      }
      if (data.generalNote) {
        setGeneralNote(data.generalNote);
      }
      setLoading(false);
    }

    fetchReview();

    if (!supabase) return () => { mounted = false; };

    const channel = supabase
      .channel(`client-review-${token}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'taskhub_state',
          filter: `key=eq.${CLIENT_REVIEW_KEY_PREFIX}${token}`,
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
  }, [token]);

  // Save client name locally
  useEffect(() => {
    try {
      if (clientName.trim()) {
        localStorage.setItem(CLIENT_NAME_STORAGE_KEY, clientName.trim());
      }
    } catch {}
  }, [clientName]);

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

  const currentRoundShots = useMemo(() => {
    if (!review) return [];
    return review.shots.filter((s) => (s.round || 1) === (review.currentRound || 1));
  }, [review]);

  // Progressively load full-resolution images for all visible shots so inline drawing is razor sharp!
  useEffect(() => {
    let cancelled = false;

    async function preloadVisible() {
      for (const shot of visibleShots) {
        if (cancelled) return;
        if (fullImageUrls[shot.id] || !shot.imageKey) continue;
        setLoadingFullShotIds((prev) => ({ ...prev, [shot.id]: true }));
        const url = await loadShotImage(shot);
        if (cancelled) return;
        if (url) {
          setFullImageUrls((prev) => ({ ...prev, [shot.id]: url }));
        }
        setLoadingFullShotIds((prev) => ({ ...prev, [shot.id]: false }));
      }
    }

    if (visibleShots.length > 0) {
      preloadVisible();
    }

    return () => {
      cancelled = true;
    };
  }, [visibleShots]);

  const fullscreenShot = useMemo(() => {
    if (!fullscreenShotId || !review) return null;
    return review.shots.find((s) => s.id === fullscreenShotId) || null;
  }, [fullscreenShotId, review]);

  const fullscreenShotIndex = useMemo(() => {
    if (!fullscreenShotId) return -1;
    return visibleShots.findIndex((s) => s.id === fullscreenShotId);
  }, [fullscreenShotId, visibleShots]);

  // Keyboard navigation in fullscreen
  useEffect(() => {
    if (!fullscreenShotId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        if (e.key === 'Escape') target.blur();
        return;
      }
      if (e.key === 'Escape') {
        setFullscreenShotId(null);
      } else if (e.key === 'ArrowRight' && visibleShots.length > 1) {
        const nextIdx = (fullscreenShotIndex + 1) % visibleShots.length;
        setFullscreenShotId(visibleShots[nextIdx].id);
      } else if (e.key === 'ArrowLeft' && visibleShots.length > 1) {
        const prevIdx = (fullscreenShotIndex - 1 + visibleShots.length) % visibleShots.length;
        setFullscreenShotId(visibleShots[prevIdx].id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreenShotId, fullscreenShotIndex, visibleShots]);

  // Warn before closing tab if a save is in-flight or there are uncommitted drawings/notes
  const hasUncommittedDrafts = useMemo(() => {
    const anyText = Object.values(draftTextByShot).some((t) => t.trim().length > 0);
    const anyVisual = Object.values(draftsByShot).some((d) => hasDraftAnnotation(d));
    return anyText || anyVisual;
  }, [draftTextByShot, draftsByShot]);

  useEffect(() => {
    if (!isSaving && !hasUncommittedDrafts && saveState !== 'error') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isSaving, hasUncommittedDrafts, saveState]);

  // Atomic read-merge-write mutation against Supabase (prevents race conditions & reports cloud status clearly)
  const mutateReview = async (
    updater: (latest: ClientReview) => ClientReview
  ): Promise<{ saved: ClientReview | null; cloudOk: boolean }> => {
    if (!review) return { saved: null, cloudOk: false };
    // Optimistic local UI update
    const optimistic = updater(review);
    setReview(optimistic);
    setIsSaving(true);
    setSaveState('saving');
    setSaveErrorText(null);

    try {
      const res = await mutateClientReviewInCloud(token, review, updater);
      setReview(res.review);
      if (res.cloudOk) {
        setSaveState('saved');
        return { saved: res.review, cloudOk: true };
      } else {
        setSaveState('error');
        setSaveErrorText(res.error || 'Brak połączenia z chmurą');
        showToast('error', 'Nie udało się zapisać w chmurze — sprawdź internet i kliknij „Ponów zapis”.');
        return { saved: res.review, cloudOk: false };
      }
    } catch {
      setSaveState('error');
      setSaveErrorText('Błąd sieci podczas zapisu');
      showToast('error', 'Nie udało się zapisać w chmurze. Spróbuj ponownie.');
      return { saved: null, cloudOk: false };
    } finally {
      setIsSaving(false);
    }
  };

  const handleRetrySave = async () => {
    if (!review) return;
    setIsSaving(true);
    setSaveState('saving');
    const res = await saveClientReview(review);
    setReview(res.review);
    setIsSaving(false);
    if (res.cloudOk) {
      setSaveState('saved');
      setSaveErrorText(null);
      showToast('success', 'Wszystkie zmiany zostały pomyślnie zapisane w chmurze JC Studio!');
    } else {
      setSaveState('error');
      setSaveErrorText(res.error || 'Brak połączenia z chmurą');
      showToast('error', 'Nadal brak połączenia z chmurą. Spróbuj za chwilę.');
    }
  };

  const handleToggleShotApprove = async (shot: ClientReviewShot) => {
    if (!review) return;
    const nextStatus = shot.status === 'approved' ? 'pending' : 'approved';
    const nowIso = new Date().toISOString();
    const trimmedName = clientName.trim();

    const { cloudOk } = await mutateReview((latest) => ({
      ...latest,
      shots: latest.shots.map((s) =>
        s.id === shot.id
          ? {
              ...s,
              status: nextStatus as ClientReviewShot['status'],
            }
          : s
      ),
      clientName: trimmedName || latest.clientName,
      lastClientActivityAt: nowIso,
    }));

    if (cloudOk && nextStatus === 'approved') {
      showToast('success', `Zaakceptowano ujęcie „${shot.title}” — zapisano w chmurze.`);
    }
  };

  const handleAddCommentForShot = async (shotId: string) => {
    if (!review) return;
    const draft = draftsByShot[shotId] || EMPTY_DRAFT_ANNOTATION;
    const rawText = (draftTextByShot[shotId] || '').trim();
    const hasVisual = hasDraftAnnotation(draft);

    if (!rawText && !hasVisual) return;

    const nowIso = new Date().toISOString();
    const trimmedName = clientName.trim();
    const newComment: ClientReviewComment = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      author: 'client',
      authorName: trimmedName || review.clientName || 'Klient',
      text: rawText || 'Zaznaczenie graficzne na wizualizacji',
      createdAt: nowIso,
      resolved: false,
      ...(typeof draft.pinX === 'number' && typeof draft.pinY === 'number'
        ? { pinX: draft.pinX, pinY: draft.pinY }
        : {}),
      ...(draft.box ? { box: draft.box } : {}),
      ...(draft.strokes && draft.strokes.length > 0 ? { strokes: draft.strokes } : {}),
    };

    setDraftsByShot((prev) => ({ ...prev, [shotId]: EMPTY_DRAFT_ANNOTATION }));
    setDraftTextByShot((prev) => ({ ...prev, [shotId]: '' }));

    const { cloudOk } = await mutateReview((latest) => ({
      ...latest,
      shots: latest.shots.map((s) =>
        s.id === shotId
          ? {
              ...s,
              status: 'changes_requested' as const,
              comments: [...s.comments, newComment],
            }
          : s
      ),
      clientName: trimmedName || latest.clientName,
      lastClientActivityAt: nowIso,
    }));

    if (cloudOk) {
      showToast('info', 'Uwaga zapisana w chmurze! Gdy skończysz, kliknij „Wyślij uwagi do studia”.');
    }
  };

  const handleDeleteOwnComment = async (shotId: string, commentId: string) => {
    if (!review) return;
    const nowIso = new Date().toISOString();

    await mutateReview((latest) => ({
      ...latest,
      shots: latest.shots.map((s) => {
        if (s.id !== shotId) return s;
        const nextComments = s.comments.filter((c) => c.id !== commentId);
        const stillHasOpenClient = nextComments.some((c) => c.author === 'client' && !c.resolved);
        return {
          ...s,
          comments: nextComments,
          status: !stillHasOpenClient && s.status === 'changes_requested' ? ('pending' as const) : s.status,
        };
      }),
      lastClientActivityAt: nowIso,
    }));
  };

  /**
   * Collects any uncommitted drafts (text or drawn boxes/strokes) from ALL shots so nothing is ever lost
   * even if the client forgets to press "Dodaj uwagę" before clicking "Wyślij uwagi do studia"!
   */
  const collectPendingDraftComments = (
    latest: ClientReview,
    nowIso: string,
    trimmedName: string
  ): Record<string, ClientReviewComment> => {
    const map: Record<string, ClientReviewComment> = {};
    for (const shot of latest.shots) {
      const draft = draftsByShot[shot.id] || EMPTY_DRAFT_ANNOTATION;
      const rawText = (draftTextByShot[shot.id] || '').trim();
      const hasVisual = hasDraftAnnotation(draft);
      if (rawText || hasVisual) {
        map[shot.id] = {
          id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          author: 'client',
          authorName: trimmedName || latest.clientName || 'Klient',
          text: rawText || 'Zaznaczenie graficzne na wizualizacji',
          createdAt: nowIso,
          resolved: false,
          ...(typeof draft.pinX === 'number' && typeof draft.pinY === 'number'
            ? { pinX: draft.pinX, pinY: draft.pinY }
            : {}),
          ...(draft.box ? { box: draft.box } : {}),
          ...(draft.strokes && draft.strokes.length > 0 ? { strokes: draft.strokes } : {}),
        };
      }
    }
    return map;
  };

  const handleSendRevisionsToStudio = async () => {
    if (!review) return;
    setIsSubmittingEmail(true);
    const nowIso = new Date().toISOString();
    const trimmedName = clientName.trim();
    const trimmedGeneral = generalNote.trim();

    const { saved, cloudOk } = await mutateReview((latest) => {
      const pendingMap = collectPendingDraftComments(latest, nowIso, trimmedName);
      return {
        ...latest,
        shots: latest.shots.map((s) =>
          pendingMap[s.id]
            ? {
                ...s,
                status: 'changes_requested' as const,
                comments: [...s.comments, pendingMap[s.id]],
              }
            : s
        ),
        clientName: trimmedName || latest.clientName,
        generalNote: trimmedGeneral || undefined,
        lastClientActivityAt: nowIso,
      };
    });

    if (!cloudOk || !saved) {
      setIsSubmittingEmail(false);
      return;
    }

    // Clear committed drafts
    setDraftsByShot({});
    setDraftTextByShot({});

    const emailRes = await sendClientReviewNotificationEmail({
      review: saved,
      action: 'revisions_submitted',
      clientName: trimmedName || saved.clientName,
      generalNote: trimmedGeneral || undefined,
    });

    setIsSubmittingEmail(false);

    if (emailRes.success) {
      showToast('success', 'Wszystkie uwagi zostały zapisane w chmurze i wysłane mailem do JC Studio!');
    } else {
      showToast('success', 'Wszystkie uwagi zostały bezpiecznie zapisane w panelu JC Studio!');
    }
  };

  const handleApproveWholeProject = async () => {
    if (!review) return;
    setIsSubmittingEmail(true);
    const nowIso = new Date().toISOString();
    const trimmedName = clientName.trim();
    const trimmedGeneral = generalNote.trim();

    const { saved, cloudOk } = await mutateReview((latest) => {
      const pendingMap = collectPendingDraftComments(latest, nowIso, trimmedName);
      return {
        ...latest,
        status: 'approved',
        shots: latest.shots.map((s) => {
          const extra = pendingMap[s.id];
          const comments = extra ? [...s.comments, extra] : s.comments;
          if ((s.round || 1) === (latest.currentRound || 1)) {
            return { ...s, status: 'approved' as const, comments };
          }
          return extra ? { ...s, comments } : s;
        }),
        clientName: trimmedName || latest.clientName,
        generalNote: trimmedGeneral || undefined,
        approvedAt: nowIso,
        approvedBy: trimmedName || latest.clientName || 'Klient',
        lastClientActivityAt: nowIso,
      };
    });

    if (!cloudOk || !saved) {
      setIsSubmittingEmail(false);
      return;
    }

    setDraftsByShot({});
    setDraftTextByShot({});

    await sendClientReviewNotificationEmail({
      review: saved,
      action: 'approved',
      clientName: trimmedName || saved.clientName,
      generalNote: trimmedGeneral || undefined,
    });

    setIsSubmittingEmail(false);
    setShowApproveModal(false);

    confetti({
      particleCount: 80,
      spread: 75,
      origin: { y: 0.7 },
      colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
    });

    showToast('success', 'Projekt został zaakceptowany i zapisany! Powiadomienie trafiło do JC Studio.');
  };

  const handleDownloadShot = async (shot: ClientReviewShot) => {
    const url = fullImageUrls[shot.id] || (await loadShotImage(shot));
    if (!url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = `${shot.title.replace(/[^a-z0-9ąćęłńóśźż _-]/gi, '').trim() || 'wizualizacja'}.webp`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const ambientOrbs = [
    { top: '-120px', left: '10%', size: 600, color: 'sage' as const, intensity: 0.2 },
    { top: '60px', right: '4%', size: 640, color: 'terracotta' as const, intensity: 0.18 },
    { top: '55%', left: '-6%', size: 540, color: 'terracotta' as const, intensity: 0.15 },
    { top: '78%', right: '8%', size: 560, color: 'sage' as const, intensity: 0.16 },
  ];

  const getOrbBackground = (color: 'sage' | 'terracotta', intensity: number) => {
    const rgb = color === 'sage' ? '200, 211, 190' : '217, 197, 192';
    return `radial-gradient(circle, rgba(${rgb}, ${intensity}) 0%, rgba(${rgb}, ${(intensity * 0.62).toFixed(3)}) 22%, rgba(${rgb}, ${(intensity * 0.28).toFixed(3)}) 46%, rgba(${rgb}, ${(intensity * 0.08).toFixed(3)}) 68%, rgba(${rgb}, 0) 86%)`;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070605] text-[#f5ede4] flex flex-col items-center justify-center p-6">
        <div className="w-24 mb-5 opacity-90">
          <JCStudioLogo variant="dark" />
        </div>
        <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.2em] text-[#b5a79a]">
          <Loader2 className="w-4 h-4 animate-spin text-[#d99b5a]" />
          <span>Ładowanie podglądu projektu...</span>
        </div>
      </div>
    );
  }

  if (notFound || !review) {
    return (
      <div className="min-h-screen bg-[#070605] text-[#f5ede4] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-24 mb-6 opacity-90">
          <JCStudioLogo variant="dark" />
        </div>
        <div className="max-w-md rounded-3xl border border-[#2a211b] bg-[#120e0b]/90 p-8 shadow-2xl space-y-3">
          <AlertCircle className="w-8 h-8 text-[#d99b5a] mx-auto" />
          <h1 className="text-xl font-medium text-[#f5ede4]">Link do podglądu jest nieaktywny</h1>
          <p className="text-sm text-[#9e8f82] leading-relaxed">
            Nie znaleziono projektu dla tego adresu. Sprawdź, czy link został skopiowany w całości lub skontaktuj się bezpośrednio z JC Studio.
          </p>
          <div className="pt-4 flex flex-wrap items-center justify-center gap-3 text-xs font-mono text-[#c4b5a5]">
            <a
              href="mailto:jc.visualization.studio@gmail.com"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#322720] bg-[#19130f] hover:border-[#d99b5a]/50 transition-colors"
            >
              <Mail className="w-3.5 h-3.5 text-[#d99b5a]" />
              jc.visualization.studio@gmail.com
            </a>
            <a
              href="tel:+48600113078"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#322720] bg-[#19130f] hover:border-[#d99b5a]/50 transition-colors"
            >
              <Phone className="w-3.5 h-3.5 text-[#d99b5a]" />
              +48 600 113 078
            </a>
          </div>
        </div>
      </div>
    );
  }

  const approvedCount = currentRoundShots.filter((s) => s.status === 'approved').length;
  const totalCurrentShots = currentRoundShots.length;
  const openCommentsCount = currentRoundShots.reduce(
    (sum, s) => sum + s.comments.filter((c) => c.author === 'client' && !c.resolved).length,
    0
  );
  const progressPct = totalCurrentShots > 0 ? Math.round((approvedCount / totalCurrentShots) * 100) : 0;
  const isFullyApproved = review.status === 'approved';

  const renderShotCommentsColumn = (shot: ClientReviewShot, isCompactModal = false) => {
    const draft = draftsByShot[shot.id] || EMPTY_DRAFT_ANNOTATION;
    const draftText = draftTextByShot[shot.id] || '';
    const draftActive = hasDraftAnnotation(draft);
    const clientComments = shot.comments.filter((c) => c.author === 'client');

    return (
      <div className={`flex flex-col h-full ${isCompactModal ? '' : 'bg-[#0e0a08]/95 border-t lg:border-t-0 lg:border-l border-[#241c17]'}`}>
        {/* Column header */}
        <div className="px-4 py-3.5 border-b border-[#221a15] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#9e8f82]">
            <MessageSquarePlus className="w-3.5 h-3.5 text-[#d99b5a]" />
            <span>Uwagi ({shot.comments.length})</span>
          </div>
          <button
            type="button"
            onClick={() => handleToggleShotApprove(shot)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all active:scale-95 ${
              shot.status === 'approved'
                ? 'bg-[#7ec29a]/20 border border-[#7ec29a]/50 text-[#9ee2b9]'
                : 'bg-[#f5ede4] hover:bg-white text-[#120d0a]'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span>{shot.status === 'approved' ? 'Zaakceptowane' : 'Akceptuję ujęcie'}</span>
          </button>
        </div>

        {/* Comments list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 sidebar-scroll max-h-[360px] lg:max-h-[430px]">
          {shot.comments.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <div className="w-9 h-9 rounded-xl bg-[#18120e] border border-[#2a211b] flex items-center justify-center mx-auto text-[#7a6b5e]">
                <Square className="w-4 h-4" />
              </div>
              <p className="text-xs text-[#9e8f82]">Brak uwag dla tego ujęcia</p>
              <p className="text-[11px] text-[#6d6056] leading-relaxed">
                Zaznacz prostokąt lub narysuj coś na wizualizacji obok albo wpisz uwagę bezpośrednio poniżej.
              </p>
            </div>
          ) : (
            shot.comments.map((c) => {
              const clientIdx = clientComments.findIndex((item) => item.id === c.id);
              const kindLabel = describeAnnotationType(c);
              return (
                <div
                  key={c.id}
                  onMouseEnter={() => setHoveredCommentId(c.id)}
                  onMouseLeave={() => setHoveredCommentId(null)}
                  className={`rounded-2xl p-3 border transition-all text-xs space-y-1.5 ${
                    hoveredCommentId === c.id
                      ? 'bg-[#1f1712] border-[#d99b5a]/60'
                      : c.author === 'studio'
                      ? 'bg-[#1a140f] border-[#d99b5a]/25'
                      : 'bg-[#15100c] border-[#29201a]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold shrink-0 ${
                          c.author === 'studio'
                            ? 'bg-[#d99b5a]/20 text-[#f1c38e]'
                            : c.resolved
                            ? 'bg-[#7ec29a]/20 text-[#9ee2b9]'
                            : c.box?.color === '#ef4444' || c.strokes?.[0]?.color === '#ef4444'
                            ? 'bg-[#ef4444] text-white'
                            : 'bg-[#f59e0b] text-[#120d0a]'
                        }`}
                      >
                        {c.author === 'studio' ? 'JC STUDIO' : c.resolved ? '✓' : `#${clientIdx + 1}`}
                      </span>
                      <span className="font-medium text-[#e9dfd4] truncate">
                        {c.author === 'studio' ? 'Jakub Cieślik' : c.authorName || 'Klient'}
                      </span>
                      {kindLabel && (
                        <span className="text-[10px] font-mono text-[#8a7c70] truncate">• {kindLabel}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {c.resolved && (
                        <span className="text-[10px] font-mono text-[#7ec29a]">Poprawione</span>
                      )}
                      {c.author === 'client' && !c.resolved && (
                        <button
                          type="button"
                          onClick={() => handleDeleteOwnComment(shot.id, c.id)}
                          className="p-1 rounded text-[#6e6055] hover:text-[#e07a68] transition-colors"
                          title="Usuń uwagę"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p
                    className={`leading-relaxed whitespace-pre-wrap ${
                      c.resolved ? 'line-through text-[#786b60]' : 'text-[#ddd1c5]'
                    }`}
                  >
                    {c.text}
                  </p>
                </div>
              );
            })
          )}
        </div>

        {/* Direct Inline Comment Input Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAddCommentForShot(shot.id);
          }}
          className="p-4 border-t border-[#221a15] bg-[#120d0a] space-y-2.5"
        >
          {draftActive && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#d99b5a]/15 border border-[#d99b5a]/40 text-[11px] text-[#f3c998]">
              <span className="flex items-center gap-1.5 truncate">
                {draft.box ? (
                  <Square className="w-3 h-3 shrink-0" />
                ) : draft.strokes.length > 0 ? (
                  <PenTool className="w-3 h-3 shrink-0" />
                ) : (
                  <MapPin className="w-3 h-3 shrink-0" />
                )}
                <span className="truncate">
                  Załączono:{' '}
                  {[
                    draft.box ? 'zaznaczony obszar' : null,
                    draft.strokes.length > 0
                      ? `${draft.strokes.length} ${draft.strokes.length === 1 ? 'rysunek' : 'rysunki'}`
                      : null,
                    typeof draft.pinX === 'number' ? 'punkt' : null,
                  ]
                    .filter(Boolean)
                    .join(' + ')}
                </span>
              </span>
              <button
                type="button"
                onClick={() =>
                  setDraftsByShot((prev) => ({ ...prev, [shot.id]: EMPTY_DRAFT_ANNOTATION }))
                }
                className="text-[#f3c998] hover:text-white shrink-0 text-xs"
                title="Usuń zaznaczenie"
              >
                ✕
              </button>
            </div>
          )}

          <textarea
            rows={2}
            value={draftText}
            onChange={(e) =>
              setDraftTextByShot((prev) => ({ ...prev, [shot.id]: e.target.value }))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleAddCommentForShot(shot.id);
              }
            }}
            placeholder={
              draftActive
                ? 'Opisz poprawkę dla zaznaczonego miejsca...'
                : 'Wpisz uwagę do tego ujęcia (albo zaznacz obszar / narysuj na wizce)...'
            }
            className="w-full rounded-2xl bg-[#1a1410] border border-[#322720] px-3.5 py-2.5 text-xs text-[#f5ede4] placeholder-[#6e6055] focus:outline-none focus:border-[#d99b5a]/60 resize-none"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-[#6e6055]">Enter = zapisz uwagę</span>
            <button
              type="submit"
              disabled={(!draftText.trim() && !draftActive) || isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#d99b5a] hover:bg-[#e5ab6d] text-[#120d0a] text-xs font-bold transition-all active:scale-95 disabled:opacity-40"
            >
              <Send className="w-3 h-3" />
              <span>Dodaj uwagę</span>
            </button>
          </div>
        </form>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#070605] text-[#f5ede4] relative overflow-x-hidden selection:bg-[#d99b5a]/30 pb-36">
      {/* Ambient JC Studio orbs */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        {ambientOrbs.map((orb, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              top: orb.top,
              left: orb.left,
              right: orb.right,
              width: `${orb.size}px`,
              height: `${orb.size}px`,
              borderRadius: '9999px',
              background: getOrbBackground(orb.color, orb.intensity),
            }}
          />
        ))}
      </div>

      {/* Toast notification */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-[90] max-w-sm animate-in fade-in slide-in-from-top-3 duration-200">
          <div
            className={`px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-xl text-xs font-medium flex items-center gap-2.5 ${
              toastMessage.type === 'success'
                ? 'bg-[#122017]/95 border-[#7ec29a]/40 text-[#b4e8c9]'
                : toastMessage.type === 'error'
                ? 'bg-[#261210]/95 border-[#e07a68]/40 text-[#f5b4a8]'
                : 'bg-[#1c1510]/95 border-[#d99b5a]/40 text-[#f1c38e]'
            }`}
          >
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#7ec29a]" />
            ) : toastMessage.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-[#e07a68]" />
            ) : (
              <Sparkles className="w-4 h-4 shrink-0 text-[#d99b5a]" />
            )}
            <span>{toastMessage.text}</span>
          </div>
        </div>
      )}

      {/* Top Sticky Studio Header */}
      <header className="sticky top-0 z-40 border-b border-[#241c17]/80 bg-[#090706]/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 shrink-0">
              <JCStudioLogo variant="dark" />
            </div>
            <div className="h-6 w-[1px] bg-[#2a211b] hidden sm:block" />
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#a6988b]">
                JC STUDIO • CLIENT REVIEW
              </div>
              <div className="text-sm font-medium text-[#f5ede4] truncate">{review.projectTitle}</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {saveState === 'saving' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1a1410] border border-[#d99b5a]/35 text-[11px] font-mono text-[#d99b5a]">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span className="hidden sm:inline">Zapisywanie...</span>
              </span>
            )}
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#132219] border border-[#7ec29a]/40 text-[11px] font-mono text-[#9ee2b9]">
                <Check className="w-3 h-3 text-[#7ec29a]" />
                <span className="hidden sm:inline">Zapisano w chmurze</span>
              </span>
            )}
            {saveState === 'error' && (
              <button
                type="button"
                onClick={handleRetrySave}
                title={saveErrorText || 'Błąd zapisu'}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2a1210] border border-[#e07a68]/60 text-[11px] font-mono text-[#f5b4a8] hover:bg-[#3a1714] transition-colors"
              >
                <AlertCircle className="w-3 h-3 text-[#e07a68]" />
                <span>Błąd zapisu • Ponów</span>
              </button>
            )}
            <span className="px-3 py-1 rounded-full text-[11px] font-mono uppercase tracking-wider bg-[#1a1410] border border-[#332720] text-[#d99b5a]">
              Runda {review.currentRound}
            </span>
            <a
              href="mailto:jc.visualization.studio@gmail.com"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#2c221b] bg-[#140f0c] hover:border-[#d99b5a]/40 text-[11px] font-mono text-[#b5a79a] hover:text-[#f5ede4] transition-colors"
            >
              <Mail className="w-3 h-3 text-[#d99b5a]" />
              Kontakt
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 pt-8 sm:pt-10 space-y-8">
        {/* Project Overview Banner */}
        <section className="rounded-3xl border border-[#2a211b] bg-[#110d0a]/85 backdrop-blur-xl p-6 sm:p-8 shadow-2xl">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-[0.18em] bg-[#1c1510] border border-[#342820] text-[#c8d3be]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#c8d3be]" />
                  Prywatny podgląd projektu
                </span>

                {isFullyApproved ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#7ec29a]/15 border border-[#7ec29a]/40 text-[#9ee2b9] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Zaakceptowany
                  </span>
                ) : openCommentsCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#e07a68]/15 border border-[#e07a68]/35 text-[#f3a697] font-semibold">
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    {openCommentsCount} {openCommentsCount === 1 ? 'uwaga' : openCommentsCount < 5 ? 'uwagi' : 'uwag'} do poprawy
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#d99b5a]/15 border border-[#d99b5a]/35 text-[#f1c38e]">
                    <Clock className="w-3.5 h-3.5" />
                    Oczekuje na decyzję
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-4xl font-light tracking-tight text-[#f8f3ed]">
                {review.projectTitle}
              </h1>

              {review.clientName && (
                <p className="text-xs font-mono uppercase tracking-[0.14em] text-[#a6988b]">
                  Przygotowane dla: <span className="text-[#f5ede4]">{review.clientName}</span>
                </p>
              )}

              {review.studioIntro && (
                <p className="text-sm text-[#b9ab9e] leading-relaxed">{review.studioIntro}</p>
              )}
            </div>

            {/* Progress & Client Name Box */}
            <div className="w-full lg:w-80 space-y-3 shrink-0">
              <div className="rounded-2xl bg-[#17120e] border border-[#2c221b] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-[#9e8f82]">Postęp akceptacji (Runda {review.currentRound})</span>
                  <span className="text-[#7ec29a] font-semibold">
                    {approvedCount} / {totalCurrentShots}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#241c17] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#d99b5a] to-[#7ec29a] transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-2xl bg-[#17120e] border border-[#2c221b] px-3.5 py-2">
                <span className="text-[10px] font-mono uppercase text-[#8a7c70] shrink-0">Podpis:</span>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Twoje imię / firma"
                  className="w-full bg-transparent text-xs text-[#f5ede4] placeholder-[#6b5e53] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {isFullyApproved && (
            <div className="mt-6 rounded-2xl bg-[#132219] border border-[#7ec29a]/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2.5 text-[#a7e6bf]">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-[#7ec29a]" />
                <span>
                  Projekt został zaakceptowany
                  {review.approvedBy ? ` przez ${review.approvedBy}` : ''}
                  {review.approvedAt
                    ? ` (${new Date(review.approvedAt).toLocaleString('pl-PL', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })})`
                    : ''}
                  . Dziękujemy!
                </span>
              </div>
            </div>
          )}

          {rounds.length > 1 && (
            <div className="mt-6 pt-5 border-t border-[#241c17] flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono uppercase text-[#8a7c70] mr-1">Wersje:</span>
              {rounds.map((r) => (
                <button
                  key={r}
                  onClick={() => setSelectedRound(r)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-mono transition-all ${
                    selectedRound === r
                      ? 'bg-[#f5ede4] text-[#0c0907] font-semibold shadow'
                      : 'bg-[#18120e] text-[#a6988b] border border-[#2c221b] hover:text-[#f5ede4]'
                  }`}
                >
                  Runda {r} {r === review.currentRound ? '(aktualna)' : ''}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Shots List: Spacious Split Card (Render + Markup Toolbar on Left | Side Comments Panel on Right) */}
        {visibleShots.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#2e231c] bg-[#110d0a]/60 p-14 text-center space-y-2">
            <p className="text-base text-[#f5ede4] font-light">Ujęcia dla Rundy {selectedRound} są w przygotowaniu</p>
            <p className="text-xs text-[#8a7c70]">Gdy JC Studio doda wizualizacje, pojawią się tutaj automatycznie.</p>
          </div>
        ) : (
          <div className="space-y-8">
            {visibleShots.map((shot, idx) => {
              const imgSrc = fullImageUrls[shot.id] || shot.imageUrl || shot.thumbDataUrl || '';
              const openShotComments = shot.comments.filter((c) => c.author === 'client' && !c.resolved);

              return (
                <article
                  key={shot.id}
                  className={`rounded-3xl border overflow-hidden bg-[#110d0a]/92 shadow-2xl transition-colors ${
                    shot.status === 'approved'
                      ? 'border-[#7ec29a]/40'
                      : openShotComments.length > 0
                      ? 'border-[#e07a68]/40'
                      : 'border-[#29201a]'
                  }`}
                >
                  <div className="grid grid-cols-1 lg:grid-cols-[1fr_370px]">
                    {/* LEFT: Shot Header + Interactive Drawing/Box Stage */}
                    <div className="p-4 sm:p-5 space-y-3 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="px-2 py-0.5 rounded-lg bg-[#1c1510] border border-[#2e231c] text-[10px] font-mono text-[#a6988b] shrink-0">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <h2 className="text-base sm:text-lg font-medium text-[#f8f3ed] truncate">
                            {shot.title}
                          </h2>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {shot.status === 'approved' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono uppercase bg-[#7ec29a]/15 border border-[#7ec29a]/40 text-[#9ee2b9]">
                              <Check className="w-3 h-3" /> Zaakceptowane
                            </span>
                          ) : openShotComments.length > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono uppercase bg-[#e07a68]/15 border border-[#e07a68]/40 text-[#f5b4a8]">
                              Poprawki ({openShotComments.length})
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-mono uppercase bg-[#1a1410] border border-[#2f251e] text-[#b5a79a]">
                              Do oceny
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => handleDownloadShot(shot)}
                            className="p-1.5 rounded-lg bg-[#1a1410] hover:bg-[#251d17] border border-[#2e231c] text-[#a6988b] hover:text-[#f5ede4] transition-colors"
                            title="Pobierz podgląd"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <RenderAnnotationStage
                        imageSrc={imgSrc}
                        imageAlt={shot.title}
                        comments={shot.comments}
                        draft={draftsByShot[shot.id] || EMPTY_DRAFT_ANNOTATION}
                        draftText={draftTextByShot[shot.id] || ''}
                        onDraftChange={(next) =>
                          setDraftsByShot((prev) => ({ ...prev, [shot.id]: next }))
                        }
                        onDraftTextChange={(text) =>
                          setDraftTextByShot((prev) => ({ ...prev, [shot.id]: text }))
                        }
                        onSubmitDraft={() => handleAddCommentForShot(shot.id)}
                        hoveredCommentId={hoveredCommentId}
                        onSelectComment={(cid) => setHoveredCommentId(cid)}
                        onOpenFullscreen={() => setFullscreenShotId(shot.id)}
                        isLoadingFull={Boolean(loadingFullShotIds[shot.id])}
                        isSaving={isSaving}
                      />
                    </div>

                    {/* RIGHT: Always-Visible Comments & Direct Note Input right next to the Render */}
                    {renderShotCommentsColumn(shot)}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* General note box */}
        {visibleShots.length > 0 && (
          <section className="rounded-3xl border border-[#28201a] bg-[#110d0a]/80 p-5 sm:p-6 space-y-3">
            <label className="block text-xs font-mono uppercase tracking-wider text-[#a6988b]">
              Wiadomość ogólna do projektu (opcjonalnie)
            </label>
            <textarea
              rows={2}
              value={generalNote}
              onChange={(e) => setGeneralNote(e.target.value)}
              placeholder="Np. Ogólny kierunek światła super, zależy nam jeszcze na korekcie elewacji na ujęciu 2..."
              className="w-full rounded-2xl bg-[#17120e] border border-[#2d231c] px-4 py-3 text-sm text-[#f5ede4] placeholder-[#685b50] focus:outline-none focus:border-[#d99b5a]/60 resize-none"
            />
          </section>
        )}

        <footer className="pt-4 pb-6 text-center text-[11px] font-mono text-[#6e6156]">
          JC Studio • Jakub Cieślik • Architectural CGI & Visual Identity
        </footer>
      </main>

      {/* Sticky Bottom Decision Bar */}
      {totalCurrentShots > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t border-[#2a211b] bg-[#0b0806]/92 backdrop-blur-xl">
          <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-mono text-[#a6988b]">
                Zaakceptowane: <strong className="text-[#7ec29a]">{approvedCount}/{totalCurrentShots}</strong>
              </span>
              <span className="text-[#3a2e25]">•</span>
              <span className="font-mono text-[#a6988b]">
                Uwagi: <strong className={openCommentsCount > 0 ? 'text-[#f1c38e]' : 'text-[#9e8f82]'}>{openCommentsCount}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                onClick={handleSendRevisionsToStudio}
                disabled={isSubmittingEmail}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-[#1e1712] hover:bg-[#2a211a] border border-[#3c2f25] text-xs font-medium text-[#f5ede4] transition-all active:scale-95 disabled:opacity-60"
              >
                {isSubmittingEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 text-[#d99b5a]" />}
                <span>Wyślij uwagi do studia</span>
              </button>

              <button
                onClick={() => setShowApproveModal(true)}
                disabled={isSubmittingEmail}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c] text-xs font-bold shadow-lg shadow-[#7ec29a]/20 transition-all active:scale-95 disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isFullyApproved ? 'Projekt zaakceptowany' : 'Akceptuję cały projekt'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Whole Project Approval Modal */}
      {showApproveModal && (
        <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl border border-[#3a2e24] bg-[#130f0c] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-[#7ec29a]">
                  Akceptacja projektu
                </span>
                <h3 className="text-lg font-medium text-[#f5ede4] mt-1">
                  Potwierdzić akceptację Rundy {review.currentRound}?
                </h3>
              </div>
              <button
                onClick={() => setShowApproveModal(false)}
                className="p-1.5 rounded-full text-[#8a7c70] hover:text-[#f5ede4] hover:bg-[#221a14]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#b5a79a] leading-relaxed">
              Wszystkie ujęcia z Rundy {review.currentRound} zostaną oznaczone jako <strong className="text-[#7ec29a]">Zaakceptowane</strong>, a JC Studio otrzyma natychmiastowe powiadomienie e-mail, aby przejść do finalnych plików w wysokiej rozdzielczości.
            </p>

            <div className="space-y-1.5">
              <label className="text-[11px] font-mono text-[#9e8f82]">Twoje imię / podpis</label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Np. Anna Kowalska"
                className="w-full rounded-xl bg-[#1a1410] border border-[#332720] px-3.5 py-2.5 text-sm text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]/60"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setShowApproveModal(false)}
                className="px-4 py-2 rounded-full text-xs text-[#9e8f82] hover:text-[#f5ede4]"
              >
                Anuluj
              </button>
              <button
                onClick={handleApproveWholeProject}
                disabled={isSubmittingEmail}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c] text-xs font-bold transition-all active:scale-95 disabled:opacity-60"
              >
                {isSubmittingEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>Tak, akceptuję projekt</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL-SCREEN INTERACTIVE ANNOTATION LIGHTBOX */}
      {fullscreenShot && (
        <div className="fixed inset-0 z-[70] bg-[#060504]/98 backdrop-blur-xl flex flex-col lg:flex-row">
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-[#221a15] bg-[#0b0907]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => setFullscreenShotId(null)}
                  className="p-2 rounded-full bg-[#1a1410] hover:bg-[#261d17] border border-[#2f251e] text-[#f5ede4]"
                  title="Zamknij pełny ekran (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#f5ede4] truncate">{fullscreenShot.title}</div>
                  <div className="text-[11px] font-mono text-[#8a7c70]">
                    Ujęcie {fullscreenShotIndex + 1} z {visibleShots.length} • Runda {fullscreenShot.round}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {visibleShots.length > 1 && (
                  <>
                    <button
                      onClick={() => {
                        const prevIdx = (fullscreenShotIndex - 1 + visibleShots.length) % visibleShots.length;
                        setFullscreenShotId(visibleShots[prevIdx].id);
                      }}
                      className="p-2 rounded-full bg-[#17120e] border border-[#2d231c] text-[#c4b5a5] hover:text-[#f5ede4]"
                      title="Poprzednie ujęcie (←)"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => {
                        const nextIdx = (fullscreenShotIndex + 1) % visibleShots.length;
                        setFullscreenShotId(visibleShots[nextIdx].id);
                      }}
                      className="p-2 rounded-full bg-[#17120e] border border-[#2d231c] text-[#c4b5a5] hover:text-[#f5ede4]"
                      title="Następne ujęcie (→)"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  onClick={() => handleDownloadShot(fullscreenShot)}
                  className="p-2 rounded-full bg-[#17120e] border border-[#2d231c] text-[#c4b5a5] hover:text-[#f5ede4]"
                  title="Pobierz podgląd"
                >
                  <Download className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 sm:p-6 flex items-center justify-center">
              <div className="w-full max-w-5xl">
                <RenderAnnotationStage
                  imageSrc={
                    fullImageUrls[fullscreenShot.id] ||
                    fullscreenShot.imageUrl ||
                    fullscreenShot.thumbDataUrl ||
                    ''
                  }
                  imageAlt={fullscreenShot.title}
                  comments={fullscreenShot.comments}
                  draft={draftsByShot[fullscreenShot.id] || EMPTY_DRAFT_ANNOTATION}
                  draftText={draftTextByShot[fullscreenShot.id] || ''}
                  onDraftChange={(next) =>
                    setDraftsByShot((prev) => ({ ...prev, [fullscreenShot.id]: next }))
                  }
                  onDraftTextChange={(text) =>
                    setDraftTextByShot((prev) => ({ ...prev, [fullscreenShot.id]: text }))
                  }
                  onSubmitDraft={() => handleAddCommentForShot(fullscreenShot.id)}
                  hoveredCommentId={hoveredCommentId}
                  onSelectComment={(cid) => setHoveredCommentId(cid)}
                  isFullscreen
                  isLoadingFull={Boolean(loadingFullShotIds[fullscreenShot.id])}
                  isSaving={isSaving}
                />
              </div>
            </div>
          </div>

          <aside className="w-full lg:w-[390px] border-t lg:border-t-0 lg:border-l border-[#241c17] bg-[#0f0b09] max-h-[42vh] lg:max-h-none flex flex-col">
            {renderShotCommentsColumn(fullscreenShot, true)}
          </aside>
        </div>
      )}
    </div>
  );
};
