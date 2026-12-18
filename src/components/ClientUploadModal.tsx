import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ClientUploadIndexItem, ClientUploadRequest } from '../types';
import {
  buildClientUploadEmailTemplates,
  fetchClientUploadByToken,
  formatFileSize,
  getClientUploadLocalUrl,
  getClientUploadPublicUrl,
  saveClientUploadRequest,
} from '../lib/clientUpload';
import {
  X,
  Copy,
  Check,
  ExternalLink,
  Mail,
  FolderOpen,
  FileText,
  UploadCloud,
  Sparkles,
  Loader2,
  Link2,
  Save,
  Trash2,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface ClientUploadModalProps {
  isOpen: boolean;
  token: string | null;
  onClose: () => void;
  onUpdated?: (index: ClientUploadIndexItem[]) => void;
  onDelete?: (token: string) => Promise<void> | void;
}

export const ClientUploadModal: React.FC<ClientUploadModalProps> = ({
  isOpen,
  token,
  onClose,
  onUpdated,
  onDelete,
}) => {
  const [upload, setUpload] = useState<ClientUploadRequest | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedSubject, setCopiedSubject] = useState(false);
  const [copiedMail, setCopiedMail] = useState(false);

  const [selectedTemplateId, setSelectedTemplateId] = useState('standard');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailLinkLabel, setEmailLinkLabel] = useState('Prześlij materiały do projektu');
  const [emailBodyBefore, setEmailBodyBefore] = useState('');
  const [emailBodyAfter, setEmailBodyAfter] = useState('');
  const [isEditingEmailText, setIsEditingEmailText] = useState(false);

  const [instructionsInput, setInstructionsInput] = useState('');
  const [isSavingInstructions, setIsSavingInstructions] = useState(false);
  const [instructionsSaved, setInstructionsSaved] = useState(false);

  useEffect(() => {
    if (!isOpen || !token) return;
    let active = true;
    setIsLoading(true);
    fetchClientUploadByToken(token)
      .then((rec) => {
        if (!active) return;
        setUpload(rec);
        if (rec) {
          setInstructionsInput(rec.studioInstructions || '');
          const templates = buildClientUploadEmailTemplates(rec);
          const first = templates[0];
          setSelectedTemplateId(first.id);
          setEmailSubject(first.subject);
          setEmailLinkLabel(first.linkLabel);
          setEmailBodyBefore(first.bodyBefore);
          setEmailBodyAfter(first.bodyAfter);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, token]);

  const templates = useMemo(() => {
    return upload ? buildClientUploadEmailTemplates(upload) : [];
  }, [upload]);

  if (!isOpen || !token || typeof document === 'undefined') return null;

  const publicUrl = getClientUploadPublicUrl(token);
  const localUrl = getClientUploadLocalUrl(token);

  const handleSelectTemplate = (tplId: string) => {
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    setSelectedTemplateId(tpl.id);
    setEmailSubject(tpl.subject);
    setEmailLinkLabel(tpl.linkLabel);
    setEmailBodyBefore(tpl.bodyBefore);
    setEmailBodyAfter(tpl.bodyAfter);
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(publicUrl);
    setCopiedLink(true);
    confetti({
      particleCount: 35,
      spread: 50,
      origin: { y: 0.7 },
      colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
    });
    setTimeout(() => setCopiedLink(false), 2200);
  };

  const copyRichEmailToClipboard = async () => {
    const safeLabel = (emailLinkLabel || 'Prześlij materiały do projektu').trim();
    const esc = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');

    const html = `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #222222;">
  <p style="margin: 0 0 12px;">${esc(emailBodyBefore)}</p>
  <p style="margin: 0 0 14px;">👉 <a href="${publicUrl}" style="color: #1f7a4c; font-weight: 600; text-decoration: underline;">${esc(safeLabel)}</a></p>
  <p style="margin: 0;">${esc(emailBodyAfter)}</p>
</div>`;

    const plain = `${emailBodyBefore}\n\n👉 ${safeLabel}: ${publicUrl}\n\n${emailBodyAfter}`;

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

    setCopiedMail(true);
    setTimeout(() => setCopiedMail(false), 2800);
  };

  const handleOpenGmail = async () => {
    await copyRichEmailToClipboard();
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(
      emailSubject || `Materiały do projektu – ${upload?.projectTitle || ''}`
    )}`;
    window.open(gmailUrl, '_blank', 'noopener,noreferrer');
  };

  const handleSaveInstructions = async () => {
    if (!upload) return;
    setIsSavingInstructions(true);
    try {
      const res = await saveClientUploadRequest({
        ...upload,
        studioInstructions: instructionsInput.trim() || undefined,
      });
      setUpload(res.saved);
      if (onUpdated) onUpdated(res.index);
      setInstructionsSaved(true);
      setTimeout(() => setInstructionsSaved(false), 2000);
    } finally {
      setIsSavingInstructions(false);
    }
  };

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-5 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#140f0c] border border-[#2e231c] shadow-2xl">
        {/* Top bar */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-6 py-4 bg-[#140f0c]/95 backdrop-blur-md border-b border-[#261d17]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#7ec29a]/15 border border-[#7ec29a]/35 text-[#7ec29a] flex items-center justify-center flex-shrink-0">
              <UploadCloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#7ec29a]">
                STREFY ODBIORU MATERIAŁÓW → DYSK GOOGLE
              </div>
              <h2 className="text-base font-medium text-[#f5ede4] truncate">
                {upload?.projectTitle || 'Ładowanie...'}
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-[#1d1612] hover:bg-[#2a2019] text-[#9e8f82] hover:text-[#f5ede4] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isLoading || !upload ? (
          <div className="p-12 flex flex-col items-center justify-center text-[#9e8f82]">
            <Loader2 className="w-7 h-7 text-[#d99b5a] animate-spin mb-2" />
            <span className="text-xs">Ładowanie danych projektu...</span>
          </div>
        ) : (
          <div className="p-6 space-y-6">
            {/* Link + Google Drive Folder bar */}
            <div className="rounded-2xl bg-[#1a1410] border border-[#2e231c] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">
                  Prywatny link dla klienta (bez logowania)
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={localUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-[#140f0c] hover:bg-[#221a14] border border-[#2e231c] text-xs text-[#d99b5a] flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Podgląd strony</span>
                  </a>
                  {upload.driveFolderUrl && (
                    <a
                      href={upload.driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-1.5 rounded-xl bg-[#7ec29a] hover:bg-[#93d4ae] text-[#100c09] text-xs font-semibold flex items-center gap-1.5 shadow-md"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Otwórz folder na Dysku Google</span>
                    </a>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={publicUrl}
                  className="flex-1 px-3 py-2 rounded-xl bg-[#100c09] border border-[#2a2019] text-xs font-mono text-[#f5ede4] select-all outline-none"
                />
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="px-4 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold flex items-center gap-1.5 active:scale-95"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-[#2d7a4f]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedLink ? 'Skopiowano' : 'Kopiuj link'}</span>
                </button>
              </div>

              {upload.driveSubfolders && (
                <div className="pt-2 border-t border-[#261d17] space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#8a7c70]">
                    Podfoldery na Dysku Google ({upload.driveFolderName || upload.projectTitle})
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {upload.driveSubfolders.dokumentacja && (
                      <a
                        href={upload.driveSubfolders.dokumentacja}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-2 rounded-xl bg-[#140f0c] hover:bg-[#1f1712] border border-[#d99b5a]/35 text-[11px] text-[#f1c38e] flex flex-col gap-0.5 transition-colors"
                      >
                        <span className="font-medium">🔒 Dokumentacja</span>
                        <span className="text-[10px] text-[#8a7c70]">Tylko Ty</span>
                      </a>
                    )}
                    {upload.driveSubfolders.ujeciaWstepne && (
                      <a
                        href={upload.driveSubfolders.ujeciaWstepne}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-2 rounded-xl bg-[#140f0c] hover:bg-[#1f1712] border border-[#7ec29a]/35 text-[11px] text-[#7ec29a] flex flex-col gap-0.5 transition-colors"
                      >
                        <span className="font-medium">🔗 Ujęcia wstępne</span>
                        <span className="text-[10px] text-[#8a7c70]">Każdy z linkiem</span>
                      </a>
                    )}
                    {upload.driveSubfolders.ujeciaFinalne && (
                      <a
                        href={upload.driveSubfolders.ujeciaFinalne}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-2 rounded-xl bg-[#140f0c] hover:bg-[#1f1712] border border-[#7ec29a]/35 text-[11px] text-[#7ec29a] flex flex-col gap-0.5 transition-colors"
                      >
                        <span className="font-medium">🔗 Ujęcia finalne</span>
                        <span className="text-[10px] text-[#8a7c70]">Każdy z linkiem</span>
                      </a>
                    )}
                    {upload.driveSubfolders.korekty && (
                      <a
                        href={upload.driveSubfolders.korekty}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-2 rounded-xl bg-[#140f0c] hover:bg-[#1f1712] border border-[#7ec29a]/35 text-[11px] text-[#7ec29a] flex flex-col gap-0.5 transition-colors"
                      >
                        <span className="font-medium">🔗 Korekty</span>
                        <span className="text-[10px] text-[#8a7c70]">Każdy z linkiem</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Received Files & Client Notes */}
            <div className="rounded-2xl bg-[#1a1410] border border-[#2e231c] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-mono uppercase tracking-wider text-[#7ec29a] flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Przesłane materiały ({upload.files.length})</span>
                </h3>
                {upload.files.length > 0 && (
                  <span className="text-[11px] text-[#9e8f82]">
                    Łącznie: {formatFileSize(upload.files.reduce((s, f) => s + (f.size || 0), 0))}
                  </span>
                )}
              </div>

              {upload.files.length === 0 ? (
                <p className="text-xs text-[#8a7c70] py-2">
                  Klient nie przesłał jeszcze żadnych plików. Wyślij mu link poniżej — gdy tylko coś wrzuci,
                  automatycznie pojawi się tu lista i folder na Twoim Dysku Google.
                </p>
              ) : (
                <div className="divide-y divide-[#261d17] max-h-56 overflow-y-auto">
                  {upload.files.map((f) => (
                    <div key={f.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-3.5 h-3.5 text-[#d99b5a] flex-shrink-0" />
                        <span className="text-[#f5ede4] truncate">{f.name}</span>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        <span className="text-[11px] text-[#8a7c70]">{formatFileSize(f.size)}</span>
                        {f.driveFileUrl && (
                          <a
                            href={f.driveFileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-[#7ec29a] hover:underline flex items-center gap-1"
                          >
                            <span>Dysk</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {upload.clientNotes && (
                <div className="rounded-xl bg-[#120d0a] border border-[#2e231c] p-3 space-y-1">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">
                    Wytyczne od klienta
                  </div>
                  <p className="text-xs text-[#f5ede4] whitespace-pre-wrap leading-relaxed">
                    {upload.clientNotes}
                  </p>
                </div>
              )}

              {upload.externalLink && (
                <div className="rounded-xl bg-[#120d0a] border border-[#2e231c] p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 text-xs">
                    <Link2 className="w-3.5 h-3.5 text-[#7ec29a] flex-shrink-0" />
                    <a
                      href={upload.externalLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#7ec29a] hover:underline truncate"
                    >
                      {upload.externalLink}
                    </a>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-[#8a7c70] flex-shrink-0" />
                </div>
              )}
            </div>

            {/* Editable Instructions shown to Client */}
            <div className="rounded-2xl bg-[#1a1410] border border-[#2e231c] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">
                  Wiadomość / lista potrzebnych plików widoczna dla klienta
                </label>
                <button
                  type="button"
                  onClick={handleSaveInstructions}
                  disabled={isSavingInstructions}
                  className="px-3 py-1 rounded-lg bg-[#261d17] hover:bg-[#342820] text-[#d99b5a] text-[11px] font-medium flex items-center gap-1"
                >
                  {instructionsSaved ? (
                    <>
                      <Check className="w-3 h-3 text-[#7ec29a]" />
                      <span className="text-[#7ec29a]">Zapisano</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-3 h-3" />
                      <span>Zapisz opis</span>
                    </>
                  )}
                </button>
              </div>
              <textarea
                rows={2}
                value={instructionsInput}
                onChange={(e) => setInstructionsInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#100c09] border border-[#2a2019] focus:border-[#d99b5a] text-xs text-[#f5ede4] outline-none resize-y"
              />
            </div>

            {/* Email Generator with Hidden Link (matching ClientReviewModal) */}
            <div className="rounded-2xl bg-[#1a1410] border border-[#2e231c] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#d99b5a] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Gotowy mail dla klienta (z ukrytym linkiem)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectTemplate(tpl.id)}
                      className={`px-3 py-1 rounded-full text-[11px] transition-colors ${
                        selectedTemplateId === tpl.id
                          ? 'bg-[#f5ede4] text-[#120e0a] font-semibold'
                          : 'bg-[#120d0a] text-[#9e8f82] hover:text-[#f5ede4] border border-[#2e231c]'
                      }`}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                    Temat maila
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={emailSubject}
                      onChange={(e) => setEmailSubject(e.target.value)}
                      className="flex-1 px-3 py-2 rounded-xl bg-[#100c09] border border-[#2a2019] text-xs text-[#f5ede4] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(emailSubject);
                        setCopiedSubject(true);
                        setTimeout(() => setCopiedSubject(false), 1800);
                      }}
                      className="px-2.5 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-[11px] text-[#9e8f82] hover:text-[#f5ede4]"
                    >
                      {copiedSubject ? 'OK' : 'Kopiuj'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-[#8a7c70] mb-1">
                    Napis ukrytego linku
                  </label>
                  <input
                    type="text"
                    value={emailLinkLabel}
                    onChange={(e) => setEmailLinkLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#100c09] border border-[#2a2019] text-xs text-[#7ec29a] outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase text-[#8a7c70]">
                    Podgląd wiadomości
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditingEmailText((v) => !v)}
                    className="text-[11px] text-[#d99b5a] hover:underline"
                  >
                    {isEditingEmailText ? 'Gotowe' : 'Edytuj tekst'}
                  </button>
                </div>

                {isEditingEmailText ? (
                  <div className="space-y-2">
                    <textarea
                      rows={3}
                      value={emailBodyBefore}
                      onChange={(e) => setEmailBodyBefore(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#100c09] border border-[#2a2019] text-xs text-[#f5ede4] outline-none"
                    />
                    <textarea
                      rows={3}
                      value={emailBodyAfter}
                      onChange={(e) => setEmailBodyAfter(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#100c09] border border-[#2a2019] text-xs text-[#f5ede4] outline-none"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl bg-[#0f0b09] border border-[#261d17] p-4 text-xs text-[#e7ddd3] space-y-3 leading-relaxed">
                    <p className="whitespace-pre-wrap">{emailBodyBefore}</p>
                    <p>
                      👉{' '}
                      <a
                        href={publicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#7ec29a] font-semibold underline underline-offset-4"
                      >
                        {emailLinkLabel || 'Prześlij materiały do projektu'}
                      </a>
                    </p>
                    <p className="whitespace-pre-wrap">{emailBodyAfter}</p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={copyRichEmailToClipboard}
                    className="px-4 py-2.5 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold flex items-center gap-1.5 active:scale-95"
                  >
                    {copiedMail ? <Check className="w-3.5 h-3.5 text-[#2d7a4f]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedMail ? 'Skopiowano (wklej Ctrl+V)' : 'Kopiuj maila z ukrytym linkiem'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenGmail}
                    className="px-4 py-2.5 rounded-full bg-[#7ec29a] hover:bg-[#93d4ae] text-[#100c09] text-xs font-semibold flex items-center gap-1.5 active:scale-95"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Otwórz Gmail (wklej Ctrl+V) →</span>
                  </button>
                </div>

                {onDelete && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Usunąć link do odbioru materiałów dla „${upload.projectTitle}”? (Pliki zapisane już na Dysku Google pozostaną nietknięte.)`)) {
                        return;
                      }
                      await onDelete(upload.token);
                      onClose();
                    }}
                    className="px-3 py-2 rounded-xl text-xs text-[#e07a68] hover:bg-[#e07a68]/10 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Usuń link</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
