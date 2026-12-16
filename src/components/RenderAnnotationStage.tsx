import React, { useState, useRef, useEffect } from 'react';
import type {
  ClientReviewComment,
  ReviewAnnotationBox,
  ReviewDrawingStroke,
} from '../types';
import {
  Square,
  PenTool,
  ArrowUpRight,
  X as CrossIcon,
  MapPin,
  Undo2,
  Trash2,
  Send,
  Maximize2,
  ZoomIn,
  ZoomOut,
  Hand,
} from 'lucide-react';

export type AnnotationTool = 'box' | 'pen' | 'arrow' | 'cross' | 'pin';

export interface DraftAnnotation {
  pinX?: number;
  pinY?: number;
  box?: ReviewAnnotationBox;
  strokes: ReviewDrawingStroke[];
}

export const EMPTY_DRAFT_ANNOTATION: DraftAnnotation = {
  strokes: [],
};

export function hasDraftAnnotation(draft: DraftAnnotation): boolean {
  return Boolean(
    typeof draft.pinX === 'number' ||
      draft.box ||
      (draft.strokes && draft.strokes.length > 0)
  );
}

export const ANNOTATION_COLORS = [
  { id: 'red', hex: '#ef4444', label: 'Czerwony (poprawki / skreślenia)' },
  { id: 'amber', hex: '#f59e0b', label: 'Złoty (uwagi)' },
  { id: 'green', hex: '#22c55e', label: 'Zielony (ok)' },
  { id: 'white', hex: '#ffffff', label: 'Biały (ciemne sceny)' },
] as const;

