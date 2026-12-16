import React, { useEffect, useState, useRef, useMemo } from 'react';
import type { ClientReview, ClientReviewComment, ClientReviewShot } from '../types';
import {
  CLIENT_REVIEW_KEY_PREFIX,
  loadClientReview,
  loadShotImage,
  saveClientReview,
  sendClientReviewNotificationEmail,
} from '../lib/clientReview';
import { supabase } from '../lib/supabase';
import { JCStudioLogo } from './brand/JCStudioLogo';
import confetti from 'canvas-confetti';
import {
  Check,
  CheckCircle2,
  MessageSquarePlus,
  MapPin,
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Send,
  Loader2,
  Download,
  Sparkles,
  Trash2,
  AlertCircle,
  Mail,
  Phone,
  Clock,
  Maximize2,
} from 'lucide-react';

interface ClientReviewPublicViewProps {
  token: string;
}

const CLIENT_NAME_STORAGE_KEY = 'jc_review_client_name';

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

  // Lightbox / interactive review state
  const [activeShotId, setActiveShotId] = useState<string | null>(null);
  const [fullImageUrls, setFullImageUrls] = useState<Record<string, string>>({});
  const [loadingFullShotId, setLoadingFullShotId] = useState<string | null>(null);
  const [isPinMode, setIsPinMode] = useState<boolean>(true);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [draftPin, setDraftPin] = useState<{ x: number; y: number } | null>(null);
  const [commentText, setCommentText] = useState<string>('');
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);

  // Submission / feedback state
  const [isSaving, setIsSaving] = useState(false);
  const [isSubmittingEmail, setIsSubmittingEmail] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [showApproveModal, setShowApproveModal] = useState(false);

  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageContainerRef = useRef<HTMLDivElement | null>(null);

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

  // Available rounds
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

  const activeShot = useMemo(() => {
    if (!activeShotId || !review) return null;
    return review.shots.find((s) => s.id === activeShotId) || null;
  }, [activeShotId, review]);

  const activeShotIndex = useMemo(() => {
    if (!activeShotId) return -1;
    return visibleShots.findIndex((s) => s.id === activeShotId);
  }, [activeShotId, visibleShots]);

  // Load full-resolution image whenever a shot opens in Lightbox
  useEffect(() => {
    if (!activeShot) return;
    if (fullImageUrls[activeShot.id]) return;

    let cancelled = false;
    setLoadingFullShotId(activeShot.id);

    loadShotImage(activeShot).then((url) => {
      if (cancelled) return;
      if (url) {
        setFullImageUrls((prev) => ({ ...prev, [activeShot.id]: url }));
      }
      setLoadingFullShotId((curr) => (curr === activeShot.id ? null : curr));
    });

    return () => {
      cancelled = true;
    };
  }, [activeShot, fullImageUrls]);

  // Keyboard navigation in lightbox
  useEffect(() => {
    if (!activeShotId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        if (e.key === 'Escape') {
          target.blur();
        }
        return;
      }
      if (e.key === 'Escape') {
        setActiveShotId(null);
        setDraftPin(null);
        setIsZoomed(false);
      } else if (e.key === 'ArrowRight' && visibleShots.length > 1) {
        const nextIdx = (activeShotIndex + 1) % visibleShots.length;
        setActiveShotId(visibleShots[nextIdx].id);
        setDraftPin(null);
        setIsZoomed(false);
      } else if (e.key === 'ArrowLeft' && visibleShots.length > 1) {
        const prevIdx = (activeShotIndex - 1 + visibleShots.length) % visibleShots.length;
        setActiveShotId(visibleShots[prevIdx].id);
        setDraftPin(null);
        setIsZoomed(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeShotId, activeShotIndex, visibleShots]);

  // Persist helper
  const persistReview = async (updated: ClientReview) => {
    setReview(updated);
    setIsSaving(true);
    try {
      const { review: saved } = await saveClientReview(updated);
      setReview(saved);
    } catch {
      showToast('error', 'Nie udało się zapisać zmian w chmurze. Spróbuj ponownie.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleShotApprove = async (shot: ClientReviewShot) => {
    if (!review) return;
    const nextStatus = shot.status === 'approved' ? 'pending' : 'approved';
    const nowIso = new Date().toISOString();

    const updatedShots = review.shots.map((s) =>
      s.id === shot.id
        ? {
            ...s,
            status: nextStatus as ClientReviewShot['status'],
          }
        : s
    );

    const updated: ClientReview = {
      ...review,
      shots: updatedShots,
      clientName: clientName.trim() || review.clientName,
      lastClientActivityAt: nowIso,
    };

    await persistReview(updated);

    if (nextStatus === 'approved') {
      showToast('success', `Zaakceptowano ujęcie „${shot.title}”`);
    }
  };

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPinMode || isZoomed) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));
    setDraftPin({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
    setTimeout(() => commentInputRef.current?.focus(), 60);
  };

  const handleAddComment = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!review || !activeShot || !commentText.trim()) return;

    const nowIso = new Date().toISOString();
    const newComment: ClientReviewComment = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      author: 'client',
      authorName: clientName.trim() || review.clientName || 'Klient',
      text: commentText.trim(),
      createdAt: nowIso,
      resolved: false,
      ...(draftPin ? { pinX: draftPin.x, pinY: draftPin.y } : {}),
    };

    const updatedShots = review.shots.map((s) =>
      s.id === activeShot.id
        ? {
            ...s,
            status: 'changes_requested' as const,
            comments: [...s.comments, newComment],
          }
        : s
    );

    const updated: ClientReview = {
      ...review,
      shots: updatedShots,
      clientName: clientName.trim() || review.clientName,
      lastClientActivityAt: nowIso,
    };

    setCommentText('');
    setDraftPin(null);
    await persistReview(updated);
    showToast('info', 'Uwaga zapisana! Po dodaniu wszystkich uwag kliknij „Wyślij uwagi do studia”.');
  };

  const handleDeleteOwnComment = async (shotId: string, commentId: string) => {
    if (!review) return;
    const nowIso = new Date().toISOString();
    const updatedShots = review.shots.map((s) => {
      if (s.id !== shotId) return s;
      const nextComments = s.comments.filter((c) => c.id !== commentId);
      const stillHasOpenClient = nextComments.some((c) => c.author === 'client' && !c.resolved);
      return {
        ...s,
        comments: nextComments,
        status: !stillHasOpenClient && s.status === 'changes_requested' ? ('pending' as const) : s.status,
      };
    });

    await persistReview({
      ...review,
      shots: updatedShots,
      lastClientActivityAt: nowIso,
    });
  };

  const handleSendRevisionsToStudio = async () => {
    if (!review) return;
    setIsSubmittingEmail(true);
    const nowIso = new Date().toISOString();

    const updated: ClientReview = {
      ...review,
      clientName: clientName.trim() || review.clientName,
      generalNote: generalNote.trim() || undefined,
      lastClientActivityAt: nowIso,
    };

    const { review: saved } = await saveClientReview(updated);
    setReview(saved);

    const emailRes = await sendClientReviewNotificationEmail({
      review: saved,
      action: 'revisions_submitted',
      clientName: clientName.trim() || saved.clientName,
      generalNote: generalNote.trim() || undefined,
    });

    setIsSubmittingEmail(false);

    if (emailRes.success) {
      showToast('success', 'Uwagi zostały wysłane do JC Studio! Jakub otrzymał powiadomienie.');
    } else {
      showToast('info', 'Uwagi zostały zapisane w systemie JC Studio.');
    }
  };

  const handleApproveWholeProject = async () => {
    if (!review) return;
    setIsSubmittingEmail(true);
    const nowIso = new Date().toISOString();

    const updatedShots = review.shots.map((s) =>
      (s.round || 1) === (review.currentRound || 1)
        ? { ...s, status: 'approved' as const }
        : s
    );

    const updated: ClientReview = {
      ...review,
      status: 'approved',
      shots: updatedShots,
      clientName: clientName.trim() || review.clientName,
      generalNote: generalNote.trim() || undefined,
      approvedAt: nowIso,
      approvedBy: clientName.trim() || review.clientName || 'Klient',
      lastClientActivityAt: nowIso,
    };

    const { review: saved } = await saveClientReview(updated);
    setReview(saved);

    await sendClientReviewNotificationEmail({
      review: saved,
      action: 'approved',
      clientName: clientName.trim() || saved.clientName,
      generalNote: generalNote.trim() || undefined,
    });

    setIsSubmittingEmail(false);
    setShowApproveModal(false);

    confetti({
      particleCount: 80,
      spread: 75,
      origin: { y: 0.7 },
      colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
    });

    showToast('success', 'Projekt został zaakceptowany! Powiadomienie trafiło do JC Studio.');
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

  // Ambient orbs matching JC Studio public portfolio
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

  const activeShotImageSrc = activeShot
    ? fullImageUrls[activeShot.id] || activeShot.imageUrl || activeShot.thumbDataUrl || ''
    : '';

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
      <header className="sticky top-0 z-40 border-b border-[#241c17]/80 bg-[#090706]/80 backdrop-blur-xl">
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
            {isSaving && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono text-[#d99b5a]">
                <Loader2 className="w-3 h-3 animate-spin" />
                Zapisywanie...
              </span>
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
      <main className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 pt-8 sm:pt-12 space-y-8">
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

          {/* Approved confirmation strip */}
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

          {/* Round switcher if multiple rounds */}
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

        {/* How it works micro-hint */}
        {visibleShots.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-[#9e8f82]">
            <div className="flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>
                Kliknij dowolne ujęcie, aby otworzyć pełny ekran i <strong className="text-[#f5ede4]">przypiąć uwagę w dokładnym miejscu na wizualizacji</strong>.
              </span>
            </div>
            <span className="font-mono text-[11px] text-[#7a6b5e]">
              {visibleShots.length} {visibleShots.length === 1 ? 'ujęcie' : visibleShots.length < 5 ? 'ujęcia' : 'ujęć'} w Rundzie {selectedRound}
            </span>
          </div>
        )}

        {/* Shots Grid */}
        {visibleShots.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#2e231c] bg-[#110d0a]/60 p-14 text-center space-y-2">
            <p className="text-base text-[#f5ede4] font-light">Ujęcia dla Rundy {selectedRound} są w przygotowaniu</p>
            <p className="text-xs text-[#8a7c70]">Gdy JC Studio doda wizualizacje, pojawią się tutaj automatycznie.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {visibleShots.map((shot) => {
              const openShotComments = shot.comments.filter((c) => c.author === 'client' && !c.resolved);
              const pinnedComments = shot.comments.filter(
                (c) => typeof c.pinX === 'number' && typeof c.pinY === 'number'
              );
              const previewSrc = fullImageUrls[shot.id] || shot.thumbDataUrl || shot.imageUrl || '';

              return (
                <article
                  key={shot.id}
                  className={`group rounded-3xl border overflow-hidden bg-[#110d0a]/90 transition-all duration-300 shadow-2xl flex flex-col ${
                    shot.status === 'approved'
                      ? 'border-[#7ec29a]/40'
                      : openShotComments.length > 0
                      ? 'border-[#e07a68]/40'
                      : 'border-[#29201a] hover:border-[#44352a]'
                  }`}
                >
                  {/* Preview image with pins */}
                  <div
                    onClick={() => {
                      setActiveShotId(shot.id);
                      setDraftPin(null);
                      setIsZoomed(false);
                    }}
                    className="relative aspect-[16/10] bg-[#0a0807] overflow-hidden cursor-pointer"
                  >
                    {previewSrc ? (
                      <img
                        src={previewSrc}
                        alt={shot.title}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-[#7a6b5e]">
                        Brak podglądu
                      </div>
                    )}

                    {/* Subtle gradient vignette */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25 opacity-80 group-hover:opacity-90 transition-opacity" />

                    {/* Existing pins preview */}
                    {pinnedComments.map((c, idx) => (
                      <div
                        key={c.id}
                        style={{ left: `${c.pinX}%`, top: `${c.pinY}%` }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-[10px] font-mono font-bold flex items-center justify-center shadow-lg border-2 ${
                          c.resolved
                            ? 'bg-[#7ec29a] text-[#09120c] border-white/80'
                            : 'bg-[#d99b5a] text-[#120d0a] border-white'
                        }`}
                      >
                        {c.resolved ? '✓' : idx + 1}
                      </div>
                    ))}

                    {/* Top status pill */}
                    <div className="absolute top-3.5 left-3.5 flex items-center gap-2">
                      {shot.status === 'approved' ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#0f1f15]/90 border border-[#7ec29a]/50 text-[#9ee2b9] backdrop-blur-md">
                          <Check className="w-3 h-3" />
                          Zaakceptowane
                        </span>
                      ) : openShotComments.length > 0 ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#24100d]/90 border border-[#e07a68]/50 text-[#f5b4a8] backdrop-blur-md">
                          <MapPin className="w-3 h-3" />
                          Uwagi ({openShotComments.length})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#15100c]/85 border border-[#3a2d24] text-[#d9c8b8] backdrop-blur-md">
                          Do akceptacji
                        </span>
                      )}
                    </div>

                    {/* Fullscreen hover indicator */}
                    <div className="absolute top-3.5 right-3.5 p-2 rounded-full bg-black/60 border border-white/15 text-[#f5ede4] opacity-80 group-hover:opacity-100 transition-all backdrop-blur-md">
                      <Maximize2 className="w-3.5 h-3.5" />
                    </div>

                    {/* Shot title over bottom edge */}
                    <div className="absolute bottom-3.5 left-4 right-4 flex items-end justify-between gap-3">
                      <h3 className="text-base sm:text-lg font-medium text-[#f8f3ed] drop-shadow">
                        {shot.title}
                      </h3>
                      <span className="text-[10px] font-mono uppercase text-[#d8cabd] bg-black/50 px-2.5 py-1 rounded-full backdrop-blur-sm shrink-0">
                        Kliknij, aby ocenić
                      </span>
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="p-4 flex flex-wrap items-center justify-between gap-2.5 bg-[#120e0b]">
                    <button
                      onClick={() => {
                        setActiveShotId(shot.id);
                        setDraftPin(null);
                        setIsZoomed(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1c1611] hover:bg-[#261e17] border border-[#322720] text-xs font-medium text-[#e9dfd4] transition-all"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5 text-[#d99b5a]" />
                      <span>
                        {shot.comments.length > 0 ? `Uwagi (${shot.comments.length})` : 'Dodaj uwagę'}
                      </span>
                    </button>

                    <button
                      onClick={() => handleToggleShotApprove(shot)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95 ${
                        shot.status === 'approved'
                          ? 'bg-[#7ec29a]/20 border border-[#7ec29a]/50 text-[#9ee2b9] hover:bg-[#7ec29a]/30'
                          : 'bg-[#f5ede4] hover:bg-white text-[#120d0a]'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{shot.status === 'approved' ? 'Zaakceptowane' : 'Akceptuję ujęcie'}</span>
                    </button>
                  </div>

                  {/* Compact preview of latest comments right below card */}
                  {shot.comments.length > 0 && (
                    <div className="px-4 pb-4 pt-1 space-y-1.5 border-t border-[#1e1712] bg-[#0e0b09]">
                      {shot.comments.slice(0, 3).map((c, idx) => (
                        <div
                          key={c.id}
                          className="flex items-start gap-2 text-xs text-[#b8aa9d]"
                        >
                          <span
                            className={`mt-0.5 shrink-0 px-1.5 py-0.2 rounded text-[10px] font-mono font-semibold ${
                              c.author === 'studio'
                                ? 'bg-[#d99b5a]/20 text-[#f1c38e]'
                                : c.resolved
                                ? 'bg-[#7ec29a]/20 text-[#9ee2b9]'
                                : 'bg-[#2a2019] text-[#d99b5a]'
                            }`}
                          >
                            {c.author === 'studio' ? 'JC' : c.resolved ? '✓' : `#${idx + 1}`}
                          </span>
                          <span className={`line-clamp-1 ${c.resolved ? 'line-through text-[#6e6258]' : ''}`}>
                            {c.text}
                          </span>
                        </div>
                      ))}
                      {shot.comments.length > 3 && (
                        <button
                          onClick={() => setActiveShotId(shot.id)}
                          className="text-[11px] font-mono text-[#d99b5a] hover:underline"
                        >
                          + pokaż wszystkie ({shot.comments.length})
                        </button>
                      )}
                    </div>
                  )}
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

        {/* Studio footer */}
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

      {/* FULL-SCREEN INTERACTIVE REVIEW LIGHTBOX */}
      {activeShot && (
        <div className="fixed inset-0 z-[70] bg-[#060504]/97 backdrop-blur-xl flex flex-col lg:flex-row">
          {/* Left: Render Canvas + Interactive Pins */}
          <div className="flex-1 flex flex-col min-h-0 relative">
            {/* Lightbox Top Bar */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-[#221a15] bg-[#0b0907]/90">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => {
                    setActiveShotId(null);
                    setDraftPin(null);
                    setIsZoomed(false);
                  }}
                  className="p-2 rounded-full bg-[#1a1410] hover:bg-[#261d17] border border-[#2f251e] text-[#f5ede4] transition-colors"
                  title="Zamknij (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#f5ede4] truncate">{activeShot.title}</div>
                  <div className="text-[11px] font-mono text-[#8a7c70]">
                    Ujęcie {activeShotIndex + 1} z {visibleShots.length} • Runda {activeShot.round}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setIsPinMode((prev) => !prev);
                    setIsZoomed(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    isPinMode && !isZoomed
                      ? 'bg-[#d99b5a]/20 border-[#d99b5a]/60 text-[#f3c998]'
                      : 'bg-[#17120e] border-[#2d231c] text-[#a6988b] hover:text-[#f5ede4]'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Tryb pinezki</span>
                </button>

                <button
                  onClick={() => {
                    setIsZoomed((prev) => !prev);
                    setDraftPin(null);
                  }}
                  className={`p-2 rounded-full border transition-all ${
                    isZoomed
                      ? 'bg-[#f5ede4] text-[#0c0907] border-[#f5ede4]'
                      : 'bg-[#17120e] border-[#2d231c] text-[#a6988b] hover:text-[#f5ede4]'
                  }`}
                  title={isZoomed ? 'Oddal (1×)' : 'Powiększ (2×)'}
                >
                  {isZoomed ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
                </button>

                <button
                  onClick={() => handleDownloadShot(activeShot)}
                  className="p-2 rounded-full bg-[#17120e] border border-[#2d231c] text-[#a6988b] hover:text-[#f5ede4] transition-colors"
                  title="Pobierz podgląd"
                >
                  <Download className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Image viewport */}
            <div className="flex-1 relative overflow-auto flex items-center justify-center p-4 sm:p-8 select-none">
              {visibleShots.length > 1 && !isZoomed && (
                <>
                  <button
                    onClick={() => {
                      const prevIdx = (activeShotIndex - 1 + visibleShots.length) % visibleShots.length;
                      setActiveShotId(visibleShots[prevIdx].id);
                      setDraftPin(null);
                    }}
                    className="hidden sm:flex absolute left-4 z-20 p-2.5 rounded-full bg-black/65 hover:bg-black/90 border border-white/15 text-[#f5ede4] transition-all"
                    title="Poprzednie ujęcie"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => {
                      const nextIdx = (activeShotIndex + 1) % visibleShots.length;
                      setActiveShotId(visibleShots[nextIdx].id);
                      setDraftPin(null);
                    }}
                    className="hidden sm:flex absolute right-4 z-20 p-2.5 rounded-full bg-black/65 hover:bg-black/90 border border-white/15 text-[#f5ede4] transition-all"
                    title="Następne ujęcie"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}

              <div
                ref={imageContainerRef}
                onClick={handleImageClick}
                className={`relative inline-block transition-transform duration-300 ${
                  isZoomed ? 'scale-150 cursor-zoom-out origin-center' : isPinMode ? 'cursor-crosshair' : 'cursor-default'
                }`}
              >
                <img
                  src={activeShotImageSrc}
                  alt={activeShot.title}
                  className="max-h-[60vh] lg:max-h-[82vh] max-w-full rounded-xl shadow-2xl border border-[#261e18] block"
                  draggable={false}
                />

                {loadingFullShotId === activeShot.id && (
                  <div className="absolute bottom-3 right-3 px-3 py-1.5 rounded-full bg-black/75 border border-white/10 text-[11px] font-mono text-[#d99b5a] flex items-center gap-1.5 backdrop-blur-md">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Wczytywanie pełnej jakości...
                  </div>
                )}

                {/* Existing Comment Pins */}
                {activeShot.comments.map((c, idx) => {
                  if (typeof c.pinX !== 'number' || typeof c.pinY !== 'number') return null;
                  const isHighlighted = hoveredCommentId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setHoveredCommentId(c.id);
                      }}
                      style={{ left: `${c.pinX}%`, top: `${c.pinY}%` }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full text-xs font-mono font-bold flex items-center justify-center shadow-xl border-2 transition-transform ${
                        isHighlighted ? 'scale-125 ring-4 ring-[#d99b5a]/40 z-30' : 'hover:scale-110 z-20'
                      } ${
                        c.resolved
                          ? 'bg-[#7ec29a] text-[#09120c] border-white'
                          : 'bg-[#d99b5a] text-[#120d0a] border-white'
                      }`}
                      title={c.text}
                    >
                      {c.resolved ? '✓' : idx + 1}
                    </button>
                  );
                })}

                {/* Draft new pin */}
                {draftPin && (
                  <div
                    style={{ left: `${draftPin.x}%`, top: `${draftPin.y}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#e07a68] text-white border-2 border-white shadow-2xl flex items-center justify-center animate-bounce z-30"
                  >
                    <MapPin className="w-4 h-4" />
                  </div>
                )}
              </div>
            </div>

            {isPinMode && !isZoomed && (
              <div className="px-4 py-2 text-center text-[11px] font-mono text-[#9e8f82] border-t border-[#1d1612] bg-[#0b0907]/80">
                Kliknij dowolny punkt na wizualizacji, aby przypiąć uwagę w dokładnym miejscu
              </div>
            )}
          </div>

          {/* Right Panel: Comments & Approval for Active Shot */}
          <aside className="w-full lg:w-[390px] border-t lg:border-t-0 lg:border-l border-[#241c17] bg-[#0f0b09] flex flex-col max-h-[42vh] lg:max-h-none">
            {/* Shot Decision Header */}
            <div className="p-4 border-b border-[#221a15] flex items-center justify-between gap-2">
              <div className="text-xs font-mono uppercase tracking-wider text-[#9e8f82]">
                Uwagi ({activeShot.comments.length})
              </div>
              <button
                onClick={() => handleToggleShotApprove(activeShot)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-95 ${
                  activeShot.status === 'approved'
                    ? 'bg-[#7ec29a]/20 border border-[#7ec29a]/50 text-[#9ee2b9]'
                    : 'bg-[#f5ede4] hover:bg-white text-[#120d0a]'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>{activeShot.status === 'approved' ? 'Zaakceptowane' : 'Akceptuję ujęcie'}</span>
              </button>
            </div>

            {/* Comments List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 sidebar-scroll">
              {activeShot.comments.length === 0 ? (
                <div className="py-8 text-center space-y-1.5">
                  <MapPin className="w-6 h-6 text-[#5d5046] mx-auto" />
                  <p className="text-xs text-[#9e8f82]">Brak uwag dla tego ujęcia.</p>
                  <p className="text-[11px] text-[#6d6056]">
                    Kliknij miejsce na renderze lub wpisz komentarz poniżej.
                  </p>
                </div>
              ) : (
                activeShot.comments.map((c, idx) => (
                  <div
                    key={c.id}
                    onMouseEnter={() => setHoveredCommentId(c.id)}
                    onMouseLeave={() => setHoveredCommentId(null)}
                    className={`rounded-2xl p-3 border transition-all text-xs space-y-1.5 ${
                      hoveredCommentId === c.id
                        ? 'bg-[#1f1712] border-[#d99b5a]/50'
                        : c.author === 'studio'
                        ? 'bg-[#1a1510] border-[#d99b5a]/25'
                        : 'bg-[#16110d] border-[#29201a]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                            c.author === 'studio'
                              ? 'bg-[#d99b5a]/20 text-[#f1c38e]'
                              : c.resolved
                              ? 'bg-[#7ec29a]/20 text-[#9ee2b9]'
                              : 'bg-[#d99b5a] text-[#120d0a]'
                          }`}
                        >
                          {c.author === 'studio' ? 'JC STUDIO' : c.resolved ? '✓' : `#${idx + 1}`}
                        </span>
                        <span className="font-medium text-[#e9dfd4] truncate">
                          {c.author === 'studio' ? 'Jakub Cieślik' : c.authorName || 'Klient'}
                        </span>
                        {typeof c.pinX === 'number' && (
                          <span className="text-[10px] font-mono text-[#8a7c70]">• pinezka</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {c.resolved && (
                          <span className="text-[10px] font-mono text-[#7ec29a]">Poprawione</span>
                        )}
                        {c.author === 'client' && !c.resolved && (
                          <button
                            onClick={() => handleDeleteOwnComment(activeShot.id, c.id)}
                            className="p-1 rounded text-[#6e6055] hover:text-[#e07a68] transition-colors"
                            title="Usuń uwagę"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className={`leading-relaxed whitespace-pre-wrap ${c.resolved ? 'line-through text-[#786b60]' : 'text-[#ddd1c5]'}`}>
                      {c.text}
                    </p>
                  </div>
                ))
              )}
            </div>

            {/* New Comment Form */}
            <form onSubmit={handleAddComment} className="p-4 border-t border-[#221a15] bg-[#120d0a] space-y-2.5">
              {draftPin && (
                <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#e07a68]/15 border border-[#e07a68]/35 text-[11px] text-[#f5b4a8]">
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    Przypięto punkt na wizualizacji
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraftPin(null)}
                    className="text-[#f5b4a8] hover:text-white"
                  >
                    Usuń
                  </button>
                </div>
              )}

              <textarea
                ref={commentInputRef}
                rows={2}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAddComment();
                  }
                }}
                placeholder={
                  draftPin
                    ? 'Opisz poprawkę dla zaznaczonego punktu...'
                    : 'Wpisz uwagę do tego ujęcia (lub kliknij punkt na obrazku)...'
                }
                className="w-full rounded-2xl bg-[#1a1410] border border-[#322720] px-3.5 py-2.5 text-xs text-[#f5ede4] placeholder-[#6e6055] focus:outline-none focus:border-[#d99b5a]/60 resize-none"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono text-[#6e6055]">Enter = dodaj uwagę</span>
                <button
                  type="submit"
                  disabled={!commentText.trim() || isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#d99b5a] hover:bg-[#e5ab6d] text-[#120d0a] text-xs font-bold transition-all active:scale-95 disabled:opacity-40"
                >
                  <Send className="w-3 h-3" />
                  <span>Dodaj uwagę</span>
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </div>
  );
};
