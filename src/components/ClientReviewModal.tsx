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
  REVIEW_LINK_PLACEHOLDER,
  buildClientEmailTemplates,
  compressRenderForReview,
  copyRichEmailToClipboard,
  createClientReviewForTask,
  deleteClientReview,
  deleteShotImage,
  getClientReviewLocalUrl,
  getClientReviewPublicUrl,
  loadClientReview,
  loadShotImage,
  mutateClientReviewInCloud,
  renderClientEmailFormats,
  saveShotImage,
  type ClientEmailTemplate,
} from '../lib/clientReview';
import { supabase } from '../lib/supabase';
import { getAuthHeaders } from '../lib/cloudState';
import {
  DEFAULT_TEST_RECIPIENT_EMAIL,
  sendDirectClientEmail,
  STUDIO_SENDER_EMAIL,
} from '../lib/clientGmail';
import { RenderAnnotationOverlay } from './RenderAnnotationStage';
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
  RefreshCw,
  Mail,
  Globe,
  FolderOpen,
  DownloadCloud,
} from 'lucide-react';

interface ClientReviewModalProps {
  isOpen: boolean;
  task: Task | null;
  existingToken?: string | null;
  onClose: () => void;
  onIndexUpdated: (index: ClientReviewIndexItem[]) => void;
  onImportCommentsToSubtasks?: (taskId: string, comments: string[]) => void;
  onToggleWaitingForFeedback?: (taskId: string) => void;
  onAutoSetWaitingForFeedback?: (taskId: string) => void;
  onAddShotToPortfolio?: (params: {
    title: string;
    imageUrl: string;
    projectTitle: string;
  }) => Promise<void> | void;
}