function buildSvgPolylinePath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y} L ${points[0].x + 0.01} ${points[0].y + 0.01}`;
  return points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
    .join(' ');
}

function renderStrokeElement(
  stroke: ReviewDrawingStroke,
  key: string,
  options?: { resolved?: boolean; highlighted?: boolean; opacity?: number }
) {
  const color = options?.resolved ? '#7ec29a' : stroke.color || '#ef4444';
  const strokeWidth = options?.highlighted ? 4 : 2.8;
  const opacity = options?.opacity ?? (options?.resolved ? 0.45 : 0.95);

  if (stroke.kind === 'freehand' || stroke.kind === 'line') {
    const d = buildSvgPolylinePath(stroke.points);
    return (
      <path
        key={key}
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        opacity={opacity}
      />
    );
  }

  if (stroke.kind === 'arrow' && stroke.points.length >= 2) {
    const start = stroke.points[0];
    const end = stroke.points[stroke.points.length - 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const headLen = Math.min(4.2, Math.max(2, len * 0.25));
    const headAngle = Math.PI / 6;
    const ax1 = end.x - headLen * Math.cos(angle - headAngle);
    const ay1 = end.y - headLen * Math.sin(angle - headAngle);
    const ax2 = end.x - headLen * Math.cos(angle + headAngle);
    const ay2 = end.y - headLen * Math.sin(angle + headAngle);

    return (
      <g key={key} opacity={opacity}>
        <line
          x1={start.x}
          y1={start.y}
          x2={end.x}
          y2={end.y}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        {len > 1.2 && (
          <path
            d={`M ${ax1.toFixed(2)} ${ay1.toFixed(2)} L ${end.x.toFixed(2)} ${end.y.toFixed(2)} L ${ax2.toFixed(2)} ${ay2.toFixed(2)}`}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </g>
    );
  }

  if (stroke.kind === 'cross' && stroke.points.length >= 2) {
    const p1 = stroke.points[0];
    const p2 = stroke.points[stroke.points.length - 1];
    const minX = Math.min(p1.x, p2.x);
    const maxX = Math.max(p1.x, p2.x);
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);

    return (
      <g key={key} opacity={opacity}>
        <line
          x1={minX}
          y1={minY}
          x2={maxX}
          y2={maxY}
          stroke={color}
          strokeWidth={strokeWidth + 0.4}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={maxX}
          y1={minY}
          x2={minX}
          y2={maxY}
          stroke={color}
          strokeWidth={strokeWidth + 0.4}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    );
  }

  return null;
}

/**
 * Computes an anchor badge coordinate for any annotated comment (box top-left, pin, or first stroke point)
 */
export function getCommentAnchor(c: ClientReviewComment): { x: number; y: number } | null {
  if (c.box) {
    return { x: c.box.x, y: c.box.y };
  }
  if (typeof c.pinX === 'number' && typeof c.pinY === 'number') {
    return { x: c.pinX, y: c.pinY };
  }
  if (c.strokes && c.strokes.length > 0 && c.strokes[0].points.length > 0) {
    return c.strokes[0].points[0];
  }
  return null;
}

/**
 * Pure read-only overlay of all saved comments (boxes, pins, freehand drawings, arrows, crosses).
 * Reused both on ClientReviewPublicView AND on Jakub's TaskHub thumbnails & preview!
 */
interface RenderAnnotationOverlayProps {
  comments: ClientReviewComment[];
  hoveredCommentId?: string | null;
  onSelectComment?: (commentId: string) => void;
  compact?: boolean;
  hideResolved?: boolean;
}

export const RenderAnnotationOverlay: React.FC<RenderAnnotationOverlayProps> = ({
  comments,
  hoveredCommentId,
  onSelectComment,
  compact = false,
  hideResolved = false,
}) => {
  const visible = hideResolved ? comments.filter((c) => !c.resolved) : comments;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Vector Layer (Boxes + Drawings) */}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        {visible.map((c) => {
          const isHighlighted = hoveredCommentId === c.id;
          return (
            <g key={c.id}>
              {c.box && (
                <rect
                  x={c.box.x}
                  y={c.box.y}
                  width={c.box.w}
                  height={c.box.h}
                  rx="0.6"
                  fill={c.resolved ? 'rgba(126, 194, 154, 0.10)' : `${c.box.color || '#f59e0b'}22`}
                  stroke={c.resolved ? '#7ec29a' : c.box.color || '#f59e0b'}
                  strokeWidth={isHighlighted ? 3.5 : 2.2}
                  strokeDasharray={c.resolved ? '4 3' : undefined}
                  vectorEffect="non-scaling-stroke"
                  opacity={c.resolved ? 0.55 : 1}
                />
              )}
              {c.strokes?.map((stroke, sIdx) =>
                renderStrokeElement(stroke, `${c.id}-s-${sIdx}`, {
                  resolved: c.resolved,
                  highlighted: isHighlighted,
                })
              )}
            </g>
          );
        })}
      </svg>

      {/* Numbered Badges on anchors (pins / boxes / drawings) */}
      {visible.map((c) => {
        const anchor = getCommentAnchor(c);
        if (!anchor) return null;
        const clientIndex = comments
          .filter((item) => item.author === 'client')
          .findIndex((item) => item.id === c.id);
        const badgeLabel = c.resolved ? '✓' : clientIndex >= 0 ? `${clientIndex + 1}` : '•';
        const isHighlighted = hoveredCommentId === c.id;
        const badgeColor = c.resolved
          ? 'bg-[#7ec29a] text-[#09120c]'
          : c.box?.color === '#ef4444' || c.strokes?.[0]?.color === '#ef4444'
          ? 'bg-[#ef4444] text-white'
          : c.box?.color === '#22c55e' || c.strokes?.[0]?.color === '#22c55e'
          ? 'bg-[#22c55e] text-[#09120c]'
          : 'bg-[#f59e0b] text-[#120d0a]';

        return (
          <button
            key={`badge-${c.id}`}
            type="button"
            onClick={(e) => {
              if (!onSelectComment) return;
              e.stopPropagation();
              onSelectComment(c.id);
            }}
            style={{
              left: `${Math.max(2, Math.min(97, anchor.x))}%`,
              top: `${Math.max(3, Math.min(96, anchor.y))}%`,
            }}
            className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full font-mono font-bold flex items-center justify-center shadow-lg border-2 border-white transition-transform ${
              compact ? 'w-5 h-5 text-[9px]' : 'w-6 h-6 text-[10px]'
            } ${badgeColor} ${
              isHighlighted ? 'scale-125 ring-4 ring-white/30 z-30' : 'hover:scale-110 z-20'
            }`}
            title={c.text}
          >
            {badgeLabel}
          </button>
        );
      })}
    </div>
  );
};

interface RenderAnnotationStageProps {
  imageSrc: string;
  imageAlt: string;
  comments: ClientReviewComment[];
  draft: DraftAnnotation;
  draftText: string;
  onDraftChange: (next: DraftAnnotation) => void;
  onDraftTextChange: (text: string) => void;
  onSubmitDraft: () => void;
  hoveredCommentId?: string | null;
  onSelectComment?: (commentId: string) => void;
  onOpenFullscreen?: () => void;
  isFullscreen?: boolean;
  isLoadingFull?: boolean;
  isSaving?: boolean;
}

