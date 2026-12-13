import React, { useId, useEffect, useRef } from 'react';

interface JCStudioLogoProps {
  variant?: 'light' | 'dark' | 'monochrome' | 'gold';
  withGlow?: boolean;
  animated?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'custom';
  className?: string;
  showStudioText?: boolean;
}

/**
 * Authentic JC Studio brand mark & logo
 * Exact reproduction of LOGO GŁOWNE.svg (sharp frosted-glass Sage & Terracotta circles + jc studio paths)
 * Supports subtle 60fps floating glass-lens animation + cursor parallax when `animated` is true.
 */
export const JCStudioLogo: React.FC<JCStudioLogoProps> = ({
  variant = 'dark',
  withGlow = false,
  animated = false,
  size = 'md',
  className = '',
  showStudioText = true,
}) => {
  const uid = useId().replace(/:/g, '');
  const clip1Id = `jc-glass-1-${uid}`;
  const clip2Id = `jc-glass-2-${uid}`;
  const blurFilterId = `jc-frosted-blur-${uid}`;
  const sheen1Id = `jc-sheen-1-${uid}`;
  const sheen2Id = `jc-sheen-2-${uid}`;

  // Refs for 60fps zero-rerender frosted-glass lens drift & subtle cursor parallax
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pointerTargetRef = useRef({ x: 0, y: 0 });
  const pointerCurrentRef = useRef({ x: 0, y: 0 });

  const c1ClipRef = useRef<SVGCircleElement | null>(null);
  const c1BgRef = useRef<SVGCircleElement | null>(null);
  const c1TintRef = useRef<SVGCircleElement | null>(null);
  const c1SheenRef = useRef<SVGCircleElement | null>(null);
  const c1StrokeRef = useRef<SVGCircleElement | null>(null);

  const c2ClipRef = useRef<SVGCircleElement | null>(null);
  const c2BgRef = useRef<SVGCircleElement | null>(null);
  const c2TintRef = useRef<SVGCircleElement | null>(null);
  const c2SheenRef = useRef<SVGCircleElement | null>(null);
  const c2StrokeRef = useRef<SVGCircleElement | null>(null);

  useEffect(() => {
    if (!animated || !withGlow) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const setCirclePos = (
      els: (SVGCircleElement | null)[],
      cx: number,
      cy: number,
      rOffset: number
    ) => {
      const cxStr = cx.toFixed(2);
      const cyStr = cy.toFixed(2);
      els.forEach((el, i) => {
        if (!el) return;
        el.setAttribute('cx', cxStr);
        el.setAttribute('cy', cyStr);
        // Subtle breathing radius (stroke circle stays 0.5 smaller)
        const baseR = i === els.length - 1 ? 100 : 100.5;
        el.setAttribute('r', (baseR + rOffset).toFixed(2));
      });
    };

    const tick = (now: number) => {
      const t = (now - startTime) / 1000;

      // Smooth spring lerp toward pointer offset
      pointerCurrentRef.current.x += (pointerTargetRef.current.x - pointerCurrentRef.current.x) * 0.06;
      pointerCurrentRef.current.y += (pointerTargetRef.current.y - pointerCurrentRef.current.y) * 0.06;
      const px = pointerCurrentRef.current.x;
      const py = pointerCurrentRef.current.y;

      // Bottom-right Warm Terracotta glass lens: slow counter-phase architectural drift
      const c1x = 444.5 + Math.sin(t * 0.62 + 1.4) * 9.5 + px * 14;
      const c1y = 329.5 + Math.cos(t * 0.48 + 0.6) * 8.5 + py * 14;
      const c1r = Math.sin(t * 0.55) * 2.2;

      // Top Sage Green glass lens: slow organic floating drift (slightly different depth parallax)
      const c2x = 296.5 + Math.cos(t * 0.54) * 10.5 - px * 11;
      const c2y = 100.5 + Math.sin(t * 0.68 + 0.9) * 8.0 - py * 11;
      const c2r = Math.cos(t * 0.5 + 1.1) * 2.2;

      setCirclePos(
        [c1ClipRef.current, c1BgRef.current, c1TintRef.current, c1SheenRef.current, c1StrokeRef.current],
        c1x,
        c1y,
        c1r
      );
      setCirclePos(
        [c2ClipRef.current, c2BgRef.current, c2TintRef.current, c2SheenRef.current, c2StrokeRef.current],
        c2x,
        c2y,
        c2r
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [animated, withGlow]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!animated || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2; // -1..1
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2; // -1..1
    pointerTargetRef.current = { x: nx, y: ny };
  };

  const handleMouseLeave = () => {
    pointerTargetRef.current = { x: 0, y: 0 };
  };

  // Size presets (height/width aspect ratio ~ 593 : 492)
  const sizeClasses = {
    sm: 'w-7 h-auto',
    md: 'w-10 h-auto',
    lg: 'w-16 h-auto',
    xl: 'w-24 h-auto',
    custom: '',
  }[size];

  // Letter fill color
  const fillColors = {
    dark: '#F4F3EE', // Alabaster/Cream on dark background
    light: '#181B18', // Obsidian on light/white background
    monochrome: 'currentColor',
    gold: '#d99b5a', // Kindra warm gold accent
  }[variant];

  const backdropBase = variant === 'light' ? '#F4F3EE' : '#080808';
  const circleFillOpacity = variant === 'dark' ? 0.34 : 0.26;
  const circleStrokeOpacity = variant === 'dark' ? 0.18 : 0.12;

  const jcPathD =
    'M130.4 412V116H188.4V412H130.4ZM130 82V36.8H188.8V82H130ZM336.428 324C300.695 324 272.828 315.2 252.828 297.6C232.828 279.733 222.828 253.6 222.828 219.2C222.828 184.533 232.828 158.4 252.828 140.8C272.828 122.933 300.695 114 336.428 114H470.428V160H336.428C319.095 160 305.761 164.8 296.428 174.4C287.361 184 282.828 198.933 282.828 219.2C282.828 239.2 287.361 254 296.428 263.6C305.761 273.2 319.095 278 336.428 278H474.428V324H336.428Z';

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`relative inline-flex items-center justify-center select-none ${sizeClasses} ${className}`}
    >
      <svg
        viewBox="0 0 593 495"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full overflow-visible"
      >
        <defs>
          <clipPath id={clip1Id}>
            <circle ref={c1ClipRef} cx="444.5" cy="329.5" r="100.5" />
          </clipPath>
          <clipPath id={clip2Id}>
            <circle ref={c2ClipRef} cx="296.5" cy="100.5" r="100.5" />
          </clipPath>
          {/* Exact Figma frosted-glass blur (17.7px) applied ONLY to the monogram inside the clipped circles */}
          <filter id={blurFilterId} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="17.7" />
          </filter>
          {/* Delicate diagonal specular glass reflection inside each lens */}
          <linearGradient id={sheen1Id} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0.02" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={sheen2Id} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.18" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0.02" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Monogram "jc" vector path */}
        <path d={jcPathD} fill={fillColors} />

        {/* "studio" letter-spaced sub-label vector path */}
        {showStudioText && (
          <path
            d="M8.712 492.36C7.224 492.36 5.844 492.108 4.572 491.604C3.3 491.1 2.184 490.332 1.224 489.3L2.052 488.04C3.084 489.024 4.128 489.744 5.184 490.2C6.24 490.632 7.392 490.848 8.64 490.848C10.248 490.848 11.544 490.512 12.528 489.84C13.536 489.168 14.04 488.232 14.04 487.032C14.04 486.216 13.8 485.592 13.32 485.16C12.864 484.704 12.192 484.344 11.304 484.08C10.44 483.792 9.384 483.492 8.136 483.18C6.864 482.844 5.784 482.496 4.896 482.136C4.032 481.776 3.384 481.308 2.952 480.732C2.52 480.156 2.304 479.376 2.304 478.392C2.304 477.168 2.604 476.16 3.204 475.368C3.828 474.552 4.656 473.952 5.688 473.568C6.744 473.16 7.908 472.956 9.18 472.956C10.644 472.956 11.916 473.196 12.996 473.676C14.1 474.156 14.94 474.792 15.516 475.584L14.544 476.736C13.944 475.968 13.164 475.404 12.204 475.044C11.244 474.66 10.188 474.468 9.036 474.468C8.172 474.468 7.356 474.588 6.588 474.828C5.82 475.068 5.196 475.464 4.716 476.016C4.26 476.544 4.032 477.264 4.032 478.176C4.032 478.896 4.2 479.46 4.536 479.868C4.896 480.276 5.424 480.612 6.12 480.876C6.816 481.116 7.68 481.38 8.712 481.668C10.176 482.028 11.436 482.4 12.492 482.784C13.548 483.168 14.364 483.672 14.94 484.296C15.516 484.896 15.804 485.748 15.804 486.852C15.804 488.556 15.156 489.9 13.86 490.884C12.564 491.868 10.848 492.36 8.712 492.36ZM126.342 491.1C126.222 491.148 125.982 491.268 125.622 491.46C125.262 491.652 124.806 491.832 124.254 492C123.702 492.144 123.09 492.216 122.418 492.216C121.77 492.216 121.158 492.096 120.582 491.856C120.03 491.592 119.586 491.208 119.25 490.704C118.914 490.2 118.746 489.588 118.746 488.868V474.756H116.118V473.28H118.746V466.872H120.546V473.28H124.902V474.756H120.546V488.436C120.594 489.132 120.846 489.66 121.302 490.02C121.758 490.356 122.286 490.524 122.886 490.524C123.63 490.524 124.278 490.404 124.83 490.164C125.382 489.9 125.706 489.732 125.802 489.66L126.342 491.1ZM227.261 484.08V473.28H229.061V483.828C229.061 486.156 229.445 487.896 230.213 489.048C231.005 490.176 232.193 490.74 233.777 490.74C234.833 490.74 235.841 490.512 236.801 490.056C237.785 489.576 238.649 488.916 239.393 488.076C240.137 487.212 240.689 486.216 241.049 485.088V473.28H242.849V489.624C242.849 489.912 242.909 490.128 243.029 490.272C243.173 490.416 243.365 490.5 243.605 490.524V492C243.365 492.024 243.173 492.036 243.029 492.036C242.909 492.036 242.801 492.024 242.705 492C242.297 491.952 241.961 491.784 241.697 491.496C241.433 491.184 241.289 490.812 241.265 490.38L241.229 487.572C240.413 489.06 239.285 490.236 237.845 491.1C236.429 491.94 234.893 492.36 233.237 492.36C231.269 492.36 229.781 491.664 228.773 490.272C227.765 488.88 227.261 486.816 227.261 484.08ZM345.194 482.676C345.194 480.924 345.566 479.316 346.31 477.852C347.054 476.388 348.074 475.212 349.37 474.324C350.666 473.412 352.142 472.956 353.798 472.956C355.43 472.956 356.87 473.388 358.118 474.252C359.39 475.116 360.386 476.148 361.106 477.348V465.72H362.906V489.624C362.906 489.912 362.966 490.128 363.086 490.272C363.23 490.416 363.422 490.5 363.662 490.524V492C363.278 492.048 362.99 492.06 362.798 492.036C362.366 491.964 362.006 491.76 361.718 491.424C361.43 491.088 361.286 490.728 361.286 490.344V488.256C360.518 489.504 359.486 490.5 358.19 491.244C356.894 491.988 355.562 492.36 354.194 492.36C352.898 492.36 351.698 492.096 350.594 491.568C349.49 491.016 348.53 490.284 347.714 489.372C346.922 488.46 346.298 487.428 345.842 486.276C345.41 485.124 345.194 483.924 345.194 482.676ZM361.106 485.7V479.544C360.77 478.632 360.23 477.804 359.486 477.06C358.742 476.292 357.902 475.692 356.966 475.26C356.03 474.804 355.106 474.576 354.194 474.576C353.114 474.576 352.13 474.804 351.242 475.26C350.378 475.716 349.622 476.328 348.974 477.096C348.35 477.864 347.87 478.74 347.534 479.724C347.198 480.684 347.03 481.68 347.03 482.712C347.03 483.768 347.222 484.788 347.606 485.772C347.99 486.732 348.518 487.596 349.19 488.364C349.886 489.108 350.678 489.696 351.566 490.128C352.478 490.536 353.462 490.74 354.518 490.74C355.166 490.74 355.85 490.608 356.57 490.344C357.314 490.08 358.01 489.72 358.658 489.264C359.33 488.784 359.882 488.244 360.314 487.644C360.77 487.02 361.034 486.372 361.106 485.7ZM466.558 492V473.28H468.358V492H466.558ZM466.558 469.032V465.72H468.358V469.032H466.558ZM579.779 492.36C578.459 492.36 577.235 492.108 576.107 491.604C575.003 491.1 574.043 490.404 573.227 489.516C572.411 488.604 571.775 487.56 571.319 486.384C570.863 485.208 570.635 483.972 570.635 482.676C570.635 481.356 570.863 480.12 571.319 478.968C571.775 477.792 572.411 476.76 573.227 475.872C574.067 474.96 575.039 474.252 576.143 473.748C577.271 473.22 578.483 472.956 579.779 472.956C581.075 472.956 582.275 473.22 583.379 473.748C584.483 474.252 585.455 474.96 586.295 475.872C587.135 476.76 587.783 477.792 588.239 478.968C588.695 480.12 588.923 481.356 588.923 482.676C588.923 483.972 588.695 485.208 588.239 486.384C587.783 487.56 587.135 488.604 586.295 489.516C585.479 490.404 584.507 491.1 583.379 491.604C582.275 492.108 581.075 492.36 579.779 492.36ZM572.435 482.748C572.435 484.212 572.759 485.556 573.407 486.78C574.079 487.98 574.967 488.94 576.071 489.66C577.175 490.38 578.399 490.74 579.743 490.74C581.087 490.74 582.311 490.38 583.415 489.66C584.543 488.916 585.431 487.932 586.079 486.708C586.751 485.46 587.087 484.104 587.087 482.64C587.087 481.176 586.751 479.832 586.079 478.608C585.431 477.384 584.543 476.412 583.415 475.692C582.311 474.948 581.099 474.576 579.779 474.576C578.435 474.576 577.211 474.948 576.107 475.692C575.003 476.436 574.115 477.42 573.443 478.644C572.771 479.868 572.435 481.236 572.435 482.748Z"
            fill={fillColors}
          />
        )}

        {/* Sharp frosted-glass circles from original LOGO GŁOWNE.svg — pure SVG clipPath + inner blur (works in every browser) */}
        {withGlow && (
          <g className="pointer-events-none">
            {/* Warm Terracotta frosted glass lens (bottom-right) */}
            <g clipPath={`url(#${clip1Id})`}>
              <circle ref={c1BgRef} cx="444.5" cy="329.5" r="100.5" fill={backdropBase} />
              <path d={jcPathD} fill={fillColors} filter={`url(#${blurFilterId})`} />
              <circle ref={c1TintRef} cx="444.5" cy="329.5" r="100.5" fill="#864C4C" fillOpacity={circleFillOpacity} />
              <circle ref={c1SheenRef} cx="444.5" cy="329.5" r="100.5" fill={`url(#${sheen1Id})`} />
            </g>
            <circle ref={c1StrokeRef} cx="444.5" cy="329.5" r="100" stroke="white" strokeOpacity={circleStrokeOpacity} />

            {/* Sage Green frosted glass lens (top) */}
            <g clipPath={`url(#${clip2Id})`}>
              <circle ref={c2BgRef} cx="296.5" cy="100.5" r="100.5" fill={backdropBase} />
              <path d={jcPathD} fill={fillColors} filter={`url(#${blurFilterId})`} />
              <circle ref={c2TintRef} cx="296.5" cy="100.5" r="100.5" fill="#8CA168" fillOpacity={circleFillOpacity} />
              <circle ref={c2SheenRef} cx="296.5" cy="100.5" r="100.5" fill={`url(#${sheen2Id})`} />
            </g>
            <circle ref={c2StrokeRef} cx="296.5" cy="100.5" r="100" stroke="white" strokeOpacity={circleStrokeOpacity} />
          </g>
        )}
      </svg>
    </div>
  );
};
