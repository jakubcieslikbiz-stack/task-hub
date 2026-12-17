import React, { useState, useEffect } from 'react';
import type { PortfolioProject } from '../types';
import { JCStudioLogo } from './brand/JCStudioLogo';
import {
  Mail,
  Phone,
  Copy,
  Check,
  X,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileText,
  Plane,
  Flag,
  Palette,
  Camera,
} from 'lucide-react';

interface PublicPortfolioViewProps {
  projects: PortfolioProject[];
}

export const PublicPortfolioView: React.FC<PublicPortfolioViewProps> = ({ projects }) => {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  const lightboxProject =
    lightboxIndex !== null && lightboxIndex >= 0 && lightboxIndex < projects.length
      ? projects[lightboxIndex]
      : null;

  useEffect(() => {
    if (lightboxIndex === null || projects.length === 0) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && projects.length > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % projects.length));
      } else if (e.key === 'ArrowLeft' && projects.length > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev - 1 + projects.length) % projects.length));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightboxIndex, projects.length]);

  const myEmail = 'jc.visualization.studio@gmail.com';
  const myPhone = '+48 600 113 078';
  const myPhoneRaw = '+48600113078';

  const services = [
    {
      icon: Camera,
      num: '01',
      title: 'Wizualizacje 3D Architektury & Wnętrz',
      desc: 'Fotorealistyczne renderingi 4K budynków, osiedli mieszkaniowych i apartamentów. Kalibracja naturalnego światła słonecznego i nastrojowych kadrów wieczornych.',
      tag: '4K Ultra HD',
    },
    {
      icon: Compass,
      num: '02',
      title: 'Rzuty 3D Kondygnacji i Mieszkań',
      desc: 'Trójwymiarowe rzuty aksonometryczne z pełnym umeblowaniem, materiałami posadzek i oświetleniem. Pomagają nabywcy natychmiast poczuć potencjał przestrzeni.',
      tag: 'Rzuty Akso & Top',
    },
    {
      icon: FileText,
      num: '03',
      title: 'Karty Lokali dla Deweloperów',
      desc: 'Profesjonalne karty katalogowe mieszkań i lokali usługowych w PDF oraz do druku dla biur sprzedaży. Zawierają rzut, wizualizację, tabelę metraży i układ stron.',
      tag: 'PDF & Druk',
    },
    {
      icon: Plane,
      num: '04',
      title: 'Ujęcia z Lotu Ptaka (Dron & Aerial)',
      desc: 'Wielkoskalowe panoramy i fotomontaż bryły architektonicznej 3D w realne zdjęcia lotnicze z drona. Prezentacja układu osiedla, zieleni oraz infrastruktury.',
      tag: 'Fotomontaż z Drona',
    },
    {
      icon: Flag,
      num: '05',
      title: 'Banery Inwestycji & Billboardy',
      desc: 'Kompleksowe projekty graficzne do druku wielkoformatowego: banery na ogrodzenia placu budowy, siatki mesh, nośniki przydrożne i tablice informacyjne.',
      tag: 'Druk Wielkoformatowy',
    },
    {
      icon: Palette,
      num: '06',
      title: 'Logo & Identyfikacja Wizualna',
      desc: 'Kompleksowe projektowanie logo i spójnej identyfikacji wizualnej dla firm oraz inwestycji: księga znaku, paleta barw, typografia, wizytówki, stopki e-mail, szablony ofert i materiały do sieci.',
      tag: 'Logo & Księga Znaku',
    },
  ];

  const handleCopyEmail = () => {
    navigator.clipboard.writeText(myEmail);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2500);
  };

  const handleCopyPhone = () => {
    navigator.clipboard.writeText(myPhone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2500);
  };

  const ambientOrbs: {
    top: string;
    left?: string;
    right?: string;
    size: number;
    color: 'sage' | 'terracotta';
    intensity: number;
  }[] = [
    // Hero
    { top: '-120px', left: '12%', size: 620, color: 'sage', intensity: 0.24 },
    { top: '20px', right: '8%', size: 680, color: 'terracotta', intensity: 0.22 },
    // Zakres prac
    { top: '18%', right: '-6%', size: 760, color: 'terracotta', intensity: 0.22 },
    { top: '26%', left: '-4%', size: 540, color: 'sage', intensity: 0.21 },
    // Realizacje
    { top: '40%', left: '6%', size: 700, color: 'sage', intensity: 0.22 },
    { top: '51%', right: '-4%', size: 800, color: 'terracotta', intensity: 0.22 },
    { top: '62%', left: '0%', size: 580, color: 'terracotta', intensity: 0.20 },
    // Workflow
    { top: '73%', right: '8%', size: 680, color: 'sage', intensity: 0.22 },
    // Kontakt
    { top: '85%', left: '10%', size: 640, color: 'sage', intensity: 0.22 },
    { top: '88%', right: '6%', size: 720, color: 'terracotta', intensity: 0.22 },
  ];

  return (
    <div className="relative min-h-screen bg-black text-neutral-100 font-sans selection:bg-neutral-800 selection:text-white antialiased overflow-x-hidden">
      {/* Continuous full-page smooth radial-gradient ambient orbs + micro-dither grain (eliminates 8-bit color banding) */}
      <div className="pointer-events-none select-none absolute inset-0 overflow-hidden z-0">
        {ambientOrbs.map((orb, idx) => {
          const rgb = orb.color === 'sage' ? '140, 161, 104' : '150, 78, 78';
          const a1 = orb.intensity;
          const a2 = +(orb.intensity * 0.52).toFixed(3);
          const a3 = +(orb.intensity * 0.18).toFixed(3);
          const a4 = +(orb.intensity * 0.05).toFixed(3);
          return (
            <div
              key={idx}
              style={{
                position: 'absolute',
                top: orb.top,
                left: orb.left,
                right: orb.right,
                width: `${orb.size}px`,
                height: `${orb.size}px`,
                background: `radial-gradient(circle closest-side, rgba(${rgb}, ${a1}) 0%, rgba(${rgb}, ${a2}) 32%, rgba(${rgb}, ${a3}) 60%, rgba(${rgb}, ${a4}) 82%, rgba(${rgb}, 0) 100%)`,
                transform: 'translateZ(0)',
              }}
            />
          );
        })}

        {/* Ultra-fine film-grain dither layer so dark gradients have zero visible rings/layers */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.045] mix-blend-soft-light" aria-hidden="true">
          <filter id="portfolio-dither-noise">
            <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="2" stitchTiles="stitch" />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#portfolio-dither-noise)" />
        </svg>
      </div>

      {/* Editorial Minimalist Navigation Header */}
      <header className="sticky top-0 z-40 bg-black/80 backdrop-blur-md border-b border-neutral-900/90 px-6 sm:px-12 py-4 transition-all">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <a href="/portfolio" className="group flex items-center">
            <div>
              <span className="block text-xs font-semibold tracking-[0.22em] uppercase text-white group-hover:text-neutral-300 transition-colors">
                JC Studio • Jakub Cieślik
              </span>
              <span className="block text-[10px] tracking-[0.18em] uppercase text-neutral-500 font-normal mt-0.5">
                Architectural CGI & Marketing Inwestycji
              </span>
            </div>
          </a>

          {/* Center Navigation Anchors */}
          <nav className="hidden md:flex items-center gap-6 text-[11px] font-mono tracking-widest uppercase text-neutral-400">
            <a href="#projekty" className="hover:text-white transition-colors">Realizacje</a>
            <a href="#uslugi" className="hover:text-white transition-colors">Zakres prac</a>
            <a href="#kontakt" className="hover:text-white transition-colors">Kontakt</a>
          </nav>

          <div className="flex items-center gap-3">
            {/* Phone direct call */}
            <a
              href={`tel:${myPhoneRaw}`}
              title="Zadzwoń bezpośrednio"
              className="hidden lg:inline-flex items-center gap-2 px-3.5 py-2 rounded-full border border-neutral-800 hover:border-neutral-700 bg-neutral-950 text-neutral-400 hover:text-neutral-200 text-[11px] font-mono tracking-tight transition-all"
            >
              <Phone className="w-3.5 h-3.5 text-neutral-400" />
              <span>{myPhone}</span>
            </a>

            {/* Email quick copy */}
            <button
              onClick={handleCopyEmail}
              title="Kopiuj adres e-mail"
              className="hidden md:inline-flex items-center gap-2 px-3.5 py-2 rounded-full border border-neutral-800 hover:border-neutral-700 bg-neutral-950 text-neutral-400 hover:text-neutral-200 text-[11px] font-mono tracking-tight transition-all"
            >
              {copiedEmail ? (
                <>
                  <Check className="w-3.5 h-3.5 text-neutral-200" />
                  <span className="text-white">Skopiowano</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-neutral-500" />
                  <span>{myEmail}</span>
                </>
              )}
            </button>

            <a
              href={`mailto:${myEmail}?subject=Zapytanie o wycenę wizualizacji i materiałów marketingowych`}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white hover:bg-neutral-200 text-black text-xs font-medium tracking-wide uppercase transition-all duration-200 active:scale-95 shadow-sm"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Współpraca</span>
            </a>
          </div>
        </div>
      </header>

      {/* Hero Section — Minimalist Editorial Typography with Atmospheric Brand Lighting */}
      <section className="relative z-10 overflow-hidden px-6 sm:px-12 pt-20 pb-20 sm:pt-28 sm:pb-28 border-b border-neutral-900/80">
        {/* Mobile-only deeply darkened architectural render backdrop */}
        <div className="pointer-events-none absolute inset-0 md:hidden z-0">
          <img
            src="/portfolio/jc-01.webp"
            alt=""
            aria-hidden="true"
            className="w-full h-full object-cover object-[58%_45%] opacity-[0.26] brightness-[0.6] saturate-[0.75] scale-[1.03]"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, rgba(7,6,5,0.82) 0%, rgba(7,6,5,0.48) 38%, rgba(7,6,5,0.72) 74%, rgba(7,6,5,0.98) 100%)',
            }}
          />
        </div>

        <div className="max-w-7xl mx-auto relative z-10 flex flex-col lg:flex-row lg:items-center gap-10 lg:gap-16">
          {/* Large frameless brand logo on the left */}
          <div className="shrink-0 flex items-center justify-start lg:justify-center">
            <JCStudioLogo
              variant="dark"
              withGlow
              animated
              size="custom"
              className="w-36 sm:w-44 lg:w-60 xl:w-72 h-auto"
            />
          </div>

          {/* Right editorial copy */}
          <div className="flex-1 min-w-0 space-y-8">
            <div className="hidden md:flex items-center gap-3">
              <div className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full border border-neutral-800 bg-neutral-950/80 text-neutral-300 text-[10px] tracking-[0.25em] uppercase font-mono shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-[#8CA168] animate-pulse" />
                Wizualizacje 3D & Kompleksowy Marketing Deweloperski
              </div>
              <span className="hidden sm:inline-block text-[10px] font-mono text-neutral-500 tracking-widest uppercase">
                Standaryzacja Brand & CGI
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl md:text-[2.15rem] lg:text-[1.8rem] xl:text-[2.3rem] md:whitespace-nowrap font-light tracking-tight text-neutral-100 leading-[1.15]">
              Światło, materiał i forma{' '}
              <span className="font-serif italic font-normal text-neutral-400">
                przeniesione w kadr.
              </span>
            </h1>

            {/* Minimalist Specs & Services Strip */}
            <div className="flex flex-wrap items-center gap-y-3 gap-x-7 text-[11px] text-neutral-500 font-mono tracking-widest uppercase border-t border-neutral-900/80 pt-6">
              <span className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#8CA168]" />
                Wizualizacje 4K & Wnętrza
              </span>
              <span className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#8CA168]" />
                Rzuty 3D & Karty Lokali
              </span>
              <span className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#864C4C]" />
                Lot Ptaka (Dron)
              </span>
              <span className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#d99b5a]" />
                Banery Inwestycji & Branding
              </span>
              <span className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-neutral-600" />
                Wrocław & Remote
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Services Breakdown / Scope of Work */}
      <section id="uslugi" className="relative z-10 border-b border-neutral-900/80 bg-neutral-950/35 py-20 sm:py-24 px-6 sm:px-12">
        <div className="max-w-7xl mx-auto space-y-12">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-2">
              <span className="text-[10px] font-mono tracking-[0.25em] uppercase text-neutral-500 block">
                Pełen Zakres Usług
              </span>
              <h2 className="text-2xl sm:text-3xl font-light text-white tracking-tight">
                Kompleksowa obsługa marketingu inwestycji
              </h2>
            </div>
            <p className="text-xs text-neutral-500 font-light max-w-md">
              Wszystkie materiały sprzedażowe w jednym miejscu – spójne stylistycznie i przygotowane pod klucz do druku oraz na www.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {services.map((srv) => {
              const Icon = srv.icon;
              return (
                <div
                  key={srv.num}
                  className="group p-7 rounded-lg bg-neutral-950/80 border border-neutral-900 hover:border-neutral-700 transition-all duration-300 flex flex-col justify-between space-y-5"
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono text-neutral-500 tracking-wider">
                        {srv.num}
                      </span>
                      <div className="w-8 h-8 rounded-full border border-neutral-800 bg-black flex items-center justify-center text-neutral-400 group-hover:text-white group-hover:border-neutral-600 transition-colors">
                        <Icon className="w-4 h-4" />
                      </div>
                    </div>

                    <h3 className="text-base font-medium text-neutral-100 group-hover:text-white transition-colors">
                      {srv.title}
                    </h3>

                    <p className="text-xs text-neutral-400 font-light leading-relaxed">
                      {srv.desc}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-neutral-900/80 flex items-center justify-between text-[10px] font-mono text-neutral-500 uppercase tracking-wider">
                    <span>Standard Studio</span>
                    <span className="px-2 py-0.5 rounded-sm bg-neutral-900 text-neutral-300 border border-neutral-800">
                      {srv.tag}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Main Showcase Section — Unified Mixed Editorial Gallery */}
      <main id="projekty" className="relative z-10 max-w-7xl mx-auto px-6 sm:px-12 py-16 sm:py-24 space-y-10">
        {/* Clean Gallery Header (no category tabs) */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-neutral-900 pb-6">
          <div className="space-y-2">
            <span className="text-[10px] font-mono tracking-[0.25em] uppercase text-neutral-500 block">
              Wybrane realizacje
            </span>
            <h2 className="text-2xl sm:text-3xl font-light text-white tracking-tight">
              Galeria wizualizacji
            </h2>
          </div>

          {projects.length > 0 && (
            <div className="text-[11px] font-mono text-neutral-500 tracking-wider uppercase">
              {projects.length}{' '}
              {projects.length === 1 ? 'ujęcie' : projects.length < 5 ? 'ujęcia' : 'ujęć'}
            </div>
          )}
        </div>

        {/* Unified Large Full-Bleed Visual Gallery (natural aspect ratio, zero text clutter) */}
        {projects.length === 0 ? (
          <div className="py-20 text-center border border-dashed border-neutral-900 rounded-xl bg-neutral-950/40">
            <p className="text-sm font-light text-neutral-400">
              Galeria realizacji jest w trakcie aktualizacji.
            </p>
          </div>
        ) : (
          <div className="columns-1 md:columns-2 gap-6 lg:gap-8">
            {projects.map((project, index) => {
              const isTransparentCutout = Boolean(project.transparent || project.category === 'floorplans');
              return (
                <article
                  key={project.id}
                  onClick={() => setLightboxIndex(index)}
                  className="group cursor-pointer break-inside-avoid mb-6 lg:mb-8"
                >
                  <div
                    className={
                      isTransparentCutout
                        ? 'relative overflow-visible py-2 transition-transform duration-500'
                        : 'relative overflow-hidden rounded-lg bg-neutral-950 border border-neutral-900/90 group-hover:border-neutral-700 transition-colors duration-500'
                    }
                  >
                    <img
                      src={project.imageUrl}
                      alt={project.title}
                      loading="lazy"
                      decoding="async"
                      className={
                        isTransparentCutout
                          ? 'w-full h-auto block drop-shadow-[0_22px_38px_rgba(0,0,0,0.55)] group-hover:scale-[1.03] transition-transform duration-700 ease-out'
                          : 'w-full h-auto block group-hover:scale-[1.025] transition-transform duration-700 ease-out'
                      }
                    />

                    {/* Subtle hover vignette (only for framed rectangular renders) */}
                    {!isTransparentCutout && (
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
                    )}
                    <div className="pointer-events-none absolute bottom-3.5 right-3.5 w-9 h-9 rounded-full bg-black/75 border border-white/15 text-neutral-200 flex items-center justify-center opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all duration-300 backdrop-blur-md">
                      <Maximize2 className="w-4 h-4" />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Collaboration Workflow — Architectural Process */}
      <section className="relative z-10 border-t border-neutral-900/80 bg-neutral-950/40 py-20 sm:py-28 px-6 sm:px-12">
        <div className="max-w-5xl mx-auto space-y-14">
          <div className="space-y-3">
            <span className="text-[10px] font-mono tracking-[0.25em] uppercase text-neutral-500 block">
              Workflow & Metodologia
            </span>
            <h2 className="text-2xl sm:text-3xl font-light text-white tracking-tight">
              Precyzyjny proces od modelu do fotorealizmu
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-4 border-l border-neutral-800 pl-6">
              <span className="text-xs font-mono text-neutral-500 tracking-widest block">
                01 / KADROWANIE & BRYŁA
              </span>
              <h3 className="text-base font-medium text-neutral-100">
                Geometria & Ujęcia próbne
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed font-light">
                Import modeli 3D lub rzutów CAD/PDF. Dobór optymalnych ogniskowych obiektywów, perspektywy i wstępnych ujęć typu White/Clay do akceptacji kompozycji.
              </p>
            </div>

            <div className="space-y-4 border-l border-neutral-800 pl-6">
              <span className="text-xs font-mono text-neutral-500 tracking-widest block">
                02 / MATERIAŁ & ŚWIATŁO
              </span>
              <h3 className="text-base font-medium text-neutral-100">
                Fizyczna poprawność detali
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed font-light">
                Odwzorowanie realnych faktur drewna, kamienia, tkanin i metali. Kalibracja naturalnego światła słonecznego oraz autorskiego oświetlenia sztucznego.
              </p>
            </div>

            <div className="space-y-4 border-l border-neutral-800 pl-6">
              <span className="text-xs font-mono text-neutral-500 tracking-widest block">
                03 / POSTPRODUKCJA & DRUK
              </span>
              <h3 className="text-base font-medium text-neutral-100">
                Finał 4K i 2 tury uwag w cenie
              </h3>
              <p className="text-xs text-neutral-400 leading-relaxed font-light">
                Końcowy rendering w rozdzielczości 4K Ultra HD z zaawansowanym gradingiem barwnym lub pliki do druku wielkoformatowego. 2 serie poprawek w cenie.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Minimalist Contact Section */}
      <section className="relative z-10 py-24 sm:py-32 px-6 sm:px-12 border-t border-neutral-900/80 bg-black/30">
        <div className="max-w-4xl mx-auto text-center space-y-8">
          <span className="text-[10px] font-mono tracking-[0.25em] uppercase text-neutral-500 block">
            Kontakt & Zapytania ofertowe
          </span>

          <h2 className="text-3xl sm:text-5xl font-light text-white tracking-tight">
            Porozmawiajmy o Twojej inwestycji.
          </h2>

          <p className="text-sm sm:text-base text-neutral-400 max-w-xl mx-auto font-light leading-relaxed">
            Potrzebujesz fotorealistycznych wizualizacji, rzutów 3D, kart lokali, ujęć z drona czy banerów i logo na budowę? Prześlij materiały lub zadzwoń bezpośrednio – bezpłatną wycenę przygotuję w kilka godzin.
          </p>

          <div className="pt-4 flex flex-col sm:flex-row items-center justify-center gap-3.5">
            {/* Primary Email Button */}
            <a
              href={`mailto:${myEmail}?subject=Zapytanie ofertowe - wizualizacje i marketing 3D`}
              className="w-full sm:w-auto px-7 py-3.5 rounded-full bg-white hover:bg-neutral-200 text-black font-medium text-xs tracking-wider uppercase transition-all duration-200 active:scale-95 shadow-md flex items-center justify-center gap-2"
            >
              <Mail className="w-4 h-4" />
              <span>Napisz e-mail</span>
            </a>

            {/* Direct Phone Call Button */}
            <a
              href={`tel:${myPhoneRaw}`}
              className="w-full sm:w-auto px-7 py-3.5 rounded-full border border-neutral-800 hover:border-neutral-600 bg-neutral-950 text-white font-mono text-xs tracking-tight transition-all active:scale-95 flex items-center justify-center gap-2"
            >
              <Phone className="w-4 h-4 text-neutral-300" />
              <span>Zadzwoń: {myPhone}</span>
            </a>
          </div>

          {/* Quick copy chips for both email and phone */}
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3 text-xs">
            <button
              onClick={handleCopyEmail}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-neutral-900 hover:border-neutral-800 bg-neutral-950/80 text-neutral-400 hover:text-neutral-200 font-mono text-[11px] tracking-tight transition-all"
            >
              {copiedEmail ? (
                <>
                  <Check className="w-3.5 h-3.5 text-neutral-200" />
                  <span className="text-white">Skopiowano: {myEmail}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-neutral-500" />
                  <span>Kopiuj: {myEmail}</span>
                </>
              )}
            </button>

            <button
              onClick={handleCopyPhone}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-neutral-900 hover:border-neutral-800 bg-neutral-950/80 text-neutral-400 hover:text-neutral-200 font-mono text-[11px] tracking-tight transition-all"
            >
              {copiedPhone ? (
                <>
                  <Check className="w-3.5 h-3.5 text-neutral-200" />
                  <span className="text-white">Skopiowano: {myPhone}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-neutral-500" />
                  <span>Kopiuj: {myPhone}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Minimalist Footer */}
      <footer id="kontakt" className="relative z-10 border-t border-neutral-900/80 py-12 px-6 sm:px-12 text-center text-xs text-neutral-600 font-mono tracking-wider bg-black/50">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg border border-neutral-800 bg-[#120f0d] flex items-center justify-center p-1">
              <JCStudioLogo variant="dark" size="custom" className="w-5 h-auto" />
            </div>
            <div className="text-left">
              <span className="block text-xs font-semibold uppercase text-neutral-300">
                JC STUDIO ARCHITECTURAL CGI
              </span>
              <span className="block text-[10px] text-neutral-500">
                © {new Date().getFullYear()} Jakub Cieślik • All rights reserved
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-neutral-400">
            <a href={`tel:${myPhoneRaw}`} className="hover:text-white transition-colors">
              tel. {myPhone}
            </a>
            <span>•</span>
            <a href={`mailto:${myEmail}`} className="hover:text-white transition-colors">
              {myEmail}
            </a>
            <span>•</span>
            <span>WROCŁAW & REMOTE</span>
          </div>
        </div>
      </footer>

      {/* Fullscreen Minimalist Lightbox Modal with Prev/Next Gallery Navigation */}
      {lightboxProject && lightboxIndex !== null && (
        <div
          onClick={() => setLightboxIndex(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-black/95 backdrop-blur-2xl animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-6xl w-full bg-neutral-950 border border-neutral-800 rounded-lg overflow-hidden shadow-2xl flex flex-col max-h-[94vh]"
          >
            {/* Modal Top Bar */}
            <div className="px-6 py-4 border-b border-neutral-900 flex items-center justify-between bg-black">
              <div>
                <span className="text-[10px] font-mono tracking-[0.2em] text-neutral-500 uppercase block">
                  {lightboxIndex + 1} / {projects.length} {lightboxProject.year && `• ${lightboxProject.year}`}
                </span>
                <h3 className="text-base sm:text-lg font-normal text-white mt-0.5">
                  {lightboxProject.title}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {projects.length > 1 && (
                  <>
                    <button
                      onClick={() =>
                        setLightboxIndex((prev) =>
                          prev === null ? null : (prev - 1 + projects.length) % projects.length
                        )
                      }
                      className="p-2 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
                      title="Poprzednie (←)"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      onClick={() =>
                        setLightboxIndex((prev) =>
                          prev === null ? null : (prev + 1) % projects.length
                        )
                      }
                      className="p-2 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
                      title="Następne (→)"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
                <button
                  onClick={() => setLightboxIndex(null)}
                  className="p-2 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
                  title="Zamknij podgląd (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Image Frame */}
            <div className="relative flex-1 bg-black overflow-auto flex items-center justify-center p-2 min-h-[350px]">
              <img
                src={lightboxProject.imageUrl}
                alt={lightboxProject.title}
                className="max-w-full max-h-[72vh] object-contain rounded-sm"
              />
            </div>

            {/* Modal Info Footer */}
            <div className="px-6 py-5 bg-neutral-950 border-t border-neutral-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
              <div className="space-y-1 max-w-2xl">
                <p className="text-neutral-300 font-light leading-relaxed">
                  {lightboxProject.description}
                </p>
                {lightboxProject.client && (
                  <span className="text-[11px] font-mono text-neutral-500 block">
                    Klient: {lightboxProject.client}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 flex-shrink-0">
                <a
                  href={`mailto:${myEmail}?subject=Zapytanie o projekt: ${lightboxProject.title}`}
                  className="px-5 py-2.5 rounded-full bg-white hover:bg-neutral-200 text-black text-xs font-medium uppercase tracking-wide transition-all active:scale-95"
                >
                  Zapytaj o tę realizację
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