export const ClientReviewModal: React.FC<ClientReviewModalProps> = ({
  isOpen,
  task,
  existingToken,
  onClose,
  onIndexUpdated,
  onImportCommentsToSubtasks,
  onToggleWaitingForFeedback,
  onAutoSetWaitingForFeedback,
  onAddShotToPortfolio,
}) => {
  const [review, setReview] = useState<ClientReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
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
  const [copiedSubject, setCopiedSubject] = useState(false);
  const [showEmailGenerator, setShowEmailGenerator] = useState(false);
  const [emailTemplateId, setEmailTemplateId] = useState<ClientEmailTemplate['id']>('standard');
  const [emailSubjectDraft, setEmailSubjectDraft] = useState('');
  const [emailBodyDraft, setEmailBodyDraft] = useState('');
  const [emailLinkLabel, setEmailLinkLabel] = useState('Panel korekt wizualizacji');
  const [emailEditMode, setEmailEditMode] = useState(false);
  const [importedNotice, setImportedNotice] = useState(false);
  const [autoWaitingNotice, setAutoWaitingNotice] = useState(false);
  const [addingToPortfolioShotId, setAddingToPortfolioShotId] = useState<string | null>(null);
  const [addedToPortfolioShotIds, setAddedToPortfolioShotIds] = useState<Record<string, boolean>>({});
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveSyncMessage, setDriveSyncMessage] = useState<{ text: string; isError?: boolean } | null>(null);
  const [copiedFinalMail, setCopiedFinalMail] = useState(false);
  const [recipientEmailDraft, setRecipientEmailDraft] = useState('');
  const [isSendingDirectMail, setIsSendingDirectMail] = useState(false);
  const [directMailFeedback, setDirectMailFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);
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
    setShowEmailGenerator(false);
    setShowUrlInput(false);
    setCopiedLink(false);
    setCopiedMessage(false);
    setCopiedSubject(false);
    setImportedNotice(false);
    setRecipientEmailDraft(task.clientEmail || '');
    setDirectMailFeedback(null);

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

  // Auto-sync new renders from Google Drive whenever opening the review modal for a Drive-linked task
  useEffect(() => {
    if (!isOpen || !task?.driveFolderUrl) return;
    let active = true;
    fetch('/api/drive-bridge', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'sync_task_review_from_drive',
        taskId: task.id,
        projectTitle: task.title,
        driveFolderUrl: task.driveFolderUrl,
        reviewToken: existingToken || '',
      }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        if (data.addedCount > 0 && data.review) {
          setReview(data.review);
          setSelectedRound(data.review.currentRound || 1);
          setEditProjectTitle(data.review.projectTitle || task.title);
          setEditClientName(data.review.clientName || '');
          setEditStudioIntro(data.review.studioIntro || '');
          if (Array.isArray(data.index)) {
            onIndexUpdated(data.index);
          }
          setDriveSyncMessage({
            text: `Automatycznie wczytano ${data.addedCount} ${data.addedCount === 1 ? 'nowe ujęcie' : 'nowe ujęcia'} z Dysku Google!`,
          });
          setTimeout(() => setDriveSyncMessage(null), 4000);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, task?.id, task?.driveFolderUrl]);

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

  const emailTemplates = useMemo(() => {
    if (!review) return [];
    return buildClientEmailTemplates(review);
  }, [review]);

  if (!isOpen || !task) return null;

  const mutateStudioReview = async (updater: (latest: ClientReview) => ClientReview) => {
    if (!review) return;
    setReview(updater(review));
    setIsSaving(true);
    try {
      const { review: saved, index } = await mutateClientReviewInCloud(review.token, review, updater);
      setReview(saved);
      onIndexUpdated(index);
    } finally {
      setIsSaving(false);
    }
  };

  const handleManualRefresh = async () => {
    if (!review) return;
    setIsRefreshing(true);
    try {
      const fresh = await loadClientReview(review.token);
      if (fresh) {
        setReview(fresh);
        setEditProjectTitle(fresh.projectTitle);
        setEditClientName(fresh.clientName || '');
        setEditStudioIntro(fresh.studioIntro || '');
      }
    } finally {
      setIsRefreshing(false);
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
      await mutateStudioReview((latest) => ({
        ...latest,
        shots: [...latest.shots, ...newShots],
      }));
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
    await mutateStudioReview((latest) => ({
      ...latest,
      shots: [...latest.shots, shot],
    }));
  };

  const handleRenameShot = async (shotId: string, newTitle: string) => {
    if (!review) return;
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    await mutateStudioReview((latest) => ({
      ...latest,
      shots: latest.shots.map((s) => (s.id === shotId ? { ...s, title: trimmed } : s)),
    }));
  };

  const handleDeleteShot = async (shot: ClientReviewShot) => {
    if (!review) return;
    if (!confirm(`Usunąć ujęcie „${shot.title}” z podglądu klienta?`)) return;
    await deleteShotImage(shot.imageKey);
    await mutateStudioReview((latest) => ({
      ...latest,
      shots: latest.shots.filter((s) => s.id !== shot.id),
    }));
  };

  const handleToggleCommentResolved = async (shotId: string, commentId: string) => {
    if (!review) return;
    await mutateStudioReview((latest) => ({
      ...latest,
      shots: latest.shots.map((s) => {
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
      }),
    }));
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

    setReplyDrafts((prev) => ({ ...prev, [shotId]: '' }));
    await mutateStudioReview((latest) => ({
      ...latest,
      shots: latest.shots.map((s) =>
        s.id === shotId ? { ...s, comments: [...s.comments, reply] } : s
      ),
    }));
  };

  const handleStartNewRound = async () => {
    if (!review) return;
    const nextRound = (review.currentRound || 1) + 1;
    setSelectedRound(nextRound);
    await mutateStudioReview((latest) => ({
      ...latest,
      currentRound: Math.max(nextRound, (latest.currentRound || 1) + 1),
      status: 'waiting_client',
      approvedAt: undefined,
      approvedBy: undefined,
    }));
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review) return;
    await mutateStudioReview((latest) => ({
      ...latest,
      projectTitle: editProjectTitle.trim() || task.title,
      clientName: editClientName.trim() || undefined,
      studioIntro: editStudioIntro.trim() || undefined,
    }));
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

  const triggerAutoWaitingForFeedback = () => {
    if (onAutoSetWaitingForFeedback && task && !task.isWaitingForFeedback && task.status !== 'done') {
      onAutoSetWaitingForFeedback(task.id);
      setAutoWaitingNotice(true);
      setTimeout(() => setAutoWaitingNotice(false), 3500);
    }
  };

  const handleCopyPublicLink = () => {
    if (!review) return;
    navigator.clipboard.writeText(getClientReviewPublicUrl(review.token));
    setCopiedLink(true);
    triggerAutoWaitingForFeedback();
    confetti({
      particleCount: 40,
      spread: 55,
      origin: { y: 0.75 },
      colors: ['#d99b5a', '#7ec29a', '#f5ede4'],
    });
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const applyEmailTemplate = (templateId: ClientEmailTemplate['id']) => {
    setEmailTemplateId(templateId);
    const tpl = emailTemplates.find((t) => t.id === templateId) || emailTemplates[0];
    if (tpl) {
      setEmailSubjectDraft(tpl.subject);
      setEmailBodyDraft(tpl.body);
    }
  };

  const handleToggleEmailGenerator = () => {
    if (!showEmailGenerator && review) {
      const preferredId: ClientEmailTemplate['id'] =
        (review.currentRound || 1) > 1 ? 'next_round' : 'standard';
      const templates = buildClientEmailTemplates(review);
      const tpl = templates.find((t) => t.id === preferredId) || templates[0];
      setEmailTemplateId(tpl.id);
      setEmailSubjectDraft(tpl.subject);
      setEmailBodyDraft(tpl.body);
    }
    setShowEmailGenerator((prev) => !prev);
  };

  const handleCopyEmailBody = async () => {
    if (!emailBodyDraft.trim() || !review) return;
    const { html, plain } = renderClientEmailFormats(
      emailBodyDraft,
      getClientReviewPublicUrl(review.token),
      emailLinkLabel.trim() || 'Panel korekt wizualizacji'
    );
    await copyRichEmailToClipboard(html, plain);
    setCopiedMessage(true);
    triggerAutoWaitingForFeedback();
    setTimeout(() => setCopiedMessage(false), 3000);
  };

  const handleCopyEmailSubject = () => {
    if (!emailSubjectDraft.trim()) return;
    navigator.clipboard.writeText(emailSubjectDraft);
    setCopiedSubject(true);
    setTimeout(() => setCopiedSubject(false), 2000);
  };

  const handleOpenInGmail = async () => {
    if (!review) return;
    // Copy rich HTML version with hidden clickable hyperlink to clipboard so user can immediately press Ctrl+V in Gmail!
    const { html, plain } = renderClientEmailFormats(
      emailBodyDraft,
      getClientReviewPublicUrl(review.token),
      emailLinkLabel.trim() || 'Panel korekt wizualizacji'
    );
    await copyRichEmailToClipboard(html, plain);
    setCopiedMessage(true);
    triggerAutoWaitingForFeedback();
    setTimeout(() => setCopiedMessage(false), 4000);

    const toParam = task?.clientEmail ? `&to=${encodeURIComponent(task.clientEmail)}` : '';
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1${toParam}&su=${encodeURIComponent(
      emailSubjectDraft
    )}`;
    window.open(gmailUrl, '_blank', 'noopener,noreferrer');
  };

  const handleSyncShotsFromDrive = async () => {
    if (!task || isSyncingDrive) return;
    setIsSyncingDrive(true);
    setDriveSyncMessage(null);
    try {
      const res = await fetch('/api/drive-bridge', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'sync_task_review_from_drive',
          taskId: task.id,
          projectTitle: review?.projectTitle || task.title,
          driveFolderUrl: task.driveFolderUrl || '',
          reviewToken: review?.token || '',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setDriveSyncMessage({
          text: data?.error || 'Nie udało się wczytać ujęć z Dysku Google.',
          isError: true,
        });
        return;
      }

      if (data.review) {
        setReview(data.review);
        setSelectedRound(data.review.currentRound || 1);
        setEditProjectTitle(data.review.projectTitle || task.title);
        setEditClientName(data.review.clientName || '');
        setEditStudioIntro(data.review.studioIntro || '');
      }
      if (Array.isArray(data.index)) {
        onIndexUpdated(data.index);
      }

      if (data.addedCount > 0) {
        setDriveSyncMessage({
          text: `Wczytano ${data.addedCount} ${data.addedCount === 1 ? 'nowe ujęcie' : 'nowe ujęcia'} z Dysku Google!`,
        });
        confetti({
          particleCount: 50,
          spread: 60,
          origin: { y: 0.65 },
          colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
        });
      } else {
        setDriveSyncMessage({
          text: 'Wszystkie ujęcia z folderów „Ujęcia wstępne” i „Korekty” są już wczytane.',
        });
      }
      setTimeout(() => setDriveSyncMessage(null), 4500);
    } catch (err: any) {
      setDriveSyncMessage({
        text: err?.message || 'Błąd połączenia z Dyskiem Google.',
        isError: true,
      });
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleSendFinalRendersGmail = async () => {
    const finalUrl = task?.driveSubfolders?.ujeciaFinalne;
    if (!finalUrl || !review) return;
    const projectLabel = review.projectTitle || task.title;
    const subject = `Finalne wizualizacje 4K – ${projectLabel}`;
    const bodyText = `Dzień dobry,\n\ndziękuję za akceptację projektu „${projectLabel}”! Poniżej przesyłam link do folderu z gotowymi wizualizacjami w pełnej rozdzielczości:\n👉 ${REVIEW_LINK_PLACEHOLDER}\n\nW razie potrzeby dodatkowych kadrów lub kolejnych inwestycji jestem do dyspozycji.\n\nPozdrawiam,\nJakub Cieślik`;

    const { html, plain } = renderClientEmailFormats(
      bodyText,
      finalUrl,
      'Pobierz finalne wizualizacje 4K (Dysk Google)'
    );
    await copyRichEmailToClipboard(html, plain);
    setCopiedFinalMail(true);
    setTimeout(() => setCopiedFinalMail(false), 3500);

    const toParam = task.clientEmail ? `&to=${encodeURIComponent(task.clientEmail)}` : '';
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1${toParam}&su=${encodeURIComponent(subject)}`;
    window.open(gmailUrl, '_blank', 'noopener,noreferrer');
  };

  const handleSendDirectReviewEmail = async (overrideTo?: string, isTest = false) => {
    if (!review || isSendingDirectMail) return;
    const toAddr = (overrideTo ?? recipientEmailDraft).trim();
    if (!toAddr || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toAddr)) {
      setDirectMailFeedback({
        text: 'Wpisz najpierw poprawny adres e-mail odbiorcy powyżej (albo kliknij „Wyślij test”).',
        isError: true,
      });
      return;
    }

    setIsSendingDirectMail(true);
    setDirectMailFeedback(null);
    try {
      const { html, plain } = renderClientEmailFormats(
        emailBodyDraft,
        getClientReviewPublicUrl(review.token),
        emailLinkLabel.trim() || 'Panel korekt wizualizacji'
      );
      const res = await sendDirectClientEmail({
        to: toAddr,
        subject: emailSubjectDraft.trim() || `Panel korekt – ${review.projectTitle}`,
        htmlBody: html,
        plainBody: plain,
        includeSignature: true,
      });

      if (res.ok) {
        if (!isTest) {
          triggerAutoWaitingForFeedback();
          confetti({
            particleCount: 45,
            spread: 60,
            origin: { y: 0.7 },
            colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
          });
        }
        setDirectMailFeedback({
          text: isTest
            ? `Wysłano TEST ze stopką na ${res.sentTo} (z ${res.senderEmail || STUDIO_SENDER_EMAIL})!`
            : `Wysłano maila do ${res.sentTo} (z ${res.senderEmail || STUDIO_SENDER_EMAIL})!`,
        });
      } else {
        setDirectMailFeedback({
          text: res.error || 'Nie udało się wysłać maila.',
          isError: true,
        });
      }
    } finally {
      setIsSendingDirectMail(false);
    }
  };

  const handleSendDirectFinalEmail = async (overrideTo?: string, isTest = false) => {
    const finalUrl = task?.driveSubfolders?.ujeciaFinalne;
    if (!finalUrl || !review || isSendingDirectMail) return;
    const toAddr = (overrideTo ?? recipientEmailDraft ?? task.clientEmail ?? '').trim();
    if (!toAddr || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toAddr)) {
      setDirectMailFeedback({
        text: 'Brak adresu e-mail klienta — otwórz generator maila powyżej i wpisz adres, lub użyj przycisku Test.',
        isError: true,
      });
      setShowEmailGenerator(true);
      return;
    }

    setIsSendingDirectMail(true);
    setDirectMailFeedback(null);
    try {
      const projectLabel = review.projectTitle || task.title;
      const subject = `Finalne wizualizacje 4K – ${projectLabel}`;
      const bodyText = `Dzień dobry,\n\ndziękuję za akceptację projektu „${projectLabel}”! Poniżej przesyłam link do folderu z gotowymi wizualizacjami w pełnej rozdzielczości:\n👉 ${REVIEW_LINK_PLACEHOLDER}\n\nW razie potrzeby dodatkowych kadrów lub kolejnych inwestycji jestem do dyspozycji.\n\nPozdrawiam,\nJakub Cieślik`;

      const { html, plain } = renderClientEmailFormats(
        bodyText,
        finalUrl,
        'Pobierz finalne wizualizacje 4K (Dysk Google)'
      );
      const res = await sendDirectClientEmail({
        to: toAddr,
        subject,
        htmlBody: html,
        plainBody: plain,
        includeSignature: true,
      });
      if (res.ok) {
        setDirectMailFeedback({
          text: isTest
            ? `Wysłano TEST finałów ze stopką na ${res.sentTo}!`
            : `Wysłano link do Ujęć finalnych na ${res.sentTo} (z ${res.senderEmail || STUDIO_SENDER_EMAIL})!`,
        });
      } else {
        setDirectMailFeedback({ text: res.error || 'Błąd wysyłki maila.', isError: true });
      }
    } finally {
      setIsSendingDirectMail(false);
    }
  };

  const handlePushShotToPortfolio = async (shot: ClientReviewShot) => {
    if (!onAddShotToPortfolio || !review) return;
    setAddingToPortfolioShotId(shot.id);
    try {
      const fullUrl = (await loadShotImage(shot)) || shot.thumbDataUrl || shot.imageUrl;
      if (!fullUrl) {
        alert('Nie udało się wczytać obrazu ujęcia.');
        return;
      }
      await onAddShotToPortfolio({
        title: shot.title || review.projectTitle,
        imageUrl: fullUrl,
        projectTitle: review.projectTitle,
      });
      setAddedToPortfolioShotIds((prev) => ({ ...prev, [shot.id]: true }));
    } finally {
      setAddingToPortfolioShotId((curr) => (curr === shot.id ? null : curr));
    }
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

          <div className="flex items-center gap-1.5 shrink-0">
            {review && (
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={isRefreshing}
                title="Odśwież uwagi klienta z chmury"
                className="p-2 rounded-full text-[#9e8f82] hover:text-[#7ec29a] hover:bg-[#251b14] transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-[#7ec29a]' : ''}`} />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-full text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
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

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  onClick={handleCreateReview}
                  disabled={isCreating || isSyncingDrive}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-bold shadow-lg transition-all active:scale-95 disabled:opacity-60"
                >
                  {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>Utwórz podgląd dla tego zlecenia</span>
                </button>
                {(task.driveFolderUrl || task.clientEmail) && (
                  <button
                    type="button"
                    onClick={handleSyncShotsFromDrive}
                    disabled={isSyncingDrive || isCreating}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#7ec29a] hover:bg-[#93d4ae] text-[#100c09] text-xs font-bold shadow-lg transition-all active:scale-95 disabled:opacity-60"
                  >
                    {isSyncingDrive ? <Loader2 className="w-4 h-4 animate-spin" /> : <DownloadCloud className="w-4 h-4" />}
                    <span>Wczytaj ujęcia z Dysku Google</span>
                  </button>
                )}
              </div>
              {driveSyncMessage && (
                <p className={`text-xs ${driveSyncMessage.isError ? 'text-[#f19b8c]' : 'text-[#7ec29a]'}`}>
                  {driveSyncMessage.text}
                </p>
              )}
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
                      type="button"
                      onClick={handleToggleEmailGenerator}
                      className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-all active:scale-95 ${
                        showEmailGenerator
                          ? 'bg-[#d99b5a] border-[#d99b5a] text-[#120d0a] font-semibold'
                          : 'bg-[#221a14] hover:bg-[#2c221a] border-[#3d2f24] text-[#f1c38e]'
                      }`}
                      title="Otwórz generator gotowego maila z linkiem dla klienta"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Generator maila</span>
                    </button>
                  </div>
                </div>

                {/* Collapsible Universal Client Email Generator */}
                {showEmailGenerator && (
                  <div className="pt-3 mt-1 border-t border-[#2a211b] space-y-3 animate-in fade-in duration-150">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">
                        Gotowy mail dla klienta (link podstawiony automatycznie)
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {emailTemplates.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => applyEmailTemplate(tpl.id)}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-mono transition-all ${
                              emailTemplateId === tpl.id
                                ? 'bg-[#f5ede4] text-[#120e0a] font-semibold'
                                : 'bg-[#1a1410] border border-[#2e231c] text-[#9e8f82] hover:text-[#f5ede4]'
                            }`}
                          >
                            {tpl.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Recipient Email (Direct Send via jc.visualization.studio@gmail.com) */}
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                        Do (e-mail odbiorcy — wysyłka bezpośrednio z {STUDIO_SENDER_EMAIL})
                      </label>
                      <input
                        type="email"
                        value={recipientEmailDraft}
                        onChange={(e) => setRecipientEmailDraft(e.target.value)}
                        placeholder="np. klient@firma.pl"
                        className="w-full rounded-xl bg-[#0c0907] border border-[#2f251e] px-3 py-1.5 text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]/60"
                      />
                    </div>

                    {/* Subject line + Link Text label */}
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_210px] gap-2">
                      <div className="flex items-end gap-1.5">
                        <div className="flex-1">
                          <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                            Temat maila
                          </label>
                          <input
                            type="text"
                            value={emailSubjectDraft}
                            onChange={(e) => setEmailSubjectDraft(e.target.value)}
                            className="w-full rounded-xl bg-[#0c0907] border border-[#2f251e] px-3 py-1.5 text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]/60"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyEmailSubject}
                          className="px-2.5 py-1.5 rounded-xl bg-[#1a1410] hover:bg-[#251d17] border border-[#2f251e] text-[11px] text-[#c4b5a5] hover:text-[#f5ede4] flex items-center gap-1 shrink-0"
                          title="Kopiuj temat"
                        >
                          {copiedSubject ? <Check className="w-3 h-3 text-[#7ec29a]" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedSubject ? 'OK' : 'Temat'}</span>
                        </button>
                      </div>

                      <div>
                        <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                          Napis ukrytego linku
                        </label>
                        <input
                          type="text"
                          value={emailLinkLabel}
                          onChange={(e) => setEmailLinkLabel(e.target.value)}
                          placeholder="Panel korekt wizualizacji"
                          className="w-full rounded-xl bg-[#0c0907] border border-[#2f251e] px-3 py-1.5 text-xs text-[#9ee2b9] focus:outline-none focus:border-[#7ec29a]/60"
                        />
                      </div>
                    </div>

                    {/* Preview with real clickable hidden link OR editable textarea */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-mono uppercase text-[#8a7c70]">
                          {emailEditMode
                            ? `Edycja treści (znacznik ${REVIEW_LINK_PLACEHOLDER} zamieni się w ukryty link)`
                            : 'Podgląd wiadomości (z klikalnym ukrytym linkiem)'}
                        </label>
                        <button
                          type="button"
                          onClick={() => setEmailEditMode((prev) => !prev)}
                          className="text-[10px] font-mono text-[#d99b5a] hover:underline"
                        >
                          {emailEditMode ? 'Pokaż podgląd z linkiem' : 'Edytuj tekst'}
                        </button>
                      </div>

                      {emailEditMode ? (
                        <textarea
                          rows={7}
                          value={emailBodyDraft}
                          onChange={(e) => setEmailBodyDraft(e.target.value)}
                          className="w-full rounded-xl bg-[#0c0907] border border-[#2f251e] px-3.5 py-2.5 text-xs text-[#f5ede4] leading-relaxed focus:outline-none focus:border-[#d99b5a]/60 resize-y"
                        />
                      ) : (
                        <div className="rounded-xl bg-[#0c0907] border border-[#2f251e] px-4 py-3 text-xs text-[#e8ddd2] leading-relaxed whitespace-pre-wrap">
                          {emailBodyDraft.split(REVIEW_LINK_PLACEHOLDER).map((part, idx, arr) => (
                            <React.Fragment key={idx}>
                              {part}
                              {idx < arr.length - 1 && (
                                <a
                                  href={publicUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#7ec29a] font-semibold underline decoration-[#7ec29a]/70 underline-offset-2 hover:text-[#a8e8c1]"
                                  title={publicUrl}
                                >
                                  {emailLinkLabel.trim() || 'Panel korekt wizualizacji'}
                                </a>
                              )}
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </div>

                    {directMailFeedback && (
                      <div
                        className={`rounded-xl px-3.5 py-2 text-xs font-medium border ${
                          directMailFeedback.isError
                            ? 'bg-[#2a1613] border-[#e07a68]/40 text-[#f4b0a4]'
                            : 'bg-[#122018] border-[#7ec29a]/40 text-[#7ec29a]'
                        }`}
                      >
                        {directMailFeedback.text}
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex flex-col gap-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] text-[#8a7c70]">
                          Wysyłka bezpośrednia dołącza automatycznie Twoją firmową stopkę <strong className="text-[#d9c8b8]">JC Studio</strong>.
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isSendingDirectMail}
                            onClick={() => handleSendDirectReviewEmail(DEFAULT_TEST_RECIPIENT_EMAIL, true)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#251b14] hover:bg-[#33241b] border border-[#d99b5a]/45 text-[#f1c38e] text-xs font-semibold transition-all active:scale-95 disabled:opacity-50"
                            title={`Wyślij podgląd tego maila ze stopką na ${DEFAULT_TEST_RECIPIENT_EMAIL}`}
                          >
                            {isSendingDirectMail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                            <span>Test → jakub.cieslik.biz</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSendingDirectMail}
                            onClick={() => handleSendDirectReviewEmail(undefined, false)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#7ec29a] hover:bg-[#8fd1aa] text-[#09120c] text-xs font-bold shadow-md transition-all active:scale-95 disabled:opacity-50"
                            title={`Wyślij bezpośrednio z ${STUDIO_SENDER_EMAIL} bez otwierania Gmaila`}
                          >
                            {isSendingDirectMail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                            <span>Wyślij teraz (jc.vis)</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-[#221a14]">
                        <button
                          type="button"
                          onClick={handleCopyEmailBody}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1a1410] hover:bg-[#251d17] border border-[#2f251e] text-[#c4b5a5] hover:text-[#f5ede4] text-[11px] font-medium transition-all"
                        >
                          {copiedMessage ? <Check className="w-3 h-3 text-[#7ec29a]" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedMessage ? 'Skopiowano (Ctrl+V)!' : 'Kopiuj treść'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleOpenInGmail}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1a1410] hover:bg-[#251d17] border border-[#2f251e] text-[#9ee2b9] text-[11px] font-medium transition-all"
                          title="Kopiuje maila z ukrytym linkiem do schowka i otwiera nowy szkic w Gmailu"
                        >
                          <Mail className="w-3 h-3" />
                          <span>Otwórz szkic w Gmailu →</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Quick Final Renders Delivery Bar when project has Google Drive "Ujęcia finalne" */}
                {task.driveSubfolders?.ujeciaFinalne && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#251d17] text-[11px]">
                    <span className="text-[#9ee2b9] flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5 text-[#7ec29a]" />
                      <span>Gotowe ujęcia 4K na Dysku Google (folder „Ujęcia finalne”):</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={task.driveSubfolders.ujeciaFinalne}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1 rounded-full bg-[#1a1410] hover:bg-[#251d17] border border-[#2f251e] text-[#c4b5a5] hover:text-[#f5ede4] transition-colors"
                      >
                        Otwórz folder
                      </a>
                      <button
                        type="button"
                        disabled={isSendingDirectMail}
                        onClick={() => handleSendDirectFinalEmail(DEFAULT_TEST_RECIPIENT_EMAIL, true)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#251b14] hover:bg-[#33241b] border border-[#d99b5a]/40 text-[#f1c38e] font-medium transition-all disabled:opacity-50"
                        title={`Wyślij testowego maila z linkiem do finałów na ${DEFAULT_TEST_RECIPIENT_EMAIL}`}
                      >
                        <span>Test finałów</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSendingDirectMail}
                        onClick={() => handleSendDirectFinalEmail(undefined, false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#7ec29a] hover:bg-[#93d4ae] text-[#09120c] font-bold transition-all active:scale-95 disabled:opacity-50"
                        title={`Wyślij link do Ujęć finalnych bezpośrednio z ${STUDIO_SENDER_EMAIL}`}
                      >
                        <Send className="w-3 h-3" />
                        <span>Wyślij finały (jc.vis)</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleSendFinalRendersGmail}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1a1410] hover:bg-[#251d17] border border-[#2f251e] text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
                        title="Otwórz szkic w Gmailu (Ctrl+V)"
                      >
                        <Mail className="w-3 h-3" />
                        <span>{copiedFinalMail ? 'Ctrl+V' : 'Szkic'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick toggle Waiting For Feedback on parent Task */}
                {onToggleWaitingForFeedback && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#251d17] text-[11px]">
                    <span className="text-[#8a7c70] flex items-center gap-1.5">
                      <Clock className="w-3 h-3 text-[#d99b5a]" />
                      {autoWaitingNotice ? (
                        <span className="text-[#9ee2b9] font-medium">
                          Autopilot: przełączono zlecenie na „Czekam na uwagi klienta” ✓
                        </span>
                      ) : (
                        <span>Status zlecenia w TaskHub (auto przy wysłaniu / akceptacji):</span>
                      )}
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

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      {(task.driveFolderUrl || task.clientEmail) && (
                        <button
                          type="button"
                          onClick={handleSyncShotsFromDrive}
                          disabled={isSyncingDrive}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/40 text-[#9ee2b9] text-xs font-semibold transition-all active:scale-95 disabled:opacity-50"
                          title="Zaciągnij nowe zdjęcia z podfolderów Ujęcia wstępne (R1) i Korekty (R2+) na Twoim Dysku Google"
                        >
                          {isSyncingDrive ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <DownloadCloud className="w-3.5 h-3.5" />
                          )}
                          <span>{isSyncingDrive ? 'Pobieranie...' : 'Wczytaj z Dysku Google'}</span>
                        </button>
                      )}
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

                {driveSyncMessage && (
                  <div
                    className={`mt-3 pt-2.5 border-t border-[#251d17] text-xs font-medium ${
                      driveSyncMessage.isError ? 'text-[#f19b8c]' : 'text-[#7ec29a]'
                    }`}
                  >
                    {driveSyncMessage.text}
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
                    const openCount = shot.comments.filter((c) => c.author === 'client' && !c.resolved).length;
                    const clientComments = shot.comments.filter((c) => c.author === 'client');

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
                        <div className="grid grid-cols-1 md:grid-cols-[270px_1fr]">
                          {/* Thumbnail with exact-aligned client boxes, drawings & pins */}
                          <div
                            onClick={() => setPreviewShot(shot)}
                            className="relative bg-[#0a0706] cursor-pointer group flex items-center justify-center p-2"
                          >
                            <div className="relative inline-block w-full overflow-hidden rounded-xl">
                              {thumbSrc && (
                                <img
                                  src={thumbSrc}
                                  alt={shot.title}
                                  className="w-full h-auto block"
                                />
                              )}
                              <RenderAnnotationOverlay
                                comments={shot.comments}
                                hoveredCommentId={hoveredCommentId}
                                compact
                              />
                            </div>
                            <div className="absolute bottom-3.5 right-3.5 p-1.5 rounded-full bg-black/75 text-[#f5ede4] opacity-80 group-hover:opacity-100">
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

                                  {onAddShotToPortfolio && (
                                    <button
                                      type="button"
                                      onClick={() => handlePushShotToPortfolio(shot)}
                                      disabled={addingToPortfolioShotId === shot.id || Boolean(addedToPortfolioShotIds[shot.id])}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border transition-colors ${
                                        addedToPortfolioShotIds[shot.id]
                                          ? 'bg-[#7ec29a]/20 border-[#7ec29a]/40 text-[#9ee2b9]'
                                          : shot.status === 'approved'
                                          ? 'bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border-[#7ec29a]/40 text-[#9ee2b9]'
                                          : 'bg-[#1c1510] hover:bg-[#271e17] border-[#332720] text-[#b5a79a] hover:text-[#f5ede4]'
                                      }`}
                                      title="Dodaj to ujęcie 1 kliknięciem do publicznego Portfolio JC Studio"
                                    >
                                      {addingToPortfolioShotId === shot.id ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : addedToPortfolioShotIds[shot.id] ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <Globe className="w-3 h-3" />
                                      )}
                                      <span>{addedToPortfolioShotIds[shot.id] ? 'W Portfolio' : 'Do Portfolio'}</span>
                                    </button>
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
                                  {shot.comments.map((c) => {
                                    const cIdx = clientComments.findIndex((item) => item.id === c.id);
                                    const kindTag = c.box
                                      ? `Obszar #${cIdx + 1}`
                                      : c.strokes?.length
                                      ? `Rysunek #${cIdx + 1}`
                                      : typeof c.pinX === 'number'
                                      ? `Punkt #${cIdx + 1}`
                                      : null;
                                    return (
                                      <div
                                        key={c.id}
                                        onMouseEnter={() => setHoveredCommentId(c.id)}
                                        onMouseLeave={() => setHoveredCommentId(null)}
                                        className={`flex items-start gap-2.5 px-3 py-2 rounded-xl border text-xs transition-colors ${
                                          hoveredCommentId === c.id
                                            ? 'bg-[#211812] border-[#d99b5a]/55'
                                            : c.author === 'studio'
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
                                            {c.author === 'client' && kindTag && (
                                              <span className="text-[#d99b5a] font-semibold">{kindTag}</span>
                                            )}
                                            <span>{c.author === 'studio' ? 'Twoja odpowiedź' : c.authorName || 'Klient'}</span>
                                          </div>
                                          <p className={`mt-0.5 leading-relaxed ${c.resolved ? 'line-through text-[#6e6156]' : 'text-[#e8ddd2]'}`}>
                                            {c.text}
                                          </p>
                                        </div>
                                      </div>
                                    );
                                  })}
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

      {/* Quick Studio Fullscreen Preview with Boxes, Drawings & Revision Checklist */}
      {previewShot && (() => {
        const livePreviewShot = review?.shots.find((s) => s.id === previewShot.id) || previewShot;
        return (
          <div
            onClick={() => setPreviewShot(null)}
            className="fixed inset-0 z-[80] bg-black/94 backdrop-blur-lg flex flex-col lg:flex-row"
          >
            <div className="flex-1 relative flex items-center justify-center p-4 sm:p-8 overflow-auto">
              <button
                onClick={() => setPreviewShot(null)}
                className="absolute top-4 left-4 p-2.5 rounded-full bg-[#1a1410] border border-[#342820] text-[#f5ede4] hover:bg-[#261d17] z-30"
              >
                <X className="w-5 h-5" />
              </button>
              <div
                onClick={(e) => e.stopPropagation()}
                className="relative inline-block max-w-full"
              >
                {previewFullUrl && (
                  <img
                    src={previewFullUrl}
                    alt={livePreviewShot.title}
                    className="max-h-[85vh] max-w-full rounded-2xl border border-[#2e231c] shadow-2xl block"
                  />
                )}
                <RenderAnnotationOverlay
                  comments={livePreviewShot.comments}
                  hoveredCommentId={hoveredCommentId}
                  onSelectComment={(cid) => setHoveredCommentId(cid)}
                />
              </div>
            </div>

            <aside
              onClick={(e) => e.stopPropagation()}
              className="w-full lg:w-[360px] bg-[#100c09] border-t lg:border-t-0 lg:border-l border-[#2a211b] flex flex-col max-h-[40vh] lg:max-h-none"
            >
              <div className="p-4 border-b border-[#241c17] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase text-[#d99b5a]">Uwagi klienta na tym ujęciu</div>
                  <div className="text-sm font-medium text-[#f5ede4] truncate">{livePreviewShot.title}</div>
                </div>
                <button
                  onClick={() => setPreviewShot(null)}
                  className="p-1.5 rounded-full text-[#8a7c70] hover:text-[#f5ede4]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-2 sidebar-scroll">
                {livePreviewShot.comments.length === 0 ? (
                  <p className="text-xs text-[#7a6b5e] text-center py-6">Brak uwag dla tego ujęcia.</p>
                ) : (
                  livePreviewShot.comments.map((c) => {
                    const clientIdx = livePreviewShot.comments
                      .filter((item) => item.author === 'client')
                      .findIndex((item) => item.id === c.id);
                    return (
                      <div
                        key={c.id}
                        onMouseEnter={() => setHoveredCommentId(c.id)}
                        onMouseLeave={() => setHoveredCommentId(null)}
                        className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs transition-colors ${
                          hoveredCommentId === c.id
                            ? 'bg-[#221913] border-[#d99b5a]/60'
                            : 'bg-[#16110d] border-[#29201a]'
                        }`}
                      >
                        {c.author === 'client' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleCommentResolved(livePreviewShot.id, c.id)}
                            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                              c.resolved
                                ? 'bg-[#7ec29a] border-[#7ec29a] text-[#09120c]'
                                : 'border-[#5c4a3c] hover:border-[#7ec29a]'
                            }`}
                          >
                            {c.resolved && <Check className="w-3 h-3 stroke-[3]" />}
                          </button>
                        ) : (
                          <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#d99b5a]/20 text-[#f1c38e] text-[9px] font-mono font-bold">
                            JC
                          </span>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="text-[10px] font-mono text-[#9e8f82]">
                            {c.author === 'client' ? `#${clientIdx + 1} • ${c.authorName || 'Klient'}` : 'Twoja odpowiedź'}
                          </div>
                          <p className={`mt-0.5 leading-relaxed ${c.resolved ? 'line-through text-[#6e6156]' : 'text-[#efe6dc]'}`}>
                            {c.text}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          </div>
        );
      })()}
    </div>
  );
};
