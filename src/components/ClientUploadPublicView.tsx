import React, { useEffect, useRef, useState } from 'react';
import type { ClientUploadedFile, ClientUploadRequest } from '../types';
import {
  fetchClientUploadByToken,
  formatFileSize,
  generateUploadToken,
  UNIVERSAL_UPLOAD_TOKEN,
} from '../lib/clientUpload';
import {
  UploadCloud,
  FileText,
  Image as ImageIcon,
  FileArchive,
  File as FileIcon,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  Send,
  Link2,
  Sparkles,
  FolderCheck,
  Plus,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface ClientUploadPublicViewProps {
  token: string;
}

interface QueuedFileItem {
  localId: string;
  file: File;
  status: 'pending' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
  uploadedMeta?: ClientUploadedFile;
}

function getFileIcon(name: string, mimeType?: string) {
  const lower = name.toLowerCase();
  if (
    (mimeType && mimeType.startsWith('image/')) ||
    /\.(jpg|jpeg|png|webp|gif|tif|tiff|bmp)$/i.test(lower)
  ) {
    return <ImageIcon className="w-4 h-4 text-[#d99b5a]" />;
  }
  if (/\.(zip|rar|7z|tar|gz)$/i.test(lower)) {
    return <FileArchive className="w-4 h-4 text-[#b49be2]" />;
  }
  if (/\.(pdf|dwg|dxf|rvt|skp|3dm|fbx|obj|max|c4d|doc|docx|xls|xlsx|txt)$/i.test(lower)) {
    return <FileText className="w-4 h-4 text-[#7ec29a]" />;
  }
  return <FileIcon className="w-4 h-4 text-[#9e8f82]" />;
}

function uploadFileWithProgress(
  uploadUrl: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<{ id?: string; webViewLink?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          resolve({ id: parsed.id, webViewLink: parsed.webViewLink });
        } catch {
          resolve({});
        }
      } else {
        reject(new Error(`Google Drive zwrócił błąd HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error('Błąd sieci podczas wysyłania pliku do Google Drive.'));
    xhr.onabort = () => reject(new Error('Wysyłanie zostało przerwane.'));

    xhr.send(file);
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Nie udało się odczytać pliku.'));
    reader.readAsDataURL(file);
  });
}

export const ClientUploadPublicView: React.FC<ClientUploadPublicViewProps> = ({ token }) => {
  const isUniversal = token === UNIVERSAL_UPLOAD_TOKEN;
  const [submissionId] = useState<string>(() => (isUniversal ? generateUploadToken() : token));
  const [uploadReq, setUploadReq] = useState<ClientUploadRequest | null>(() =>
    isUniversal
      ? {
          token: UNIVERSAL_UPLOAD_TOKEN,
          projectTitle: 'Przekazanie materiałów do projektu',
          studioInstructions:
            'Proszę podać imię i nazwisko (lub nazwę firmy), adres e-mail oraz przeciągnąć pliki projektowe (rzuty DWG/PDF, wytyczne, zdjęcia działki lub inspiracje).',
          status: 'waiting_client',
          files: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
      : null
  );
  const [isLoading, setIsLoading] = useState(!isUniversal);
  const [notFound, setNotFound] = useState(false);
  const [driveConfigured, setDriveConfigured] = useState<boolean | null>(null);

  const [queue, setQueue] = useState<QueuedFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [projectTitleInput, setProjectTitleInput] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientNotes, setClientNotes] = useState('');
  const [externalLink, setExternalLink] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedDone, setSubmittedDone] = useState(false);
  const [lastSubmittedCount, setLastSubmittedCount] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!isUniversal) setIsLoading(true);
      try {
        const [record, statusRes] = await Promise.all([
          isUniversal ? Promise.resolve(null) : fetchClientUploadByToken(token),
          fetch('/api/drive-bridge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'status' }),
          })
            .then((r) => r.json())
            .catch(() => null),
        ]);

        if (!active) return;

        if (!isUniversal) {
          if (!record) {
            setNotFound(true);
          } else {
            setUploadReq(record);
            setClientName(record.clientName || '');
            setClientEmail(record.clientEmail || '');
            setClientNotes(record.clientNotes || '');
            setExternalLink(record.externalLink || '');
          }
        }
        setDriveConfigured(Boolean(statusRes?.configured));
      } finally {
        if (active) setIsLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [token, isUniversal]);

  const addFilesToQueue = (fileList: FileList | File[]) => {
    const filesArr = Array.from(fileList || []);
    if (filesArr.length === 0) return;
    setSubmitError(null);
    setSubmittedDone(false);

    setQueue((prev) => {
      const next = [...prev];
      for (const f of filesArr) {
        const duplicate = next.some(
          (item) => item.file.name === f.name && item.file.size === f.size && item.status !== 'error'
        );
        if (!duplicate) {
          next.push({
            localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file: f,
            status: 'pending',
            progress: 0,
          });
        }
      }
      return next;
    });
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToQueue(e.dataTransfer.files);
    }
  };

  const handleRemoveQueued = (localId: string) => {
    if (isSubmitting) return;
    setQueue((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadReq || isSubmitting) return;

    const pendingItems = queue.filter((q) => q.status === 'pending' || q.status === 'error');
    const hasAnything =
      pendingItems.length > 0 ||
      clientNotes.trim().length > 0 ||
      externalLink.trim().length > 0;

    if (isUniversal && !clientName.trim() && !clientEmail.trim()) {
      setSubmitError('Podaj proszę swoje imię / nazwę firmy oraz adres e-mail, abyśmy mogli przypisać materiały do projektu.');
      return;
    }

    if (isUniversal && !clientEmail.trim()) {
      setSubmitError('Podaj proszę swój adres e-mail — na jego podstawie automatycznie utworzy się Twój folder projektowy.');
      return;
    }

    if (!hasAnything) {
      setSubmitError('Dodaj przynajmniej jeden plik, link lub wpisz krótkie wytyczne przed wysłaniem.');
      return;
    }

    if (pendingItems.length > 0 && driveConfigured === false) {
      setSubmitError(
        'Bezpośredni odbiór plików na Dysk Google wymaga jeszcze podpięcia w ustawieniach studia. Możesz tymczasowo wkleić link zewnętrzny (WeTransfer / Google Drive) poniżej.'
      );
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    let folderId = uploadReq.driveFolderId || '';
    let folderUrl = uploadReq.driveFolderUrl || '';
    let folderName = uploadReq.driveFolderName || '';
    let subfolders = uploadReq.driveSubfolders;
    const freshlyUploaded: ClientUploadedFile[] = [];
    let failedCount = 0;

    try {
      for (const item of pendingItems) {
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? { ...q, status: 'uploading', progress: 5, error: undefined }
              : q
          )
        );

        try {
          // 1. Ask Vercel -> Apps Script for a direct Google Drive resumable upload URL
          const initRes = await fetch('/api/drive-bridge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'init_upload',
              token: isUniversal ? UNIVERSAL_UPLOAD_TOKEN : uploadReq.token,
              submissionId,
              projectTitle: isUniversal ? projectTitleInput.trim() || undefined : uploadReq.projectTitle,
              clientName: clientName.trim() || undefined,
              clientEmail: clientEmail.trim() || undefined,
              fileName: item.file.name,
              mimeType: item.file.type || 'application/octet-stream',
              fileSize: item.file.size,
            }),
          });
          const initData = await initRes.json();

          if (!initRes.ok || !initData?.ok || !initData?.uploadUrl) {
            throw new Error(initData?.error || 'Nie udało się rozpocząć wysyłania do Google Drive.');
          }

          if (initData.folderId) folderId = initData.folderId;
          if (initData.folderUrl) folderUrl = initData.folderUrl;
          if (initData.folderName) folderName = initData.folderName;
          if (initData.subfolders) subfolders = initData.subfolders;

          let driveFileId: string | undefined;
          let driveFileUrl: string | undefined;

          try {
            // 2. Direct browser -> Google Drive upload with live progress bar (supports huge files!)
            const putRes = await uploadFileWithProgress(initData.uploadUrl, item.file, (pct) => {
              setQueue((prev) =>
                prev.map((q) => (q.localId === item.localId ? { ...q, progress: pct } : q))
              );
            });
            driveFileId = putRes.id;
            driveFileUrl =
              putRes.webViewLink ||
              (driveFileId ? `https://drive.google.com/file/d/${driveFileId}/view` : undefined);
          } catch (directErr: any) {
            // Automatic fallback for small files (<= 3 MB) through Apps Script if browser blocks direct PUT
            if (item.file.size <= 3 * 1024 * 1024) {
              const b64 = await fileToBase64(item.file);
              const fbRes = await fetch('/api/drive-bridge', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'upload_small',
                  token: isUniversal ? UNIVERSAL_UPLOAD_TOKEN : uploadReq.token,
                  submissionId,
                  projectTitle: isUniversal ? projectTitleInput.trim() || undefined : uploadReq.projectTitle,
                  clientName: clientName.trim() || undefined,
                  clientEmail: clientEmail.trim() || undefined,
                  fileName: item.file.name,
                  mimeType: item.file.type || 'application/octet-stream',
                  contentBase64: b64,
                }),
              });
              const fbData = await fbRes.json();
              if (!fbRes.ok || !fbData?.ok) {
                throw new Error(fbData?.error || directErr?.message || 'Błąd przesyłania pliku.');
              }
              driveFileId = fbData.fileId;
              driveFileUrl = fbData.fileUrl;
              if (fbData.folderId) folderId = fbData.folderId;
              if (fbData.folderUrl) folderUrl = fbData.folderUrl;
              if (fbData.subfolders) subfolders = fbData.subfolders;
            } else {
              throw directErr;
            }
          }

          const uploadedMeta: ClientUploadedFile = {
            id: item.localId,
            name: item.file.name,
            size: item.file.size,
            mimeType: item.file.type || 'application/octet-stream',
            driveFileId,
            driveFileUrl,
            uploadedAt: new Date().toISOString(),
          };
          freshlyUploaded.push(uploadedMeta);

          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? { ...q, status: 'done', progress: 100, uploadedMeta }
                : q
            )
          );
        } catch (fileErr: any) {
          failedCount++;
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    status: 'error',
                    error: fileErr?.message || 'Nie udało się wysłać pliku.',
                  }
                : q
            )
          );
        }
      }

      if (failedCount > 0 && freshlyUploaded.length === 0 && !clientNotes.trim() && !externalLink.trim()) {
        setSubmitError(
          'Nie udało się wysłać plików. Sprawdź połączenie z internetem i spróbuj ponownie (albo wklej link zewnętrzny).'
        );
        return;
      }

      // 3. Finalize: save WYTYCZNE-KLIENTA.txt on Drive, update Supabase, auto-create TaskHub task, email Jakub
      const finRes = await fetch('/api/drive-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'finalize',
          token: isUniversal ? UNIVERSAL_UPLOAD_TOKEN : uploadReq.token,
          submissionId,
          projectTitle: isUniversal ? projectTitleInput.trim() || undefined : uploadReq.projectTitle,
          clientName: clientName.trim() || undefined,
          clientEmail: clientEmail.trim() || undefined,
          clientNotes: clientNotes.trim(),
          externalLink: externalLink.trim(),
          driveFolderId: folderId || undefined,
          driveFolderUrl: folderUrl || undefined,
          driveFolderName: folderName || undefined,
          subfolders,
          uploadedFiles: freshlyUploaded,
        }),
      });
      const finData = await finRes.json();

      if (!finRes.ok || !finData?.ok) {
        throw new Error(finData?.error || 'Nie udało się zapisać potwierdzenia przekazania materiałów.');
      }

      if (finData.record) {
        setUploadReq(finData.record);
      }

      setLastSubmittedCount(freshlyUploaded.length);
      setQueue((prev) => prev.filter((q) => q.status === 'error'));

      if (failedCount === 0) {
        setSubmittedDone(true);
        confetti({
          particleCount: 80,
          spread: 75,
          origin: { y: 0.65 },
          colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
        });
      } else {
        setSubmitError(
          `Wysłano ${freshlyUploaded.length} plików, ale ${failedCount} nie udało się przesłać — możesz ponowić klikając „Wyślij”.`
        );
      }
    } catch (err: any) {
      setSubmitError(err?.message || 'Wystąpił błąd podczas wysyłania materiałów.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalQueuedBytes = queue.reduce((sum, item) => sum + item.file.size, 0);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0c0907] text-[#f5ede4] flex flex-col items-center justify-center p-6">
        <Loader2 className="w-8 h-8 text-[#d99b5a] animate-spin mb-3" />
        <p className="text-xs font-mono tracking-widest uppercase text-[#9e8f82]">
          Ładowanie strefy materiałów JC Studio...
        </p>
      </div>
    );
  }

  if (notFound || !uploadReq) {
    return (
      <div className="min-h-screen bg-[#0c0907] text-[#f5ede4] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-3xl bg-[#16110d] border border-[#2e231c] p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#e07a68]/15 border border-[#e07a68]/30 text-[#e07a68] flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-light text-[#f5ede4]">Link wygasł lub nie istnieje</h1>
          <p className="text-xs text-[#9e8f82] leading-relaxed">
            Ten prywatny link do przekazania materiałów został usunięty lub adres jest niepełny.
            Skontaktuj się z Jakubem (JC Studio), aby otrzymać nowy link.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0c0907] text-[#f5ede4] relative overflow-x-hidden">
      {/* Subtle ambient glow matching JC Studio portfolio & review */}
      <div
        className="pointer-events-none fixed inset-0 opacity-45"
        style={{
          background:
            'radial-gradient(circle at 15% 12%, rgba(126, 194, 154, 0.14), transparent 40%), radial-gradient(circle at 85% 80%, rgba(217, 155, 90, 0.12), transparent 42%)',
        }}
      />

      <div className="relative z-10 max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
        {/* Header */}
        <header className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#1a1410] border border-[#2e231c] flex items-center justify-center font-semibold tracking-tight text-[#f5ede4] shadow-lg">
                JC
              </div>
              <div>
                <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#7ec29a]">
                  JC STUDIO • STREFA MATERIAŁÓW
                </div>
                <div className="text-xs text-[#9e8f82]">Jakub Cieślik • Wizualizacje Architektoniczne</div>
              </div>
            </div>

            {uploadReq.files.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#7ec29a]/15 border border-[#7ec29a]/35 text-[#7ec29a] text-[11px] font-medium">
                <FolderCheck className="w-3.5 h-3.5" />
                <span>Przekazano: {uploadReq.files.length}</span>
              </span>
            )}
          </div>

          <div className="pt-2 space-y-2">
            <h1 className="text-2xl sm:text-3xl font-light text-[#f5ede4] tracking-tight">
              {uploadReq.projectTitle}
            </h1>
            {uploadReq.studioInstructions && (
              <p className="text-sm text-[#bfb2a5] leading-relaxed bg-[#15100c]/90 border border-[#2a2019] rounded-2xl px-4 py-3">
                {uploadReq.studioInstructions}
              </p>
            )}
          </div>
        </header>

        {/* Success Confirmation Banner */}
        {submittedDone && (
          <div className="rounded-3xl bg-[#122018] border border-[#7ec29a]/40 p-6 space-y-3 animate-in fade-in duration-300 shadow-2xl">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-[#7ec29a]/20 border border-[#7ec29a]/40 text-[#7ec29a] flex items-center justify-center flex-shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1 flex-1">
                <h2 className="text-base font-semibold text-[#f5ede4]">
                  Dziękujemy! Materiały zostały przekazane do JC Studio
                </h2>
                <p className="text-xs text-[#b7d6c3] leading-relaxed">
                  {lastSubmittedCount > 0
                    ? `Przesłano ${lastSubmittedCount} ${lastSubmittedCount === 1 ? 'plik' : 'plików'} bezpośrednio do folderu projektu. Jakub otrzymał już powiadomienie e-mail.`
                    : 'Twoje wytyczne zostały zapisane w folderze projektu, a Jakub otrzymał powiadomienie e-mail.'}
                </p>
                <p className="text-[11px] text-[#8ab89c] pt-1">
                  Jeśli chcesz dosłać kolejne pliki później — ten sam link pozostaje aktywny.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Main Upload Form */}
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => !isSubmitting && fileInputRef.current?.click()}
            className={`relative rounded-3xl border-2 border-dashed p-8 sm:p-10 text-center transition-all cursor-pointer select-none ${
              isDragging
                ? 'border-[#7ec29a] bg-[#7ec29a]/10 scale-[1.01]'
                : 'border-[#342820] bg-[#140f0c]/85 hover:border-[#d99b5a]/70 hover:bg-[#19130f]'
            } ${isSubmitting ? 'opacity-70 cursor-not-allowed' : ''}`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              disabled={isSubmitting}
              onChange={(e) => {
                if (e.target.files) addFilesToQueue(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <div className="w-14 h-14 rounded-2xl bg-[#1f1813] border border-[#382b20] text-[#d99b5a] flex items-center justify-center mx-auto mb-4 shadow-lg">
              <UploadCloud className="w-7 h-7" />
            </div>
            <p className="text-base font-medium text-[#f5ede4]">
              Przeciągnij i upuść pliki tutaj
            </p>
            <p className="text-xs text-[#9e8f82] mt-1.5">
              lub <span className="text-[#d99b5a] underline underline-offset-4">wybierz z dysku</span> • DWG, PDF, SKP, RVT, JPG, PNG, ZIP i inne
            </p>
            <p className="text-[11px] text-[#75685d] mt-3">
              Pliki trafiają bezpiecznie i bezpośrednio do prywatnego folderu projektu w JC Studio
            </p>
          </div>

          {/* Pending / Uploading File Queue */}
          {queue.length > 0 && (
            <div className="rounded-3xl bg-[#15100c] border border-[#2a2019] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-mono uppercase tracking-wider text-[#d99b5a]">
                  Wybrane pliki do wysłania ({queue.length} • {formatFileSize(totalQueuedBytes)})
                </div>
                {!isSubmitting && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs text-[#7ec29a] hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Dodaj więcej</span>
                  </button>
                )}
              </div>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {queue.map((item) => (
                  <div
                    key={item.localId}
                    className="rounded-2xl bg-[#1c1611] border border-[#2e231c] px-4 py-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {getFileIcon(item.file.name, item.file.type)}
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f5ede4] truncate">
                            {item.file.name}
                          </div>
                          <div className="text-[11px] text-[#8a7c70]">
                            {formatFileSize(item.file.size)}
                            {item.status === 'uploading' && ` • Wysyłanie ${item.progress}%`}
                            {item.status === 'done' && ' • Wysłano na Dysk Google'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-shrink-0">
                        {item.status === 'uploading' && (
                          <Loader2 className="w-4 h-4 text-[#d99b5a] animate-spin" />
                        )}
                        {item.status === 'done' && (
                          <CheckCircle2 className="w-4 h-4 text-[#7ec29a]" />
                        )}
                        {item.status === 'error' && (
                          <AlertCircle className="w-4 h-4 text-[#e07a68]" />
                        )}
                        {!isSubmitting && item.status !== 'done' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveQueued(item.localId)}
                            className="p-1.5 rounded-lg text-[#8a7c70] hover:text-[#e07a68] hover:bg-[#e07a68]/10 transition-colors"
                            title="Usuń z listy"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {(item.status === 'uploading' || item.status === 'done') && (
                      <div className="h-1.5 rounded-full bg-[#120d0a] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            item.status === 'done' ? 'bg-[#7ec29a]' : 'bg-[#d99b5a]'
                          }`}
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                    )}

                    {item.error && (
                      <p className="text-[11px] text-[#f19b8c]">{item.error}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Client Info & Notes */}
          <div className="rounded-3xl bg-[#15100c] border border-[#2a2019] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#9e8f82]">
              <Sparkles className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>{isUniversal ? 'Twoje dane i wytyczne do projektu' : 'Dodatkowe informacje (opcjonalne)'}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] text-[#9e8f82] mb-1.5">
                  Imię i nazwisko / Firma {isUniversal ? <span className="text-[#d99b5a]">*</span> : ''}
                </label>
                <input
                  type="text"
                  required={isUniversal}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="np. Jan Kowalski / Nazwa firmy"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0f0b09] border border-[#2e231c] focus:border-[#d99b5a] text-sm text-[#f5ede4] placeholder-[#5e5248] outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[#9e8f82] mb-1.5">
                  Twój adres e-mail {isUniversal ? <span className="text-[#d99b5a]">*</span> : ''}
                </label>
                <input
                  type="email"
                  required={isUniversal}
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="np. jan.kowalski@firma.pl"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0f0b09] border border-[#2e231c] focus:border-[#7ec29a] text-sm text-[#f5ede4] placeholder-[#5e5248] outline-none transition-colors"
                />
              </div>
            </div>

            {isUniversal && (
              <div>
                <label className="block text-[11px] text-[#9e8f82] mb-1.5">
                  Nazwa inwestycji / projektu (opcjonalnie)
                </label>
                <input
                  type="text"
                  value={projectTitleInput}
                  onChange={(e) => setProjectTitleInput(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="np. Osiedle Parkowe – 4 ujęcia zewnętrzne"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0f0b09] border border-[#2e231c] focus:border-[#d99b5a] text-sm text-[#f5ede4] placeholder-[#5e5248] outline-none transition-colors"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] text-[#9e8f82] mb-1.5 flex items-center gap-1">
                <Link2 className="w-3 h-3 text-[#7ec29a]" />
                <span>Link zewnętrzny (opcjonalnie — np. Google Drive / WeTransfer)</span>
              </label>
              <input
                type="url"
                value={externalLink}
                onChange={(e) => setExternalLink(e.target.value)}
                disabled={isSubmitting}
                placeholder="https://drive.google.com/... lub WeTransfer"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0f0b09] border border-[#2e231c] focus:border-[#7ec29a] text-sm text-[#f5ede4] placeholder-[#5e5248] outline-none transition-colors"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#9e8f82] mb-1.5">
                Wytyczne / uwagi do projektu (np. kolorystyka elewacji, okien, preferowane kadry, termin)
              </label>
              <textarea
                rows={4}
                value={clientNotes}
                onChange={(e) => setClientNotes(e.target.value)}
                disabled={isSubmitting}
                placeholder="Wpisz tu ewentualne wytyczne materiałowe lub komentarze do przesyłanych plików..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0f0b09] border border-[#2e231c] focus:border-[#d99b5a] text-sm text-[#f5ede4] placeholder-[#5e5248] outline-none transition-colors resize-y"
              />
            </div>
          </div>

          {submitError && (
            <div className="rounded-2xl bg-[#2a1613] border border-[#e07a68]/40 px-4 py-3 text-xs text-[#f4b0a4] flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-[#e07a68] flex-shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Submit CTA */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <p className="text-[11px] text-[#8a7c70]">
              Po wysłaniu Jakub otrzyma natychmiastowe powiadomienie z dostępem do Twoich plików.
            </p>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-7 py-3.5 rounded-full bg-[#7ec29a] hover:bg-[#93d4ae] disabled:opacity-60 text-[#100c09] font-semibold text-sm shadow-xl flex items-center justify-center gap-2 transition-all active:scale-95 whitespace-nowrap"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Wysyłanie materiałów...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Wyślij materiały do studia</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Already Uploaded Files History */}
        {uploadReq.files.length > 0 && (
          <section className="rounded-3xl bg-[#130e0b] border border-[#261d17] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-mono uppercase tracking-wider text-[#7ec29a]">
                Wcześniej przekazane pliki w tym projekcie ({uploadReq.files.length})
              </h3>
              <span className="text-[11px] text-[#8a7c70]">
                {formatFileSize(uploadReq.files.reduce((s, f) => s + (f.size || 0), 0))}
              </span>
            </div>
            <div className="divide-y divide-[#221a14]">
              {uploadReq.files.map((f) => (
                <div key={f.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {getFileIcon(f.name, f.mimeType)}
                    <span className="text-[#e7ddd3] truncate">{f.name}</span>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0 text-[11px] text-[#8a7c70]">
                    <span>{formatFileSize(f.size)}</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#7ec29a]" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <footer className="pt-4 text-center text-[11px] text-[#6d6055]">
          JC Studio • Prywatna strefa przekazywania plików projektowych
        </footer>
      </div>
    </div>
  );
};
