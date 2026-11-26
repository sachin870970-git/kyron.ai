import React from 'react';

interface KyronLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number;
  className?: string;
  animated?: boolean;
  withText?: boolean;
  textClassName?: string;
  variant?: 'full' | 'compact' | 'icon' | 'sidebar';
}

/**
 * KYRON AI — Geometric Neural Core Emblem
 *
 * Design Language:
 * - Precision octagonal dark neural core housing a symmetrical K-shaped vector spine & twin neural branches
 * - Interconnected luminous neural nodes anchoring the K geometry
 * - Deep Electric Violet (#7C3AED / #5B21B6) primary palette with crisp Cyan (#22D3EE) signal accents
 * - Legible down to 16px favicon and crisp up to hero splash sizes
 */
export const KyronLogo: React.FC<KyronLogoProps> = ({
  size = 'md',
  className = '',
  animated = true,
  withText = false,
  textClassName = '',
  variant = 'icon',
}) => {
  let pxSize = 36;
  if (typeof size === 'number') {
    pxSize = size;
  } else {
    switch (size) {
      case 'xs':
        pxSize = 20;
        break;
      case 'sm':
        pxSize = 28;
        break;
      case 'md':
        pxSize = 36;
        break;
      case 'lg':
        pxSize = 56;
        break;
      case 'xl':
        pxSize = 84;
        break;
    }
  }

  const showWordmark = withText || variant === 'full' || variant === 'sidebar';
  const uid = React.useId().replace(/:/g, '');

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <div
        className="relative shrink-0 flex items-center justify-center group"
        style={{ width: pxSize, height: pxSize }}
      >
        <svg
          viewBox="0 0 100 100"
          width={pxSize}
          height={pxSize}
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`relative z-10 ${
            animated ? 'transition-transform duration-300 ease-out group-hover:scale-[1.04]' : ''
          }`}
        >
          <defs>
            <linearGradient id={`kyronCoreBg-${uid}`} x1="10" y1="8" x2="90" y2="92" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1E1042" />
              <stop offset="55%" stopColor="#0C0A1D" />
              <stop offset="100%" stopColor="#160D33" />
            </linearGradient>

            <linearGradient id={`kyronBorder-${uid}`} x1="8" y1="8" x2="92" y2="92" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#8B5CF6" />
              <stop offset="55%" stopColor="#6D28D9" />
              <stop offset="100%" stopColor="#22D3EE" />
            </linearGradient>

            <linearGradient id={`kyronViolet-${uid}`} x1="28" y1="22" x2="72" y2="78" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#C4B5FD" />
              <stop offset="45%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#5B21B6" />
            </linearGradient>

            <linearGradient id={`kyronCyan-${uid}`} x1="42" y1="50" x2="76" y2="24" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#7C3AED" />
              <stop offset="60%" stopColor="#06B6D4" />
              <stop offset="100%" stopColor="#67E8F9" />
            </linearGradient>
          </defs>

          {/* Outer Precision Neural Octagon Frame */}
          <path
            d="M32 8 H68 L92 32 V68 L68 92 H32 L8 68 V32 Z"
            fill={`url(#kyronCoreBg-${uid})`}
            stroke={`url(#kyronBorder-${uid})`}
            strokeWidth="3.2"
            strokeLinejoin="round"
          />

          {/* Subtle Inner Geometric Lattice Ring */}
          <path
            d="M35 16 H65 L84 35 V65 L65 84 H35 L16 65 V35 Z"
            stroke="#7C3AED"
            strokeOpacity="0.28"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />

          {/* Interconnected Neural Pathways (Back Mesh) */}
          <path
            d="M34 26 L68 26 M34 74 L68 74 M24 50 L44 50"
            stroke="#8B5CF6"
            strokeOpacity="0.26"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* Symmetrical 'K' Neural Spine */}
          <path
            d="M34 26 V74"
            stroke={`url(#kyronViolet-${uid})`}
            strokeWidth="7.5"
            strokeLinecap="round"
          />

          {/* Upper Symmetrical Wing (Fulcrum -> Top-Right Node) */}
          <path
            d="M42 50 L68 26"
            stroke={`url(#kyronCyan-${uid})`}
            strokeWidth="7"
            strokeLinecap="round"
          />

          {/* Lower Symmetrical Wing (Fulcrum -> Bottom-Right Node) */}
          <path
            d="M42 50 L68 74"
            stroke={`url(#kyronViolet-${uid})`}
            strokeWidth="7"
            strokeLinecap="round"
          />

          {/* Interconnected Neural Nodes */}
          <circle cx="34" cy="26" r="4.6" fill="#DDD6FE" stroke="#4C1D95" strokeWidth="1.5" />
          <circle cx="34" cy="74" r="4.6" fill="#DDD6FE" stroke="#4C1D95" strokeWidth="1.5" />
          <circle cx="68" cy="26" r="5.2" fill="#22D3EE" stroke="#083344" strokeWidth="1.5" />
          <circle cx="68" cy="74" r="5" fill="#A78BFA" stroke="#2E1065" strokeWidth="1.5" />

          {/* Central Synaptic Nexus Core */}
          <circle cx="42" cy="50" r="6.2" fill="#0C0A1D" stroke="#22D3EE" strokeWidth="2.4" />
          <circle cx="42" cy="50" r="2.6" fill="#F5F3FF" />
        </svg>
      </div>

      {showWordmark && (
        <div className="flex flex-col">
          <span
            className={`font-black tracking-tight text-slate-900 dark:text-white font-display whitespace-nowrap ${
              textClassName || (variant === 'compact' ? 'text-sm' : 'text-base sm:text-lg')
            }`}
          >
            KYRON <span className="text-violet-600 dark:text-violet-400">AI</span>
          </span>
          {variant !== 'compact' && (
            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium tracking-wide -mt-0.5 whitespace-nowrap">
              Neural Intelligence
            </span>
          )}
        </div>
      )}
    </div>
  );
};

interface KyronLoaderProps {
  label?: string;
  size?: number;
}

/**
 * Custom Neural Core Streaming / Thinking Animation built from the KYRON emblem
 */
export const KyronLoader: React.FC<KyronLoaderProps> = ({
  label = 'Synthesizing response...',
  size = 22,
}) => {
  return (
    <div className="inline-flex items-center gap-2.5 text-xs font-medium text-violet-700 dark:text-violet-300">
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <path
          d="M13 4 H27 L36 13 V27 L27 36 H13 L4 27 V13 Z"
          stroke="#7C3AED"
          strokeOpacity="0.35"
          strokeWidth="2"
        />
        <path
          d="M14 11 V29 M17 20 L27 11 M17 20 L27 29"
          stroke="#8B5CF6"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="27" cy="11" r="2.6" fill="#22D3EE" className="kyron-node-pulse" />
        <circle cx="17" cy="20" r="2.4" fill="#A78BFA" />
        <circle cx="27" cy="29" r="2.4" fill="#7C3AED" className="kyron-node-pulse-delay" />
      </svg>
      <span className="font-mono text-[11px] tracking-tight">{label}</span>
    </div>
  );
};