export const RenderAnnotationStage: React.FC<RenderAnnotationStageProps> = ({
  imageSrc,
  imageAlt,
  comments,
  draft,
  draftText,
  onDraftChange,
  onDraftTextChange,
  onSubmitDraft,
  hoveredCommentId,
  onSelectComment,
  onOpenFullscreen,
  isFullscreen = false,
  isLoadingFull = false,
  isSaving = false,
}) => {
  const [tool, setTool] = useState<AnnotationTool>('box');
  const [color, setColor] = useState<string>('#ef4444');
  const [isDrawing, setIsDrawing] = useState(false);
  const [activeStart, setActiveStart] = useState<{ x: number; y: number } | null>(null);
  const [activeCurrent, setActiveCurrent] = useState<{ x: number; y: number } | null>(null);
  const [activeFreehandPoints, setActiveFreehandPoints] = useState<{ x: number; y: number }[]>([]);
  const [showFloatingBubble, setShowFloatingBubble] = useState(false);

  // Moderate hover wheel zoom (1.0x .. 2.2x) + smooth panning when zoomed in
  const MAX_ZOOM = 2.2;
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanMode, setIsPanMode] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const panDragStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);
  const zoomRef = useRef<number>(1);
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bubbleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  // Reset zoom when switching image
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsPanMode(false);
  }, [imageSrc]);

  const clampPan = (x: number, y: number, targetZoom: number): { x: number; y: number } => {
    const vp = viewportRef.current;
    if (!vp || targetZoom <= 1) return { x: 0, y: 0 };
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    const minX = vw * (1 - targetZoom);
    const minY = vh * (1 - targetZoom);
    return {
      x: Math.max(minX, Math.min(0, x)),
      y: Math.max(minY, Math.min(0, y)),
    };
  };

  const applyZoomAtPoint = (nextZoomRaw: number, cursorX?: number, cursorY?: number) => {
    const vp = viewportRef.current;
    const oldZoom = zoomRef.current;
    const oldPan = panRef.current;
    const nextZoom = Math.round(Math.max(1, Math.min(MAX_ZOOM, nextZoomRaw)) * 100) / 100;

    if (nextZoom <= 1.01) {
      zoomRef.current = 1;
      panRef.current = { x: 0, y: 0 };
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setIsPanMode(false);
      return;
    }

    if (!vp) {
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      return;
    }

    const cx = typeof cursorX === 'number' ? cursorX : vp.clientWidth / 2;
    const cy = typeof cursorY === 'number' ? cursorY : vp.clientHeight / 2;
    const imgX = (cx - oldPan.x) / oldZoom;
    const imgY = (cy - oldPan.y) / oldZoom;
    const clamped = clampPan(cx - imgX * nextZoom, cy - imgY * nextZoom, nextZoom);

    zoomRef.current = nextZoom;
    panRef.current = clamped;
    setZoom(nextZoom);
    setPan(clamped);
  };

  // Native non-passive wheel listener ONLY over the render viewport:
  // - Hovering on the image: wheel gently zooms in/out (1.0x..2.2x) around cursor
  // - Outside the image (or scrolling down while already at 1.0x): normal page scroll!
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const handleWheel = (e: WheelEvent) => {
      const currentZoom = zoomRef.current;
      const scrollingUp = e.deltaY < 0;
      const scrollingDown = e.deltaY > 0;

      // At 1.0x and scrolling down -> let the page scroll down naturally
      if (scrollingDown && currentZoom <= 1.01) {
        return;
      }

      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const step = scrollingUp ? 0.16 : -0.18;
      applyZoomAtPoint(currentZoom + step, cx, cy);
    };

    vp.addEventListener('wheel', handleWheel, { passive: false });
    return () => vp.removeEventListener('wheel', handleWheel);
  }, []);

  // Close floating bubble when draft is cleared externally (e.g. submitted from side panel)
  useEffect(() => {
    if (!hasDraftAnnotation(draft)) {
      setShowFloatingBubble(false);
    }
  }, [draft]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLDivElement>): { x: number; y: number } | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow panning when zoomed in using Hand mode, middle click, or right click
    const wantsPan = zoom > 1.01 && (isPanMode || e.button === 1 || e.button === 2);
    if (wantsPan) {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      setIsPanning(true);
      panDragStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      return;
    }

    // Only primary mouse button or touch for drawing
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    setIsDrawing(true);
    setActiveStart(pt);
    setActiveCurrent(pt);
    if (tool === 'pen') {
      setActiveFreehandPoints([pt]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPanning && panDragStartRef.current) {
      const dx = e.clientX - panDragStartRef.current.clientX;
      const dy = e.clientY - panDragStartRef.current.clientY;
      const clamped = clampPan(
        panDragStartRef.current.panX + dx,
        panDragStartRef.current.panY + dy,
        zoomRef.current
      );
      panRef.current = clamped;
      setPan(clamped);
      return;
    }

    if (!isDrawing || !activeStart) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    setActiveCurrent(pt);
    if (tool === 'pen') {
      setActiveFreehandPoints((prev) => {
        const last = prev[prev.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.35) {
          return prev;
        }
        return [...prev, pt];
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPanning) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      setIsPanning(false);
      panDragStartRef.current = null;
      return;
    }

    if (!isDrawing || !activeStart) return;
    const endPt = getNormalizedPoint(e) || activeCurrent || activeStart;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    const dx = Math.abs(endPt.x - activeStart.x);
    const dy = Math.abs(endPt.y - activeStart.y);

    if (tool === 'pin' || (tool === 'box' && dx < 1.8 && dy < 1.8)) {
      // Single click -> crisp pin!
      onDraftChange({
        ...draft,
        pinX: endPt.x,
        pinY: endPt.y,
        box: tool === 'pin' ? draft.box : undefined,
      });
      setShowFloatingBubble(true);
      setTimeout(() => bubbleInputRef.current?.focus(), 40);
    } else if (tool === 'box') {
      const box: ReviewAnnotationBox = {
        x: Math.min(activeStart.x, endPt.x),
        y: Math.min(activeStart.y, endPt.y),
        w: Math.max(1.8, dx),
        h: Math.max(1.8, dy),
        color,
      };
      onDraftChange({
        ...draft,
        box,
        pinX: undefined,
        pinY: undefined,
      });
      setShowFloatingBubble(true);
      setTimeout(() => bubbleInputRef.current?.focus(), 40);
    } else if (tool === 'pen') {
      const pts = activeFreehandPoints.length >= 2 ? activeFreehandPoints : [activeStart, endPt];
      const stroke: ReviewDrawingStroke = {
        kind: 'freehand',
        color,
        points: pts,
      };
      onDraftChange({
        ...draft,
        strokes: [...draft.strokes, stroke],
      });
      setShowFloatingBubble(true);
    } else if (tool === 'arrow' || tool === 'cross') {
      if (dx > 1.2 || dy > 1.2) {
        const stroke: ReviewDrawingStroke = {
          kind: tool,
          color,
          points: [activeStart, endPt],
        };
        onDraftChange({
          ...draft,
          strokes: [...draft.strokes, stroke],
        });
        setShowFloatingBubble(true);
      }
    }

    setIsDrawing(false);
    setActiveStart(null);
    setActiveCurrent(null);
    setActiveFreehandPoints([]);
  };

  const handleUndoDraft = () => {
    if (draft.strokes.length > 0) {
      onDraftChange({
        ...draft,
        strokes: draft.strokes.slice(0, -1),
      });
      return;
    }
    if (draft.box) {
      onDraftChange({ ...draft, box: undefined });
      return;
    }
    if (typeof draft.pinX === 'number') {
      onDraftChange({ ...draft, pinX: undefined, pinY: undefined });
    }
  };

  const handleClearDraft = () => {
    onDraftChange(EMPTY_DRAFT_ANNOTATION);
    setShowFloatingBubble(false);
  };

  // Compute live preview of currently dragged shape
  const liveBox: ReviewAnnotationBox | null =
    isDrawing && tool === 'box' && activeStart && activeCurrent
      ? {
          x: Math.min(activeStart.x, activeCurrent.x),
          y: Math.min(activeStart.y, activeCurrent.y),
          w: Math.abs(activeCurrent.x - activeStart.x),
          h: Math.abs(activeCurrent.y - activeStart.y),
          color,
        }
      : null;

  const liveStroke: ReviewDrawingStroke | null =
    isDrawing && activeStart && activeCurrent
      ? tool === 'pen'
        ? { kind: 'freehand', color, points: activeFreehandPoints }
        : tool === 'arrow' || tool === 'cross'
        ? { kind: tool, color, points: [activeStart, activeCurrent] }
        : null
      : null;

  // Compute floating comment bubble position (Google Drive style!)
  const draftAnchor = (() => {
    if (draft.box) {
      return {
        x: Math.min(78, Math.max(18, draft.box.x + draft.box.w / 2)),
        y: Math.min(82, draft.box.y + draft.box.h + 2.5),
      };
    }
    if (typeof draft.pinX === 'number' && typeof draft.pinY === 'number') {
      return {
        x: Math.min(78, Math.max(18, draft.pinX)),
        y: Math.min(82, draft.pinY + 4),
      };
    }
    if (draft.strokes.length > 0) {
      const lastStroke = draft.strokes[draft.strokes.length - 1];
      const pt = lastStroke.points[lastStroke.points.length - 1] || lastStroke.points[0];
      if (pt) {
        return {
          x: Math.min(78, Math.max(18, pt.x)),
          y: Math.min(82, pt.y + 4),
        };
      }
    }
    return null;
  })();

  const toolsList: { id: AnnotationTool; label: string; short: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'box', label: 'Zaznacz obszar (jak na Dysku Google)', short: 'Obszar', icon: Square },
    { id: 'pen', label: 'Rysuj odręcznie na wizualizacji', short: 'Rysuj', icon: PenTool },
    { id: 'cross', label: 'Skreśl element (X)', short: 'Skreśl', icon: CrossIcon },
    { id: 'arrow', label: 'Wskaż strzałką', short: 'Strzałka', icon: ArrowUpRight },
    { id: 'pin', label: 'Przypnij punkt (pinezka)', short: 'Punkt', icon: MapPin },
  ];

  const draftActive = hasDraftAnnotation(draft);

  return (
    <div className="flex flex-col gap-2.5 w-full">
      {/* Compact Floating-Style Drawing & Markup Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[#16110d]/95 border border-[#2d231c]">
        {/* Tools */}
        <div className="flex flex-wrap items-center gap-1">
          {toolsList.map((t) => {
            const Icon = t.icon;
            const active = tool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTool(t.id)}
                title={t.label}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium transition-all ${
                  active
                    ? 'bg-[#f5ede4] text-[#120d0a] font-semibold shadow-sm'
                    : 'text-[#a89a8d] hover:text-[#f5ede4] hover:bg-[#231b15]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.short}</span>
              </button>
            );
          })}
        </div>

        {/* Color Dots + Undo / Clear + Fullscreen */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-[#0e0a08] border border-[#261d17]">
            {ANNOTATION_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setColor(c.hex)}
                title={c.label}
                style={{ backgroundColor: c.hex }}
                className={`w-4 h-4 rounded-full transition-transform ${
                  color === c.hex ? 'scale-125 ring-2 ring-white ring-offset-1 ring-offset-[#0e0a08]' : 'opacity-70 hover:opacity-100'
                }`}
              />
            ))}
          </div>

          {draftActive && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleUndoDraft}
                title="Cofnij ostatni element"
                className="p-1.5 rounded-lg bg-[#211913] hover:bg-[#2d221a] text-[#d9c8b8] transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClearDraft}
                title="Wyczyść bieżące zaznaczenie"
                className="p-1.5 rounded-lg bg-[#241412] hover:bg-[#331a17] text-[#f3a697] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Subtle Zoom controls */}
          <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-xl bg-[#0e0a08] border border-[#261d17]">
            <button
              type="button"
              onClick={() => applyZoomAtPoint(zoom - 0.25)}
              disabled={zoom <= 1.01}
              title="Oddal"
              className="p-1 rounded-lg text-[#a89a8d] hover:text-[#f5ede4] disabled:opacity-30 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyZoomAtPoint(1)}
              title="Resetuj powiększenie (100%)"
              className="px-1 text-[10px] font-mono text-[#c4b5a5] hover:text-[#f5ede4] min-w-[34px] text-center"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => applyZoomAtPoint(zoom + 0.25)}
              disabled={zoom >= MAX_ZOOM - 0.01}
              title="Przybliż"
              className="p-1 rounded-lg text-[#a89a8d] hover:text-[#f5ede4] disabled:opacity-30 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {zoom > 1.01 && (
              <button
                type="button"
                onClick={() => setIsPanMode((prev) => !prev)}
                title={isPanMode ? 'Wyłącz przesuwanie (wróć do rysowania)' : 'Przesuwaj przybliżony kadr'}
                className={`p-1 rounded-lg transition-colors ${
                  isPanMode
                    ? 'bg-[#d99b5a] text-[#120d0a]'
                    : 'text-[#a89a8d] hover:text-[#f5ede4]'
                }`}
              >
                <Hand className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {!isFullscreen && onOpenFullscreen && (
            <button
              type="button"
              onClick={onOpenFullscreen}
              title="Otwórz na pełnym ekranie"
              className="p-1.5 rounded-lg bg-[#211913] hover:bg-[#2d221a] border border-[#342820] text-[#d99b5a] transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Render Canvas with Hover Wheel Zoom */}
      <div
        ref={viewportRef}
        onContextMenu={(e) => {
          if (zoom > 1.01) e.preventDefault();
        }}
        className="relative flex items-center justify-center rounded-2xl bg-[#080605] border border-[#261e18] overflow-hidden select-none"
      >
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className={`relative inline-block max-w-full touch-none ${
            isPanning
              ? 'cursor-grabbing'
              : zoom > 1.01 && isPanMode
              ? 'cursor-grab'
              : tool === 'pen' || tool === 'cross' || tool === 'arrow' || tool === 'box'
              ? 'cursor-crosshair'
              : 'cursor-pointer'
          } ${isPanning ? '' : 'transition-transform duration-100 ease-out'}`}
        >
          <img
            src={imageSrc}
            alt={imageAlt}
            draggable={false}
            className={`block max-w-full w-auto h-auto ${
              isFullscreen ? 'max-h-[75vh]' : 'max-h-[540px]'
            }`}
          />

          {/* Existing saved comments overlay */}
          <RenderAnnotationOverlay
            comments={comments}
            hoveredCommentId={hoveredCommentId}
            onSelectComment={onSelectComment}
          />

          {/* Current Draft + Live Dragging SVG Overlay */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-full block">
              {/* Committed draft box */}
              {draft.box && (
                <rect
                  x={draft.box.x}
                  y={draft.box.y}
                  width={draft.box.w}
                  height={draft.box.h}
                  rx="0.6"
                  fill={`${draft.box.color || color}26`}
                  stroke={draft.box.color || color}
                  strokeWidth={3}
                  strokeDasharray="5 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Currently dragged live box */}
              {liveBox && (
                <rect
                  x={liveBox.x}
                  y={liveBox.y}
                  width={liveBox.w}
                  height={liveBox.h}
                  rx="0.6"
                  fill={`${color}26`}
                  stroke={color}
                  strokeWidth={2.5}
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Committed draft strokes */}
              {draft.strokes.map((s, idx) => renderStrokeElement(s, `draft-s-${idx}`, { highlighted: true }))}

              {/* Currently dragged live stroke */}
              {liveStroke && renderStrokeElement(liveStroke, 'live-s', { highlighted: true })}
            </svg>

            {/* Draft pin dot */}
            {typeof draft.pinX === 'number' && typeof draft.pinY === 'number' && (
              <div
                style={{ left: `${draft.pinX}%`, top: `${draft.pinY}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-[#ef4444] text-white border-2 border-white shadow-2xl flex items-center justify-center animate-bounce"
              >
                <MapPin className="w-3.5 h-3.5" />
              </div>
            )}
          </div>

          {/* Google Drive-Style Instant Mini Comment Popover (only inside stage when at 1x) */}
          {showFloatingBubble && draftActive && draftAnchor && zoom <= 1.05 && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{
                left: `${draftAnchor.x}%`,
                top: `${draftAnchor.y}%`,
              }}
              className="absolute -translate-x-1/2 z-40 w-[260px] sm:w-[300px] rounded-2xl bg-[#130e0b]/96 border border-[#d99b5a]/60 shadow-2xl p-2.5 backdrop-blur-xl animate-in fade-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#f1c38e]">
                  Dopisz uwagę do zaznaczenia
                </span>
                <button
                  type="button"
                  onClick={() => setShowFloatingBubble(false)}
                  className="text-[#8a7c70] hover:text-[#f5ede4] text-xs leading-none"
                  title="Ukryj dymek (możesz dalej rysować lub pisać obok)"
                >
                  ✕
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!draftText.trim()) return;
                  onSubmitDraft();
                  setShowFloatingBubble(false);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  ref={bubbleInputRef}
                  type="text"
                  value={draftText}
                  onChange={(e) => onDraftTextChange(e.target.value)}
                  placeholder="Np. Usuń tę lampę / rozjaśnij tynk..."
                  className="flex-1 min-w-0 rounded-xl bg-[#1d1611] border border-[#352920] px-2.5 py-1.5 text-xs text-[#f5ede4] placeholder-[#736559] focus:outline-none focus:border-[#d99b5a]"
                />
                <button
                  type="submit"
                  disabled={!draftText.trim() || isSaving}
                  className="p-2 rounded-xl bg-[#d99b5a] hover:bg-[#e5ab6d] text-[#120d0a] disabled:opacity-40 transition-colors shrink-0"
                  title="Zapisz uwagę (Enter)"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Unscaled Floating Comment Popover when zoomed in (stays crisp 1:1 at bottom center) */}
        {showFloatingBubble && draftActive && zoom > 1.05 && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-40 w-[280px] sm:w-[320px] rounded-2xl bg-[#130e0b]/96 border border-[#d99b5a]/60 shadow-2xl p-2.5 backdrop-blur-xl"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#f1c38e]">
                Dopisz uwagę do zaznaczenia
              </span>
              <button
                type="button"
                onClick={() => setShowFloatingBubble(false)}
                className="text-[#8a7c70] hover:text-[#f5ede4] text-xs leading-none"
              >
                ✕
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!draftText.trim()) return;
                onSubmitDraft();
                setShowFloatingBubble(false);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                ref={bubbleInputRef}
                type="text"
                value={draftText}
                onChange={(e) => onDraftTextChange(e.target.value)}
                placeholder="Np. Usuń tę lampę / rozjaśnij tynk..."
                className="flex-1 min-w-0 rounded-xl bg-[#1d1611] border border-[#352920] px-2.5 py-1.5 text-xs text-[#f5ede4] placeholder-[#736559] focus:outline-none focus:border-[#d99b5a]"
              />
              <button
                type="submit"
                disabled={!draftText.trim() || isSaving}
                className="p-2 rounded-xl bg-[#d99b5a] hover:bg-[#e5ab6d] text-[#120d0a] disabled:opacity-40 transition-colors shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}

        {/* Zoom Reset Pill when zoomed in */}
        {zoom > 1.01 && (
          <button
            type="button"
            onClick={() => applyZoomAtPoint(1)}
            className="absolute top-3 right-3 z-30 px-2.5 py-1 rounded-full bg-black/80 hover:bg-black border border-white/15 text-[10px] font-mono text-[#f1c38e] backdrop-blur-md transition-colors"
            title="Kliknij, aby wrócić do 100%"
          >
            {Math.round(zoom * 100)}% • Reset
          </button>
        )}

        {isLoadingFull && (
          <div className="pointer-events-none absolute bottom-3 right-3 z-30 px-2.5 py-1 rounded-full bg-black/75 border border-white/10 text-[10px] font-mono text-[#d99b5a] backdrop-blur-md">
            Wczytywanie pełnej rozdzielczości...
          </div>
        )}
      </div>

      {/* Micro helper hint */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#8a7c70]">
        <span>
          {tool === 'box' && 'Przeciągnij prostokąt (jak na Dysku Google) lub kliknij punkt • kółkiem myszy na wizce delikatnie przybliżysz kadr.'}
          {tool === 'pen' && 'Rysuj bezpośrednio po wizualizacji • kółkiem myszy na wizce delikatnie przybliżysz kadr.'}
          {tool === 'cross' && 'Przeciągnij po elemencie, aby go skreślić (X) • kółkiem myszy przybliżysz detal.'}
          {tool === 'arrow' && 'Przeciągnij od punktu do elementu, aby wskazać go strzałką.'}
          {tool === 'pin' && 'Kliknij dowolny punkt na wizualizacji, aby przypiąć uwagę.'}
        </span>
      </div>
    </div>
  );
};
