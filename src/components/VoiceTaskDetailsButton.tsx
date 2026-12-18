import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '../types';
import { parseVoiceTaskDetails } from '../lib/voiceTaskParser';
import {
  Mic,
  MicOff,
  Loader2,
  Check,
  X,
  Send,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface VoiceTaskDetailsButtonProps {
  task: Task;
  apiKey?: string;
  onApplyDetails: (
    taskId: string,
    updates: { price?: number; startDate?: string; dueDate?: string; needsDetails?: boolean }
  ) => void;
  compact?: boolean;
}

export const VoiceTaskDetailsButton: React.FC<VoiceTaskDetailsButtonProps> = ({
  task,
  apiKey,
  onApplyDetails,
  compact = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successSummary, setSuccessSummary] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);

  const stopListening = () => {
    try {
      recognitionRef.current?.stop?.();
    } catch {}
    setIsListening(false);
  };

  const processPhrase = async (phrase: string) => {
    const clean = phrase.trim();
    if (!clean) return;
    setIsParsing(true);
    setErrorMsg(null);

    try {
      const parsed = await parseVoiceTaskDetails(clean, apiKey);
      const hasAny =
        parsed.price !== undefined ||
        parsed.startDate !== undefined ||
        parsed.dueDate !== undefined;

      if (!hasAny) {
        setErrorMsg(
          'Nie rozpoznałem ceny ani terminu. Spróbuj np. „cena to 1500 zł, od jutra do 28 grudnia”.'
        );
        return;
      }

      const updates: {
        price?: number;
        startDate?: string;
        dueDate?: string;
        needsDetails?: boolean;
      } = {
        needsDetails: false,
      };
      if (parsed.price !== undefined) updates.price = parsed.price;
      if (parsed.startDate !== undefined) updates.startDate = parsed.startDate;
      if (parsed.dueDate !== undefined) updates.dueDate = parsed.dueDate;

      onApplyDetails(task.id, updates);

      const parts: string[] = [];
      if (parsed.price !== undefined) {
        parts.push(`${parsed.price.toLocaleString('pl-PL')} zł`);
      }
      if (parsed.startDate && parsed.dueDate) {
        parts.push(`${parsed.startDate} → ${parsed.dueDate}`);
      } else if (parsed.dueDate) {
        parts.push(`termin: ${parsed.dueDate}`);
      } else if (parsed.startDate) {
        parts.push(`start: ${parsed.startDate}`);
      }

      setSuccessSummary(parts.join(' • '));
      confetti({
        particleCount: 45,
        spread: 60,
        origin: { y: 0.65 },
        colors: ['#7ec29a', '#d99b5a', '#f5ede4'],
      });

      setTimeout(() => {
        setIsOpen(false);
        setSuccessSummary(null);
        setTranscript('');
      }, 1150);
    } finally {
      setIsParsing(false);
    }
  };

  const startListening = () => {
    setErrorMsg(null);
    setSuccessSummary(null);

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setErrorMsg('Twoja przeglądarka nie obsługuje dyktowania głosowego — wpisz krótko poniżej.');
      return;
    }

    try {
      stopListening();
      const recognition = new SpeechRecognition();
      recognition.lang = 'pl-PL';
      recognition.continuous = false;
      recognition.interimResults = true;

      let finalTranscript = '';

      recognition.onstart = () => setIsListening(true);
      recognition.onresult = (event: any) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalTranscript += piece;
          } else {
            interim += piece;
          }
        }
        setTranscript((finalTranscript || interim).trim());
      };
      recognition.onerror = (ev: any) => {
        setIsListening(false);
        if (ev?.error === 'not-allowed') {
          setErrorMsg('Brak dostępu do mikrofonu — zezwól w przeglądarce lub wpisz poniżej.');
        } else if (ev?.error !== 'aborted') {
          setErrorMsg('Nie udało się rozpoznać głosu — kliknij mikrofon jeszcze raz lub wpisz tekst.');
        }
      };
      recognition.onend = () => {
        setIsListening(false);
        if (finalTranscript.trim()) {
          void processPhrase(finalTranscript.trim());
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      setErrorMsg('Nie udało się uruchomić mikrofonu — wpisz cenę i termin poniżej.');
    }
  };

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop?.();
      } catch {}
    };
  }, []);

  const handleOpenAndListen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setTranscript('');
    setErrorMsg(null);
    setSuccessSummary(null);
    setIsOpen(true);
    setTimeout(() => startListening(), 120);
  };

  const handleClose = () => {
    stopListening();
    setIsOpen(false);
  };

  return (
    <>
      <div
        className="inline-flex items-center gap-1"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={handleOpenAndListen}
          className={`inline-flex items-center gap-1.5 rounded-full border border-[#d99b5a]/55 bg-[#d99b5a]/15 hover:bg-[#d99b5a]/25 text-[#f7ce9a] font-medium transition-all active:scale-95 ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
          }`}
          title="Zadanie z materiałów klienta — kliknij, aby podyktować głosowo cenę i termin"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#d99b5a] animate-pulse" />
          <span>Do uzupełnienia</span>
          <Mic className="w-3 h-3 text-[#d99b5a]" />
        </button>
      </div>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) handleClose();
            }}
            className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
          >
            <div className="w-full max-w-md rounded-3xl bg-[#18120e] border border-[#3a2b20] shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a2019]">
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-[#d99b5a] flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3" />
                    <span>Uzupełnij zlecenie głosowo</span>
                  </div>
                  <h4 className="text-sm font-medium text-[#f5ede4] truncate mt-0.5">
                    {task.title}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  className="p-1.5 rounded-xl text-[#9e8f82] hover:text-[#f5ede4] hover:bg-[#261d17]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {/* Big tactile mic button */}
                <div className="flex flex-col items-center text-center gap-3 py-2">
                  <button
                    type="button"
                    disabled={isParsing}
                    onClick={() => (isListening ? stopListening() : startListening())}
                    className={`w-16 h-16 rounded-full flex items-center justify-center transition-all shadow-xl active:scale-95 ${
                      isListening
                        ? 'bg-[#e07a68] text-white ring-4 ring-[#e07a68]/30 animate-pulse'
                        : isParsing
                        ? 'bg-[#2a1f18] text-[#d99b5a]'
                        : 'bg-[#d99b5a] hover:bg-[#e5aa6c] text-[#120e0a]'
                    }`}
                    title={isListening ? 'Zatrzymaj nagrywanie' : 'Kliknij i mów'}
                  >
                    {isParsing ? (
                      <Loader2 className="w-7 h-7 animate-spin" />
                    ) : isListening ? (
                      <MicOff className="w-7 h-7" />
                    ) : (
                      <Mic className="w-7 h-7" />
                    )}
                  </button>

                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#f5ede4]">
                      {isParsing
                        ? 'Rozpoznaję cenę i termin...'
                        : isListening
                        ? 'Słucham — powiedz cenę i termin...'
                        : 'Kliknij mikrofon lub wpisz poniżej'}
                    </div>
                    <p className="text-[11px] text-[#8a7c70]">
                      Np. <span className="text-[#c4b5a5]">„cena to 2500 zł, od jutra do 28 grudnia”</span>
                    </p>
                  </div>
                </div>

                {/* Live transcript / text fallback */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    stopListening();
                    void processPhrase(transcript);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                    disabled={isParsing}
                    placeholder="np. cena 1000 zł, od 19.12 do 28.12..."
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#100c09] border border-[#2e231c] focus:border-[#d99b5a] text-xs text-[#f5ede4] placeholder-[#5e5248] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isParsing || !transcript.trim()}
                    className="px-3.5 py-2.5 rounded-xl bg-[#7ec29a] hover:bg-[#93d4ae] disabled:opacity-40 text-[#100c09] text-xs font-semibold flex items-center gap-1 active:scale-95"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Zapisz</span>
                  </button>
                </form>

                {errorMsg && (
                  <div className="rounded-xl bg-[#2a1613] border border-[#e07a68]/40 px-3 py-2 text-[11px] text-[#f4b0a4] flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-[#e07a68] shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {successSummary && (
                  <div className="rounded-xl bg-[#122018] border border-[#7ec29a]/40 px-3.5 py-2.5 text-xs text-[#7ec29a] flex items-center gap-2 font-medium">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>Zapisano: {successSummary}</span>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
