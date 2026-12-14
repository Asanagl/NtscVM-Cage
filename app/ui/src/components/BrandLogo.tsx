import React, { useId } from 'react';

interface BrandLogoProps {
  size?: 'md' | 'sm';
  className?: string;
}

/**
 * Square vertical-bar cage + classic sitting Linux Penguin (Tux) mark:
 * 48x48 in the desktop sidebar (`size="md"`), 32x32 in the compact mobile topbar (`size="sm"`).
 */
export const BrandLogo: React.FC<BrandLogoProps> = React.memo(({ size = 'md', className }) => {
  const clipId = useId();
  const markClass =
    size === 'sm' ? 'brand-mark brand-mark-sm' : 'brand-mark';

  return (
    <div
      className={className ? `${markClass} ${className}` : markClass}
      data-testid={size === 'sm' ? 'brand-logo-sm' : 'brand-logo'}
      aria-hidden="true"
    >
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 128 128"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="8" y="8" width="112" height="112" rx="18" />
          </clipPath>
        </defs>

        {/* Soft off-white minimalist interior */}
        <rect x="8" y="8" width="112" height="112" rx="18" fill="#F4F4F5" />

        <g clipPath={`url(#${clipId})`}>
          {/* Classic sitting Linux Tux silhouette */}
          <path
            d="M 64 20
               C 75 20 81 28 81 40
               C 81 48 86 57 93 69
               C 99 79 100 88 94 94
               C 89 98 84 95 81 91
               C 79 98 73 103 64 103
               C 55 103 49 98 47 91
               C 44 95 39 98 34 94
               C 28 88 29 79 35 69
               C 42 57 47 48 47 40
               C 47 28 53 20 64 20 Z"
            fill="#111113"
          />

          {/* Plump white pear-shaped belly */}
          <path
            d="M 64 52.5
               C 74 52.5 82.5 64.5 82.5 81
               C 82.5 94.5 75 102 64 102
               C 53 102 45.5 94.5 45.5 81
               C 45.5 64.5 54 52.5 64 52.5 Z"
            fill="#FFFFFF"
          />

          {/* Tux inward-sweeping flipper overlays */}
          <path
            d="M 46.5 54 C 41.5 63 36.5 73 35.5 83 C 35 88 38.5 91.5 42.5 89.5 C 45.5 88 47 83 47.5 76"
            fill="#111113"
          />
          <path
            d="M 81.5 54 C 86.5 63 91.5 73 92.5 83 C 93 88 89.5 91.5 85.5 89.5 C 82.5 88 81 83 80.5 76"
            fill="#111113"
          />

          {/* Splayed webbed golden-yellow feet */}
          <path
            d="M 48 92
               C 42 91 34 93 29 97.5
               C 25.5 100.8 27 105.5 31.5 106.5
               C 29.5 109.5 33 113 38.5 112
               C 41.5 114.2 47 113.5 50 110.5
               C 54.5 108.5 56 102 53.5 96.5
               C 52 93.8 50 92.4 48 92 Z"
            fill="#FBBF24"
            stroke="#B45309"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M 80 92
               C 86 91 94 93 99 97.5
               C 102.5 100.8 101 105.5 96.5 106.5
               C 98.5 109.5 95 113 89.5 112
               C 86.5 114.2 81 113.5 78 110.5
               C 73.5 108.5 72 102 74.5 96.5
               C 76 93.8 78 92.4 80 92 Z"
            fill="#FBBF24"
            stroke="#B45309"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />

          {/* Flipper tips resting over upper feet edges */}
          <path
            d="M 45.5 86 C 48 90.5 46.5 95.5 42 95.5 C 38.5 95.5 36.5 92 38 88 Z"
            fill="#111113"
          />
          <path
            d="M 82.5 86 C 80 90.5 81.5 95.5 86 95.5 C 89.5 95.5 91.5 92 90 88 Z"
            fill="#111113"
          />

          {/* Expressive close-set Tux eyes between bars 2 & 3 */}
          <ellipse cx="59.6" cy="38.8" rx="3.7" ry="5.1" fill="#FFFFFF" />
          <ellipse cx="68.4" cy="38.8" rx="3.7" ry="5.1" fill="#FFFFFF" />
          <ellipse cx="60.8" cy="39.5" rx="1.9" ry="2.5" fill="#111113" />
          <ellipse cx="67.2" cy="39.5" rx="1.9" ry="2.5" fill="#111113" />
          <circle cx="60.0" cy="38.2" r="0.8" fill="#FFFFFF" />
          <circle cx="66.5" cy="38.2" r="0.8" fill="#FFFFFF" />

          {/* Plump smiling golden beak */}
          <path
            d="M 64 43.2
               C 69.2 43.2 73 46.0 73 49.0
               C 73 52.3 69.0 55.8 64 55.8
               C 59.0 55.8 55 52.3 55 49.0
               C 55 46.0 58.8 43.2 64 43.2 Z"
            fill="#FBBF24"
            stroke="#B45309"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M 56.6 49.2 Q 64 53.6 71.4 49.2"
            stroke="#B45309"
            strokeWidth="1.3"
            strokeLinecap="round"
            fill="none"
          />

          {/* Soft separation halo + 4 evenly spaced vertical cage bars */}
          <path
            d="M 32.2 10 V 118 M 53.4 10 V 118 M 74.6 10 V 118 M 95.8 10 V 118"
            stroke="#F4F4F5"
            strokeWidth="7.0"
            strokeOpacity="0.72"
          />
          <path
            d="M 32.2 10 V 118 M 53.4 10 V 118 M 74.6 10 V 118 M 95.8 10 V 118"
            stroke="#27272A"
            strokeWidth="4.4"
          />
        </g>

        {/* Bold rounded-square cage frame + dark-mode subtle outer edge */}
        <rect x="6" y="6" width="116" height="116" rx="20" fill="none" stroke="#18181B" strokeWidth="10" />
        <rect x="1.5" y="1.5" width="125" height="125" rx="22" fill="none" stroke="#3F3F46" strokeWidth="1" strokeOpacity="0.6" />
        <rect x="11" y="11" width="106" height="106" rx="15" fill="none" stroke="#3F3F46" strokeWidth="1" />
      </svg>
    </div>
  );
});

BrandLogo.displayName = 'BrandLogo';
