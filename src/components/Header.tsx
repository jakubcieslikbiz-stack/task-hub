import React from 'react';
import type { ViewMode } from '../types';
import { usePrivacyMode } from '../context/PrivacyContext';
import {
  Eye,
  EyeOff,
} from 'lucide-react';

interface HeaderProps {
  currentView: ViewMode;
  onViewChange?: (view: ViewMode) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onOpenNewTaskModal?: () => void;
  onOpenAiModal?: () => void;
  onOpenPhoneModal?: () => void;
  completedTodayCount?: number;
  totalTodayCount?: number;
  todayCount?: number;
  totalCount?: number;
  monthlyRevenue?: number;
}

const VIEW_TITLES: Record<ViewMode, { title: string; subtitle: string; short: string }> = {
  today: { title: 'Zlecenia & Projekty', subtitle: 'Podsumowanie miesiąca oraz wszystkie zlecenia i wyceny JC Studio', short: 'Zlecenia' },
  all: { title: 'Zlecenia & Projekty', subtitle: 'Podsumowanie miesiąca oraz wszystkie zlecenia i wyceny JC Studio', short: 'Zlecenia' },
  personal: { title: 'Moje Sprawy & Opłaty', subtitle: 'Stałe rachunki comiesięczne (czynsz, prąd, ZUS) oraz prywatne plany, wizyty i karteczki', short: 'Moje Sprawy' },
  reminders: { title: 'Harmonogram Powiadomień', subtitle: 'Przeglądaj, testuj i planuj nadchodzące powiadomienia e-mail do zleceń i spraw osobistych', short: 'Harmonogram' },
  timeline: { title: 'Timeline tygodnia', subtitle: 'Wizualny harmonogram Gantta na poszczególne dni', short: 'Schedule' },
  finances: { title: 'Finanse & Kredyt', subtitle: 'Rozliczenia zleceń, wykres przychodów, faktury inFakt oraz kredyt hipoteczny', short: 'Finanse' },
  clients: { title: 'Baza Klientów', subtitle: 'Historia współpracy, faktury inFakt, zadania, linki projektowe i należności', short: 'Klienci' },
  mortgage: { title: 'Finanse & Kredyt', subtitle: 'Kalkulator nadpłat, historia rat i inteligentne planowanie redukcji kapitału', short: 'Finanse' },
  portfolio_manager: { title: 'Zarządzaj Portfolio Klienta', subtitle: 'Dodawaj projekty i udostępniaj link do dedykowanej wizytówki JC Studio', short: 'Portfolio' },
  settings: { title: 'Ustawienia & Bezpieczeństwo', subtitle: 'Hasło dostępu, klucz OpenAI API, synchronizacja chmury i kopie zapasowe', short: 'Ustawienia' },
};

export const Header: React.FC<HeaderProps> = ({
  currentView,
  searchQuery: _searchQuery,
  onSearchChange: _onSearchChange,
}) => {
  const { title, short } = VIEW_TITLES[currentView];
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();

  return (
    <header className="space-y-4 mb-5">
      {/* Main Title & Editorial Header Area */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div>
          <span className="text-[11px] font-mono tracking-[0.2em] uppercase text-[#9e8f82] block mb-1">
            Welcome back, Jakub • {short}
          </span>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-light text-[#f5ede4] tracking-tight">
              {title}
            </h1>
          </div>
        </div>

        {/* Action Controls: Privacy Mode Button (Desktop only - on mobile lives in floating dock) */}
        <div className="hidden md:flex items-center gap-2 self-start sm:self-end">
          <button
            type="button"
            onClick={togglePrivacyMode}
            title={
              isPrivacyMode
                ? 'Wyłącz tryb prywatności (pokaż kwoty) [Alt+P]'
                : 'Włącz tryb prywatności (zamazuje kwoty i wrażliwe dane jak w banku) [Alt+P]'
            }
            className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-mono transition-all active:scale-95 shadow-md border ${
              isPrivacyMode
                ? 'bg-[#2a1e16] text-[#f1c38e] border-[#d99b5a]/50 ring-1 ring-[#d99b5a]/30'
                : 'bg-[#18120e] hover:bg-[#221812] text-[#9e8f82] hover:text-[#f5ede4] border-[#2e231c]'
            }`}
          >
            {isPrivacyMode ? (
              <>
                <EyeOff className="w-3.5 h-3.5 text-[#d99b5a]" />
                <span className="font-semibold text-[#f1c38e]">Kwoty ukryte</span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#d99b5a] animate-pulse" />
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5 text-[#9e8f82]" />
                <span className="hidden xs:inline">Tryb prywatności</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
