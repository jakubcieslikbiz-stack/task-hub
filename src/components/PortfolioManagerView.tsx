import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { PortfolioProject, Task, ClientReviewIndexItem, ClientUploadIndexItem } from '../types';
import {
  getClientReviewLocalUrl,
  getClientReviewPublicUrl,
} from '../lib/clientReview';
import {
  buildUniversalUploadEmailTemplates,
  formatFileSize,
  getClientUploadLocalUrl,
  getClientUploadPublicUrl,
  getUniversalUploadLocalUrl,
  getUniversalUploadPublicUrl,
} from '../lib/clientUpload';
import {
  Copy,
  Check,
  Plus,
  Trash2,
  Edit2,
  Image as ImageIcon,
  Eye,
  Globe,
  X,
  Settings,
  ExternalLink,
  Sparkles,
  CheckCircle2,
  MessageSquare,
  Clock,
  Search,
  Layers,
  Loader2,
  UploadCloud,
  FolderOpen,
  Mail,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface PortfolioManagerViewProps {
  projects: PortfolioProject[];
  onSaveProjects: (projects: PortfolioProject[]) => void;
  onOpenClientPreview: () => void;
  tasks?: Task[];
  clientReviews?: ClientReviewIndexItem[];
  onOpenClientReview?: (review: ClientReviewIndexItem) => void;
  onCreateReviewForTask?: (task: Task) => Promise<void> | void;
  onCreateStandaloneReview?: (projectTitle: string, clientName?: string) => Promise<void> | void;
  onDeleteClientReview?: (review: ClientReviewIndexItem) => Promise<void> | void;
  clientUploads?: ClientUploadIndexItem[];
  onOpenClientUpload?: (upload: ClientUploadIndexItem) => void;
  onCreateClientUpload?: (params: {
    task?: Task;
    projectTitle?: string;
    clientName?: string;
    clientEmail?: string;
    studioInstructions?: string;
  }) => Promise<void> | void;
  onDeleteClientUpload?: (token: string) => Promise<void> | void;
  onOpenSettings?: () => void;
}

export const PortfolioManagerView: React.FC<PortfolioManagerViewProps> = ({
  projects,
  onSaveProjects,
  onOpenClientPreview,
  tasks = [],
  clientReviews = [],
  onOpenClientReview,
  onCreateReviewForTask,
  onCreateStandaloneReview,
  onDeleteClientReview,
  clientUploads = [],
  onOpenClientUpload,
  onCreateClientUpload,
  onDeleteClientUpload,
  onOpenSettings,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedReviewToken, setCopiedReviewToken] = useState<string | null>(null);
  const [deletingReviewToken, setDeletingReviewToken] = useState<string | null>(null);
  const [copiedUploadToken, setCopiedUploadToken] = useState<string | null>(null);
  const [copiedUniversalUpload, setCopiedUniversalUpload] = useState(false);
  const [copiedUniversalMail, setCopiedUniversalMail] = useState(false);
  const [deletingUploadToken, setDeletingUploadToken] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<PortfolioProject | null>(null);

  // New Client Upload Picker Modal
  const [isNewUploadModalOpen, setIsNewUploadModalOpen] = useState(false);
  const [newUploadMode, setNewUploadMode] = useState<'order' | 'custom'>('order');
  const [uploadOrderSearch, setUploadOrderSearch] = useState('');
  const [selectedUploadOrderId, setSelectedUploadOrderId] = useState('');
  const [customUploadTitle, setCustomUploadTitle] = useState('');
  const [customUploadClient, setCustomUploadClient] = useState('');
  const [customUploadEmail, setCustomUploadEmail] = useState('');
  const [customUploadInstructions, setCustomUploadInstructions] = useState(
    'Proszę o przesłanie rzutów (DWG / PDF), wytycznych dotyczących materiałów i kolorystyki oraz ewentualnych zdjęć działki lub inspiracji.'
  );
  const [isCreatingUpload, setIsCreatingUpload] = useState(false);

  // New Client Review Picker Modal
  const [isNewReviewModalOpen, setIsNewReviewModalOpen] = useState(false);
  const [newReviewMode, setNewReviewMode] = useState<'order' | 'custom'>('order');
  const [orderSearch, setOrderSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [customReviewTitle, setCustomReviewTitle] = useState('');
  const [customReviewClient, setCustomReviewClient] = useState('');
  const [isCreatingReview, setIsCreatingReview] = useState(false);

  const reviewByTaskId = useMemo(() => {
    const map: Record<string, ClientReviewIndexItem> = {};
    for (const r of clientReviews) map[r.taskId] = r;
    return map;
  }, [clientReviews]);

  const studioOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return tasks
      .filter((t) => t.category !== 'personal')
      .filter((t) => !q || t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const score = (s: Task['status']) => (s === 'in_progress' ? 0 : s === 'todo' ? 1 : 2);
        return score(a.status) - score(b.status);
      });
  }, [tasks, orderSearch]);

  const handleCopyReviewLink = (token: string) => {
    navigator.clipboard.writeText(getClientReviewPublicUrl(token));
    setCopiedReviewToken(token);
    confetti({
      particleCount: 40,
      spread: 55,
      origin: { y: 0.75 },
      colors: ['#d99b5a', '#7ec29a', '#f5ede4'],
    });
    setTimeout(() => setCopiedReviewToken((curr) => (curr === token ? null : curr)), 2500);
  };

  const uploadStudioOrders = useMemo(() => {
    const q = uploadOrderSearch.trim().toLowerCase();
    return tasks
      .filter((t) => t.category !== 'personal')
      .filter((t) => !q || t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const score = (s: Task['status']) => (s === 'in_progress' ? 0 : s === 'todo' ? 1 : 2);
        return score(a.status) - score(b.status);
      });
  }, [tasks, uploadOrderSearch]);

  const handleCopyUploadLink = (token: string) => {
    navigator.clipboard.writeText(getClientUploadPublicUrl(token));
    setCopiedUploadToken(token);
    confetti({
      particleCount: 40,
      spread: 55,
      origin: { y: 0.75 },
      colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
    });
    setTimeout(() => setCopiedUploadToken((curr) => (curr === token ? null : curr)), 2500);
  };

  const universalUploadUrl = getUniversalUploadPublicUrl();
  const universalUploadLocalUrl = getUniversalUploadLocalUrl();

  const handleCopyUniversalUploadLink = () => {
    navigator.clipboard.writeText(universalUploadUrl);
    setCopiedUniversalUpload(true);
    confetti({
      particleCount: 40,
      spread: 55,
      origin: { y: 0.75 },
      colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
    });
    setTimeout(() => setCopiedUniversalUpload(false), 2400);
  };

  const handleOpenUniversalUploadGmail = async () => {
    const tpl = buildUniversalUploadEmailTemplates()[0];
    const esc = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');
    const html = `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #222222;">
  <p style="margin: 0 0 12px;">${esc(tpl.bodyBefore)}</p>
  <p style="margin: 0 0 14px;">👉 <a href="${universalUploadUrl}" style="color: #1f7a4c; font-weight: 600; text-decoration: underline;">${esc(tpl.linkLabel)}</a></p>
  <p style="margin: 0;">${esc(tpl.bodyAfter)}</p>
</div>`;
    const plain = `${tpl.bodyBefore}\n\n👉 ${tpl.linkLabel}: ${universalUploadUrl}\n\n${tpl.bodyAfter}`;

    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
    } catch {
      await navigator.clipboard.writeText(plain).catch(() => {});
    }

    setCopiedUniversalMail(true);
    setTimeout(() => setCopiedUniversalMail(false), 2800);

    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(tpl.subject)}`;
    window.open(gmailUrl, '_blank', 'noopener,noreferrer');
  };

  const handleOpenNewUploadModal = () => {
    setNewUploadMode(tasks.some((t) => t.category !== 'personal') ? 'order' : 'custom');
    setUploadOrderSearch('');
    setSelectedUploadOrderId('');
    setCustomUploadTitle('');
    setCustomUploadClient('');
    setCustomUploadEmail('');
    setIsNewUploadModalOpen(true);
  };

  const handleConfirmCreateUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateClientUpload) return;
    setIsCreatingUpload(true);
    try {
      if (newUploadMode === 'order') {
        const chosen = tasks.find((t) => t.id === selectedUploadOrderId);
        if (!chosen) return;
        setIsNewUploadModalOpen(false);
        await onCreateClientUpload({
          task: chosen,
          projectTitle: chosen.title,
          clientEmail: customUploadEmail.trim() || undefined,
          studioInstructions: customUploadInstructions,
        });
      } else {
        if (!customUploadTitle.trim()) return;
        setIsNewUploadModalOpen(false);
        await onCreateClientUpload({
          projectTitle: customUploadTitle.trim(),
          clientName: customUploadClient.trim() || undefined,
          clientEmail: customUploadEmail.trim() || undefined,
          studioInstructions: customUploadInstructions,
        });
      }
    } finally {
      setIsCreatingUpload(false);
    }
  };

  const handleOpenNewReviewModal = () => {
    setNewReviewMode(studioOrders.length > 0 ? 'order' : 'custom');
    setOrderSearch('');
    setSelectedOrderId('');
    setCustomReviewTitle('');
    setCustomReviewClient('');
    setIsNewReviewModalOpen(true);
  };

  const handleConfirmCreateReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreatingReview(true);
    try {
      if (newReviewMode === 'order') {
        const chosen = tasks.find((t) => t.id === selectedOrderId);
        if (!chosen) return;
        const existing = reviewByTaskId[chosen.id];
        setIsNewReviewModalOpen(false);
        if (existing && onOpenClientReview) {
          onOpenClientReview(existing);
        } else if (onCreateReviewForTask) {
          await onCreateReviewForTask(chosen);
        }
      } else {
        if (!customReviewTitle.trim()) return;
        setIsNewReviewModalOpen(false);
        if (onCreateStandaloneReview) {
          await onCreateStandaloneReview(customReviewTitle.trim(), customReviewClient.trim() || undefined);
        }
      }
    } finally {
      setIsCreatingReview(false);
    }
  };

  // Form fields
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>('interiors');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [client, setClient] = useState('');
  const [year, setYear] = useState('2026');
  const [tagsStr, setTagsStr] = useState('');

  // Własna domena dla portfolio (domyślnie aktywny adres w Vercel: https://task-hub-pied-delta.vercel.app)
  const [customDomain, setCustomDomain] = useState<string>(() => {
    return localStorage.getItem('taskhub_custom_portfolio_domain') || '';
  });
  const [isEditingDomain, setIsEditingDomain] = useState(false);
  const [tempDomain, setTempDomain] = useState(customDomain);
  const [showDomainHelp, setShowDomainHelp] = useState(false);

  const publicUrl = customDomain
    ? `${customDomain.replace(/\/+$/, '')}/portfolio`
    : typeof window !== 'undefined' && !window.location.origin.includes('localhost')
    ? `${window.location.origin}/portfolio`
    : 'https://task-hub-pied-delta.vercel.app/portfolio';

  const handleSaveCustomDomain = () => {
    const formatted = tempDomain.trim().replace(/\/+$/, '');
    setCustomDomain(formatted);
    localStorage.setItem('taskhub_custom_portfolio_domain', formatted);
    setIsEditingDomain(false);
  };

  const handleResetToOrigin = () => {
    setCustomDomain('');
    setTempDomain('');
    localStorage.removeItem('taskhub_custom_portfolio_domain');
    setIsEditingDomain(false);
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(publicUrl);
    setCopiedLink(true);
    confetti({
      particleCount: 50,
      spread: 60,
      origin: { y: 0.8 },
      colors: ['#d99b5a', '#7ec29a', '#f5ede4'],
    });
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleOpenAdd = () => {
    setEditingProject(null);
    setTitle('');
    setCategory('interiors');
    setDescription('');
    setImageUrl('');
    setClient('');
    setYear(new Date().getFullYear().toString());
    setTagsStr('Wnętrza, 4K Render');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (project: PortfolioProject) => {
    setEditingProject(project);
    setTitle(project.title);
    setCategory(project.category);
    setDescription(project.description);
    setImageUrl(project.imageUrl);
    setClient(project.client || '');
    setYear(project.year || new Date().getFullYear().toString());
    setTagsStr(project.tags.join(', '));
    setIsModalOpen(true);
  };

  const handleDelete = (id: string) => {
    if (confirm('Czy na pewno chcesz usunąć ten projekt z portfolio?')) {
      const updated = projects.filter((p) => p.id !== id);
      onSaveProjects(updated);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !imageUrl.trim()) {
      alert('Uzupełnij tytuł i adres URL zdjęcia.');
      return;
    }

    const categoryLabels: Record<string, string> = {
      interiors: 'Wnętrza',
      architecture: 'Architektura',
      commercial: 'Komercyjne',
      floorplans: 'Rzuty 3D & Karty lokali',
      branding: 'Banery & Loga inwestycji',
      animations: 'Animacje 3D',
    };

    const tags = tagsStr
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    if (editingProject) {
      const updated = projects.map((p) =>
        p.id === editingProject.id
          ? {
              ...p,
              title: title.trim(),
              category,
              categoryLabel: categoryLabels[category],
              description: description.trim(),
              imageUrl: imageUrl.trim(),
              client: client.trim() || undefined,
              year: year.trim() || undefined,
              tags,
            }
          : p
      );
      onSaveProjects(updated);
    } else {
      const newProject: PortfolioProject = {
        id: `port-${Date.now()}`,
        title: title.trim(),
        category,
        categoryLabel: categoryLabels[category],
        description: description.trim(),
        imageUrl: imageUrl.trim(),
        client: client.trim() || undefined,
        year: year.trim() || undefined,
        tags,
      };
      onSaveProjects([newProject, ...projects]);
    }

    setIsModalOpen(false);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Compact Client Share Link Bar */}
      <div className="p-4 rounded-2xl glass-panel border border-[#2e231c] shadow-lg space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#9e8f82]">
            <Globe className="w-4 h-4 text-[#d99b5a]" />
            <span>Publiczny link portfolio dla klienta:</span>
            {customDomain && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#d99b5a]/15 text-[#f1c38e] border border-[#d99b5a]/30">
                Własna domena
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <input
              type="text"
              readOnly
              value={publicUrl}
              className="w-full sm:w-80 px-3 py-1.5 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs font-mono select-all focus:outline-none"
            />
            <button
              onClick={handleCopyLink}
              className="px-3.5 py-1.5 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-medium shadow-md flex items-center gap-1.5 transition-all flex-shrink-0 active:scale-95"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-[#7ec29a]" /> : <Copy className="w-3.5 h-3.5 text-[#120e0a]" />}
              <span>{copiedLink ? 'Skopiowano' : 'Kopiuj'}</span>
            </button>
            <button
              onClick={onOpenClientPreview}
              className="px-3 py-1.5 rounded-xl bg-[#140f0c] hover:bg-[#1e1713] text-[#d99b5a] border border-[#2e231c] text-xs font-medium flex items-center gap-1.5 transition-all flex-shrink-0"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Podgląd</span>
            </button>
            <button
              onClick={() => setIsEditingDomain(!isEditingDomain)}
              className="p-1.5 rounded-xl bg-[#140f0c] hover:bg-[#1e1713] text-[#9e8f82] hover:text-[#f5ede4] border border-[#2e231c] text-xs transition-all flex-shrink-0"
              title="Zmień domenę lub zobacz instrukcję Vercel"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Panel konfiguracji domeny (np. jcstudio.vercel.app) */}
        {isEditingDomain && (
          <div className="pt-3 border-t border-[#2e231c] space-y-3 animate-in fade-in duration-150">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-xs font-mono text-[#d99b5a] flex items-center gap-1.5">
                <span>Adres domeny bazowej dla linków:</span>
              </span>
              <button
                type="button"
                onClick={() => setShowDomainHelp(!showDomainHelp)}
                className="text-[11px] text-[#7ec29a] hover:underline flex items-center gap-1"
              >
                <span>{showDomainHelp ? 'Ukryj instrukcję Vercel' : 'Jak zmienić domenę w Vercel na jcstudio.vercel.app?'}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
              <input
                type="text"
                value={tempDomain}
                onChange={(e) => setTempDomain(e.target.value)}
                placeholder="np. https://jcstudio.vercel.app"
                className="w-full sm:flex-1 px-3 py-1.5 bg-[#140f0c] rounded-xl border border-[#382b20] focus:border-[#d99b5a] text-[#f5ede4] text-xs font-mono outline-none"
              />
              <button
                type="button"
                onClick={() => setTempDomain('https://task-hub-pied-delta.vercel.app')}
                className="px-2.5 py-1.5 rounded-xl bg-[#1e1713] hover:bg-[#2a1e16] text-[#d99b5a] border border-[#2e231c] text-xs font-mono whitespace-nowrap"
              >
                task-hub-pied-delta.vercel.app
              </button>
              <button
                type="button"
                onClick={handleSaveCustomDomain}
                className="px-3.5 py-1.5 rounded-xl bg-[#d99b5a] hover:bg-[#e6ab6e] text-[#120e0a] text-xs font-semibold whitespace-nowrap shadow-sm active:scale-95"
              >
                Zapisz
              </button>
              <button
                type="button"
                onClick={handleResetToOrigin}
                className="px-2.5 py-1.5 rounded-xl bg-[#1e1713] text-[#9e8f82] hover:text-[#f5ede4] text-xs whitespace-nowrap"
                title="Wykryj automatycznie z aktualnego adresu"
              >
                Resetuj
              </button>
            </div>

            {/* Pomoc / Instrukcja zmiany w panelu Vercel */}
            {showDomainHelp && (
              <div className="p-3.5 rounded-xl bg-[#140e0b] border border-[#d99b5a]/30 space-y-2 text-xs text-[#c4b5a5]">
                <strong className="text-[#f5ede4] block">
                  Kroki, aby Twój projekt działał pod adresem <span className="font-mono text-[#d99b5a]">jc-visualization-studio.vercel.app</span>:
                </strong>
                <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed text-[#9e8f82]">
                  <li>
                    Wejdź na stronę <a href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer" className="text-[#d99b5a] underline">vercel.com/dashboard</a> i zaloguj się.
                  </li>
                  <li>
                    Kliknij na swój projekt (<strong>task-hub</strong>).
                  </li>
                  <li>
                    W górnym menu wejdź w <strong>Settings</strong> → <strong>Domains</strong>.
                  </li>
                  <li>
                    Przy domenie <em>task-hub-pied-delta.vercel.app</em> kliknij <strong>Edit</strong> (lub kliknij przycisk <strong>Add</strong>) i wpisz: <strong className="text-[#f5ede4] font-mono">jc-visualization-studio.vercel.app</strong>.
                  </li>
                  <li>
                    Kliknij <strong>Save</strong> / <strong>Add</strong>. Gotowe! Vercel w kilka sekund przekieruje ruch na nowy adres, a certyfikat SSL wygeneruje się automatycznie.
                  </li>
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Client Review Pages Section (Strony korekt dla klientów) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-light text-[#f5ede4] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#7ec29a]" />
              <span>Strony korekt dla klientów ({clientReviews.length})</span>
            </h3>
            <p className="text-xs text-[#9e8f82]">
              Prywatne strony z wizualizacjami, zaznaczaniem uwag (box / rysowanie / skreślenia) i akceptacją dla konkretnych zleceń.
            </p>
          </div>

          <button
            onClick={handleOpenNewReviewModal}
            className="px-5 py-2.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md flex items-center gap-1.5 transition-all active:scale-95 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Nowa strona korekt</span>
          </button>
        </div>

        {clientReviews.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#2e231c] bg-[#140f0c]/60 p-8 text-center space-y-3">
            <p className="text-sm font-light text-[#f5ede4]">
              Nie masz jeszcze żadnej strony korekt dla klienta
            </p>
            <p className="text-xs text-[#8a7c70] max-w-md mx-auto">
              Kliknij „Nowa strona korekt”, wybierz zlecenie z listy i wrzuć wizualizacje — od razu dostaniesz prywatny link do wysłania klientowi.
            </p>
            <button
              onClick={handleOpenNewReviewModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1f1712] hover:bg-[#2a2019] border border-[#3d2f24] text-xs font-medium text-[#f1c38e] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Dodaj pierwszą stronę korekt</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {clientReviews.map((rev) => {
              const progressPct =
                rev.shotsCount > 0 ? Math.round((rev.approvedShotsCount / rev.shotsCount) * 100) : 0;
              const isCopied = copiedReviewToken === rev.token;

              return (
                <div
                  key={rev.token}
                  className={`rounded-3xl glass-panel border p-4 shadow-xl flex flex-col justify-between gap-4 transition-all hover:border-[#44352a] ${
                    rev.status === 'changes_requested'
                      ? 'border-[#e07a68]/45'
                      : rev.status === 'approved'
                      ? 'border-[#7ec29a]/45'
                      : 'border-[#2b211a]'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Top pills */}
                    <div className="flex items-center justify-between gap-2">
                      {rev.status === 'approved' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[#7ec29a]/15 border border-[#7ec29a]/40 text-[#9ee2b9]">
                          <CheckCircle2 className="w-3 h-3" />
                          Zaakceptowany
                        </span>
                      ) : rev.status === 'changes_requested' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[#e07a68]/20 border border-[#e07a68]/45 text-[#f5b4a8]">
                          <MessageSquare className="w-3 h-3" />
                          Poprawki ({rev.openCommentsCount})
                        </span>
                      ) : rev.status === 'draft' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#221a14] border border-[#342820] text-[#9e8f82]">
                          Szkic
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#d99b5a]/15 border border-[#d99b5a]/35 text-[#f1c38e]">
                          <Clock className="w-3 h-3" />
                          Oczekuje
                        </span>
                      )}

                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#18120e] border border-[#2c221b] text-[#a6988b]">
                        <Layers className="w-2.5 h-2.5 text-[#d99b5a]" />
                        Runda {rev.currentRound}
                      </span>
                    </div>

                    {/* Title & client */}
                    <div>
                      <h4 className="text-sm font-medium text-[#f5ede4] leading-snug line-clamp-2">
                        {rev.projectTitle}
                      </h4>
                      {rev.clientName && (
                        <p className="text-[11px] text-[#9e8f82] mt-0.5 truncate">{rev.clientName}</p>
                      )}
                    </div>

                    {/* Shots acceptance progress */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#9e8f82]">
                        <span>Ujęcia zaakceptowane</span>
                        <span className="text-[#f5ede4]">
                          {rev.approvedShotsCount} / {rev.shotsCount}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[#1e1713] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#d99b5a] to-[#7ec29a] transition-all"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="pt-3 border-t border-[#251c16] flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenClientReview && onOpenClientReview(rev)}
                      className="flex-1 px-3 py-1.5 rounded-xl bg-[#241b14] hover:bg-[#31241b] border border-[#3a2c22] text-xs font-medium text-[#f5ede4] transition-colors"
                    >
                      Otwórz / Ujęcia
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyReviewLink(rev.token)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#16110d] hover:bg-[#221913] border border-[#2e231c] text-xs text-[#f1c38e] flex items-center gap-1 transition-colors"
                      title="Kopiuj link dla klienta"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-[#7ec29a]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <a
                      href={getClientReviewLocalUrl(rev.token)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-xl bg-[#16110d] hover:bg-[#221913] border border-[#2e231c] text-xs text-[#a6988b] hover:text-[#f5ede4] flex items-center transition-colors"
                      title="Otwórz podgląd jako klient"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    {onDeleteClientReview && (
                      <button
                        type="button"
                        disabled={deletingReviewToken === rev.token}
                        onClick={async () => {
                          if (
                            !confirm(
                              `Czy na pewno usunąć stronę korekt „${rev.projectTitle}” wraz ze wszystkimi wgranymi ujęciami i uwagami?`
                            )
                          ) {
                            return;
                          }
                          setDeletingReviewToken(rev.token);
                          try {
                            await onDeleteClientReview(rev);
                          } finally {
                            setDeletingReviewToken((curr) => (curr === rev.token ? null : curr));
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-[#16110d] hover:bg-[#2a1412] border border-[#2e231c] hover:border-[#e07a68]/45 text-xs text-[#8a7c70] hover:text-[#e07a68] flex items-center transition-colors disabled:opacity-50"
                        title="Usuń stronę korekt"
                      >
                        {deletingReviewToken === rev.token ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e07a68]" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="border-t border-[#261d17]" />

      {/* Client Material Upload Pages Section (Odbiór materiałów od klientów → Dysk Google) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-light text-[#f5ede4] flex items-center gap-2">
              <UploadCloud className="w-5 h-5 text-[#7ec29a]" />
              <span>Odbiór materiałów od klientów ({clientUploads.length})</span>
            </h3>
            <p className="text-xs text-[#9e8f82]">
              Jeden stały link dla każdego klienta po akceptacji oferty — pliki tworzą folder z jego maila na Dysku Google i automatycznie dodają zlecenie „Do uzupełnienia” z mikrofonem 🎤.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3.5 py-2.5 rounded-full bg-[#1a1410] hover:bg-[#241b15] text-[#9e8f82] hover:text-[#f5ede4] border border-[#2e231c] text-xs font-medium flex items-center gap-1.5 transition-all"
                title="Konfiguracja połączenia z Dyskiem Google"
              >
                <Settings className="w-3.5 h-3.5 text-[#d99b5a]" />
                <span>Dysk Google</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenNewUploadModal}
              className="px-4 py-2.5 rounded-full bg-[#1f1712] hover:bg-[#2a1f18] border border-[#3a2b20] text-[#c4b5a5] hover:text-[#f5ede4] text-xs font-medium flex items-center gap-1.5 transition-all active:scale-95"
              title="Opcjonalnie utwórz link przypisany do konkretnego istniejącego zlecenia"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Link dla konkretnego zlecenia</span>
            </button>
          </div>
        </div>

        {/* Permanent Universal Client Upload Link Bar */}
        <div className="p-4 rounded-2xl bg-[#121c16]/90 border border-[#7ec29a]/40 shadow-lg space-y-3">
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#7ec29a]">
                <UploadCloud className="w-4 h-4" />
                <span>Stały uniwersalny link dla wszystkich nowych klientów</span>
              </div>
              <p className="text-[11px] text-[#9ebaa8]">
                Wysyłaj zawsze ten sam link — każdy klient dostaje pusty formularz, a po wysłaniu tworzy się jego folder na Dysku + zadanie „Do uzupełnienia”.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                readOnly
                value={universalUploadUrl}
                className="w-full sm:w-72 px-3 py-1.5 bg-[#0e1511] rounded-xl border border-[#2a4033] text-[#f5ede4] text-xs font-mono select-all focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCopyUniversalUploadLink}
                className="px-3.5 py-1.5 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md flex items-center gap-1.5 transition-all active:scale-95"
              >
                {copiedUniversalUpload ? <Check className="w-3.5 h-3.5 text-[#2d7a4f]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUniversalUpload ? 'Skopiowano' : 'Kopiuj link'}</span>
              </button>
              <button
                type="button"
                onClick={handleOpenUniversalUploadGmail}
                className="px-3.5 py-1.5 rounded-xl bg-[#7ec29a] hover:bg-[#93d4ae] text-[#100c09] text-xs font-semibold shadow-md flex items-center gap-1.5 transition-all active:scale-95"
                title="Kopiuje gotowy mail z ukrytym linkiem i otwiera Gmail — wklej Ctrl+V"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>{copiedUniversalMail ? 'Skopiowano (Ctrl+V w Gmailu)' : 'Wyślij w Gmailu'}</span>
              </button>
              <a
                href={universalUploadLocalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-xl bg-[#140f0c] hover:bg-[#1e1713] text-[#d99b5a] border border-[#2e231c] text-xs font-medium flex items-center gap-1.5 transition-all"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Podgląd</span>
              </a>
            </div>
          </div>
        </div>

        {clientUploads.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#2e231c] bg-[#140f0c]/60 p-8 text-center space-y-3">
            <p className="text-sm font-light text-[#f5ede4]">
              Brak aktywnych stron odbioru materiałów
            </p>
            <p className="text-xs text-[#8a7c70] max-w-md mx-auto">
              Kliknij „Nowy link na materiały”, aby wygenerować klientowi prostą stronę do wrzucenia rzutów i wytycznych prosto na Twój Dysk Google.
            </p>
            <button
              type="button"
              onClick={handleOpenNewUploadModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1f1712] hover:bg-[#2a1f18] border border-[#3a2b20] text-xs text-[#7ec29a] font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Utwórz pierwszy link na materiały</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {clientUploads.map((up) => {
              const isReceived = up.status === 'received' || up.filesCount > 0;
              const isCopied = copiedUploadToken === up.token;
              return (
                <div
                  key={up.token}
                  className={`rounded-3xl border p-4 bg-[#120e0b] transition-all flex flex-col justify-between gap-4 shadow-lg ${
                    isReceived
                      ? 'border-[#7ec29a]/40 hover:border-[#7ec29a]/70'
                      : 'border-[#2e231c] hover:border-[#d99b5a]/45'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      {isReceived ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#7ec29a]/15 border border-[#7ec29a]/35 text-[#7ec29a]">
                          <CheckCircle2 className="w-3 h-3" />
                          Otrzymano ({up.filesCount})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#d99b5a]/15 border border-[#d99b5a]/35 text-[#f1c38e]">
                          <Clock className="w-3 h-3" />
                          Czeka na pliki
                        </span>
                      )}

                      {up.totalBytes > 0 && (
                        <span className="text-[10px] font-mono text-[#9e8f82]">
                          {formatFileSize(up.totalBytes)}
                        </span>
                      )}
                    </div>

                    <div>
                      <h4 className="text-sm font-medium text-[#f5ede4] leading-snug line-clamp-2">
                        {up.projectTitle}
                      </h4>
                      {up.clientName && (
                        <p className="text-[11px] text-[#9e8f82] mt-0.5 truncate">{up.clientName}</p>
                      )}
                    </div>

                    {up.driveFolderUrl && (
                      <a
                        href={up.driveFolderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#7ec29a]/15 hover:bg-[#7ec29a]/25 border border-[#7ec29a]/35 text-[#7ec29a] text-xs font-medium transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Otwórz folder na Dysku Google</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[#251c16] flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenClientUpload && onOpenClientUpload(up)}
                      className="flex-1 px-3 py-1.5 rounded-xl bg-[#241b14] hover:bg-[#31241b] border border-[#3a2c22] text-xs font-medium text-[#f5ede4] transition-colors"
                    >
                      Mail / Pliki
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyUploadLink(up.token)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#16110d] hover:bg-[#221913] border border-[#2e231c] text-xs text-[#7ec29a] flex items-center gap-1 transition-colors"
                      title="Kopiuj link dla klienta"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-[#7ec29a]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <a
                      href={getClientUploadLocalUrl(up.token)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-xl bg-[#16110d] hover:bg-[#221913] border border-[#2e231c] text-xs text-[#a6988b] hover:text-[#f5ede4] flex items-center transition-colors"
                      title="Otwórz podgląd jako klient"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    {onDeleteClientUpload && (
                      <button
                        type="button"
                        disabled={deletingUploadToken === up.token}
                        onClick={async () => {
                          if (
                            !confirm(
                              `Usunąć link do odbioru materiałów „${up.projectTitle}”? (Pliki zapisane już na Dysku Google pozostaną nietknięte.)`
                            )
                          ) {
                            return;
                          }
                          setDeletingUploadToken(up.token);
                          try {
                            await onDeleteClientUpload(up.token);
                          } finally {
                            setDeletingUploadToken((curr) => (curr === up.token ? null : curr));
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-[#16110d] hover:bg-[#2a1412] border border-[#2e231c] hover:border-[#e07a68]/45 text-xs text-[#8a7c70] hover:text-[#e07a68] flex items-center transition-colors disabled:opacity-50"
                        title="Usuń stronę odbioru"
                      >
                        {deletingUploadToken === up.token ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e07a68]" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="border-t border-[#261d17]" />

      {/* Projects Management Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-light text-[#f5ede4] flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-[#d99b5a]" />
            <span>Projekty w Portfolio ({projects.length})</span>
          </h3>
          <p className="text-xs text-[#9e8f82]">
            Zarządzaj ujęciami i wizualizacjami, które pojawiają się na stronie klienta.
          </p>
        </div>

        <button
          onClick={handleOpenAdd}
          className="px-5 py-2.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-medium shadow-md flex items-center gap-1.5 transition-all active:scale-95"
        >
          <Plus className="w-4 h-4" />
          <span>Dodaj projekt do portfolio</span>
        </button>
      </div>

      {/* Projects Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {projects.map((project) => (
          <div
            key={project.id}
            className="group rounded-3xl glass-panel border border-[#2b211a] overflow-hidden hover:border-[#3d2f25] transition-all shadow-xl flex flex-col justify-between"
          >
            <div>
              {/* Thumbnail */}
              <div className="relative aspect-[16/10] bg-[#140f0c] overflow-hidden">
                <img
                  src={project.imageUrl}
                  alt={project.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute top-3 left-3">
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-medium bg-[#140f0c]/80 backdrop-blur-md text-[#f5ede4] border border-[#2e231c]">
                    {project.categoryLabel}
                  </span>
                </div>
              </div>

              {/* Info */}
              <div className="p-4 space-y-2">
                <h4 className="text-sm font-medium text-[#f5ede4] truncate">
                  {project.title}
                </h4>
                <p className="text-xs text-[#9e8f82] line-clamp-2 leading-relaxed">
                  {project.description}
                </p>
                <div className="text-[11px] text-[#7a6b5e]">
                  {project.client} {project.year ? `• ${project.year}` : ''}
                </div>
              </div>
            </div>

            {/* Actions Bar */}
            <div className="p-4 pt-2 border-t border-[#2e231c] flex items-center justify-between">
              <div className="flex flex-wrap gap-1">
                {project.tags.slice(0, 2).map((t, idx) => (
                  <span key={idx} className="text-[10px] text-[#9e8f82] bg-[#1e1713] px-2 py-0.5 rounded-full border border-[#2e231c]">
                    {t}
                  </span>
                ))}
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={() => handleOpenEdit(project)}
                  className="p-1.5 rounded-lg text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14] transition-colors"
                  title="Edytuj"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleDelete(project.id)}
                  className="p-1.5 rounded-lg text-[#9e8f82] hover:text-[#e07a68] hover:bg-[#251b14] transition-colors"
                  title="Usuń"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Add / Edit Project Modal */}
      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setIsModalOpen(false)}
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
          >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#18120e] border border-[#2e231c] rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
              <h3 className="text-base font-light text-[#f5ede4] flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-[#d99b5a]" />
                <span>{editingProject ? 'Edytuj projekt' : 'Nowy projekt w portfolio'}</span>
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-[#251b14] text-[#9e8f82] hover:text-[#f5ede4]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  Tytuł projektu
                </label>
                <input
                  type="text"
                  placeholder="np. Apartament Modern Classic w Krakowie"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3.5 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a]"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                    Kategoria
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a]"
                  >
                    <option value="interiors">Wnętrza</option>
                    <option value="architecture">Architektura</option>
                    <option value="commercial">Komercyjne</option>
                    <option value="floorplans">Rzuty 3D & Karty lokali</option>
                    <option value="branding">Banery & Loga inwestycji</option>
                    <option value="animations">Animacje 3D</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                    Rok realizacji
                  </label>
                  <input
                    type="text"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="w-full px-3.5 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  Adres URL zdjęcia / wizualizacji
                </label>
                <input
                  type="url"
                  placeholder="https://images.unsplash.com/... lub bezpośredni link"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  className="w-full px-3.5 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a] font-mono"
                  required
                />
                <p className="text-[10px] text-[#7a6b5e] mt-1">
                  Możesz użyć dowolnego linku ze strony, Dysku Google, Unsplash lub Twojego hostingu.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  Klient / Miasto / Inwestycja
                </label>
                <input
                  type="text"
                  placeholder="np. Biuro Projektowe • Warszawa"
                  value={client}
                  onChange={(e) => setClient(e.target.value)}
                  className="w-full px-3.5 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  Opis realizacji
                </label>
                <textarea
                  rows={3}
                  placeholder="Szczegóły: oświetlenie, materiały, stylistyka..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a] resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  Tagi (oddzielone przecinkami)
                </label>
                <input
                  type="text"
                  placeholder="np. 4K Render, Corona Renderer, 3ds Max"
                  value={tagsStr}
                  onChange={(e) => setTagsStr(e.target.value)}
                  className="w-full px-3.5 py-2 bg-[#140f0c] rounded-xl border border-[#2e231c] text-[#f5ede4] text-xs focus:outline-none focus:border-[#d99b5a]"
                />
              </div>

              <div className="pt-3 border-t border-[#2e231c] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] text-xs font-medium"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-medium shadow-md transition-all active:scale-95"
                >
                  {editingProject ? 'Zapisz zmiany' : 'Dodaj do portfolio'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal: Nowa strona korekt (wybór zlecenia lub własny projekt) */}
      {isNewReviewModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsNewReviewModalOpen(false);
            }}
            className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-150"
          >
          <div className="w-full max-w-lg rounded-3xl glass-panel border border-[#3d2f24] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-4 border-b border-[#2e231c] flex items-center justify-between">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-[#7ec29a]">
                  Client Review
                </div>
                <h4 className="text-base font-medium text-[#f5ede4]">Nowa strona korekt dla klienta</h4>
              </div>
              <button
                type="button"
                onClick={() => setIsNewReviewModalOpen(false)}
                className="p-1.5 rounded-full text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#251b14]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCreateReview} className="p-5 space-y-4 overflow-y-auto flex-1 sidebar-scroll">
              {/* Mode switcher */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#120d0a] border border-[#2a211b]">
                <button
                  type="button"
                  onClick={() => setNewReviewMode('order')}
                  className={`py-2 rounded-xl text-xs font-medium transition-all ${
                    newReviewMode === 'order'
                      ? 'bg-[#2a1f18] text-[#f5ede4] border border-[#3d2f24]'
                      : 'text-[#8a7c70] hover:text-[#f5ede4]'
                  }`}
                >
                  Wybierz ze zleceń ({studioOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setNewReviewMode('custom')}
                  className={`py-2 rounded-xl text-xs font-medium transition-all ${
                    newReviewMode === 'custom'
                      ? 'bg-[#2a1f18] text-[#f5ede4] border border-[#3d2f24]'
                      : 'text-[#8a7c70] hover:text-[#f5ede4]'
                  }`}
                >
                  Własny projekt
                </button>
              </div>

              {newReviewMode === 'order' ? (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#7a6b5e] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Szukaj zlecenia..."
                      className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] placeholder-[#6e6156] focus:outline-none focus:border-[#d99b5a]/60"
                    />
                  </div>

                  {studioOrders.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#8a7c70]">
                      Brak pasujących zleceń. Możesz przełączyć się na zakładkę „Własny projekt”.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-[280px] overflow-y-auto sidebar-scroll pr-1">
                      {studioOrders.map((order) => {
                        const existing = reviewByTaskId[order.id];
                        const isSelected = selectedOrderId === order.id;
                        const statusLabel =
                          order.status === 'in_progress'
                            ? 'W toku'
                            : order.status === 'todo'
                            ? 'Do decyzji'
                            : 'Gotowe';
                        return (
                          <button
                            key={order.id}
                            type="button"
                            onClick={() => setSelectedOrderId(order.id)}
                            className={`w-full text-left px-3.5 py-2.5 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                              isSelected
                                ? 'bg-[#251b14] border-[#d99b5a] text-[#f5ede4]'
                                : 'bg-[#140f0c] border-[#29201a] text-[#d8cabd] hover:border-[#3d2f24]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium truncate">{order.title}</div>
                              <div className="text-[10px] font-mono text-[#8a7c70] mt-0.5 flex items-center gap-2">
                                <span>{statusLabel}</span>
                                {order.dueDate && <span>• termin: {order.dueDate}</span>}
                              </div>
                            </div>
                            {existing ? (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-mono bg-[#7ec29a]/15 border border-[#7ec29a]/35 text-[#9ee2b9] shrink-0">
                                Ma stronę (R{existing.currentRound})
                              </span>
                            ) : isSelected ? (
                              <Check className="w-4 h-4 text-[#d99b5a] shrink-0" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                      Nazwa projektu *
                    </label>
                    <input
                      type="text"
                      required
                      value={customReviewTitle}
                      onChange={(e) => setCustomReviewTitle(e.target.value)}
                      placeholder="np. Osiedle Parkowe — Wizualizacje elewacji"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                      Klient / Firma (opcjonalnie)
                    </label>
                    <input
                      type="text"
                      value={customReviewClient}
                      onChange={(e) => setCustomReviewClient(e.target.value)}
                      placeholder="np. Deweloper XYZ Sp. z o.o."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-[#2e231c] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewReviewModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] text-xs font-medium"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={
                    isCreatingReview ||
                    (newReviewMode === 'order' ? !selectedOrderId : !customReviewTitle.trim())
                  }
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md transition-all active:scale-95 disabled:opacity-40"
                >
                  {isCreatingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {newReviewMode === 'order' && selectedOrderId && reviewByTaskId[selectedOrderId]
                      ? 'Otwórz istniejącą stronę →'
                      : 'Utwórz i dodaj wizki →'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* New Client Material Upload Modal */}
      {isNewUploadModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsNewUploadModalOpen(false);
            }}
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
          >
            <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#1a1410] border border-[#2e231c] shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#261d17]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#7ec29a]/15 border border-[#7ec29a]/35 text-[#7ec29a] flex items-center justify-center">
                  <UploadCloud className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#f5ede4]">Nowy link na materiały klienta</h3>
                  <p className="text-[11px] text-[#9e8f82]">Pliki trafią automatycznie do folderu na Twoim Dysku Google</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsNewUploadModalOpen(false)}
                className="p-1.5 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#261d17]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCreateUpload} className="p-6 space-y-4">
              <div className="flex gap-2 p-1 rounded-2xl bg-[#120e0b] border border-[#261d17]">
                <button
                  type="button"
                  onClick={() => setNewUploadMode('order')}
                  className={`flex-1 py-2 rounded-xl text-xs font-medium transition-colors ${
                    newUploadMode === 'order'
                      ? 'bg-[#2a1f18] text-[#f5ede4] shadow'
                      : 'text-[#8a7c70] hover:text-[#f5ede4]'
                  }`}
                >
                  Wybierz ze zleceń
                </button>
                <button
                  type="button"
                  onClick={() => setNewUploadMode('custom')}
                  className={`flex-1 py-2 rounded-xl text-xs font-medium transition-colors ${
                    newUploadMode === 'custom'
                      ? 'bg-[#2a1f18] text-[#f5ede4] shadow'
                      : 'text-[#8a7c70] hover:text-[#f5ede4]'
                  }`}
                >
                  Wpisz ręcznie
                </button>
              </div>

              {newUploadMode === 'order' ? (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#8a7c70] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={uploadOrderSearch}
                      onChange={(e) => setUploadOrderSearch(e.target.value)}
                      placeholder="Szukaj zlecenia..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {uploadStudioOrders.map((ord) => {
                      const active = selectedUploadOrderId === ord.id;
                      return (
                        <button
                          key={ord.id}
                          type="button"
                          onClick={() => setSelectedUploadOrderId(ord.id)}
                          className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs transition-all flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-[#7ec29a]/15 border-[#7ec29a]/50 text-[#f5ede4]'
                              : 'bg-[#140f0c] border-[#261d17] text-[#c4b5a5] hover:border-[#3d2e24]'
                          }`}
                        >
                          <span className="truncate font-medium">{ord.title}</span>
                          {ord.dueDate && (
                            <span className="text-[10px] font-mono text-[#8a7c70] flex-shrink-0">
                              {ord.dueDate}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                      Nazwa projektu (stanie się nazwą folderu na Dysku Google) *
                    </label>
                    <input
                      type="text"
                      required
                      value={customUploadTitle}
                      onChange={(e) => setCustomUploadTitle(e.target.value)}
                      placeholder="np. Osiedle Zielone — Wizualizacje"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                      Klient / Firma (opcjonalnie)
                    </label>
                    <input
                      type="text"
                      value={customUploadClient}
                      onChange={(e) => setCustomUploadClient(e.target.value)}
                      placeholder="np. Deweloper XYZ"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  E-mail klienta (opcjonalnie — początek przed @ będzie nazwą folderu na Dysku Google)
                </label>
                <input
                  type="email"
                  value={customUploadEmail}
                  onChange={(e) => setCustomUploadEmail(e.target.value)}
                  placeholder="np. jan.kowalski@firma.pl → folder „jan.kowalski”"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#c4b5a5] mb-1">
                  Krótka instrukcja dla klienta (opcjonalnie)
                </label>
                <textarea
                  rows={2}
                  value={customUploadInstructions}
                  onChange={(e) => setCustomUploadInstructions(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                />
              </div>

              <div className="pt-3 border-t border-[#2e231c] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewUploadModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] text-xs font-medium"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={
                    isCreatingUpload ||
                    (newUploadMode === 'order' ? !selectedUploadOrderId : !customUploadTitle.trim())
                  }
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#7ec29a] hover:bg-[#93d4ae] text-[#100c09] text-xs font-semibold shadow-md transition-all active:scale-95 disabled:opacity-40"
                >
                  {isCreatingUpload && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Utwórz link i generuj maila →</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
