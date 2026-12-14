import React from 'react';

interface BrandLogoProps {
  size?: 'md' | 'sm';
  className?: string;
}

/**
 * Caged Linux Penguin (Tux) mark: 48x48 in the desktop sidebar (`size="md"`),
 * 32x32 in the compact mobile topbar (`size="sm"`).
 */
export const BrandLogo: React.FC<BrandLogoProps> = React.memo(({ size = 'md', className }) => {
  const iconSize = size === 'sm' ? 24 : 36;
  const markClass =
    size === 'sm' ? 'brand-mark brand-mark-sm' : 'brand-mark';

  return (
    <div
      className={className ? `${markClass} ${className}` : markClass}
      data-testid={size === 'sm' ? 'brand-logo-sm' : 'brand-logo'}
      aria-hidden="true"
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Linux Penguin (Tux) silhouette */}
        <ellipse
          cx="10"
          cy="20.5"
          rx="1.9"
          ry="4.1"
          transform="rotate(16 10 20.5)"
          fill="currentColor"
        />
        <ellipse
          cx="22"
          cy="20.5"
          rx="1.9"
          ry="4.1"
          transform="rotate(-16 22 20.5)"
          fill="currentColor"
        />
        <ellipse cx="16" cy="20.4" rx="5.4" ry="5.1" fill="currentColor" />
        <circle cx="16" cy="13.1" r="3.8" fill="currentColor" />
        <ellipse cx="16" cy="20.9" rx="3.1" ry="3.7" fill="var(--accent-primary)" />
        <circle cx="14.6" cy="12.3" r="0.65" fill="var(--accent-primary)" />
        <circle cx="17.4" cy="12.3" r="0.65" fill="var(--accent-primary)" />
        <path d="M14.4 13.7 Q16 15.2 17.6 13.7 Q16 13 14.4 13.7 Z" fill="#f59e0b" />
        <ellipse cx="13.6" cy="25.9" rx="1.5" ry="0.8" fill="#f59e0b" />
        <ellipse cx="18.4" cy="25.9" rx="1.5" ry="0.8" fill="#f59e0b" />
        {/* Dome Cage Bars in front of Tux */}
        <path
          d="M9.2 6.8V27.2 M12.2 5V27.2 M19.8 5V27.2 M22.8 6.8V27.2"
          stroke="var(--accent-primary)"
          strokeWidth="2.3"
        />
        <path
          d="M9.2 6.8V27.2 M12.2 5V27.2 M19.8 5V27.2 M22.8 6.8V27.2"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <circle cx="16" cy="3.7" r="1.3" stroke="currentColor" strokeWidth="1.3" />
        <path
          d="M5.5 27.2V14.5a10.5 10.5 0 0 1 21 0v12.7Z"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
});

BrandLogo.displayName = 'BrandLogo';
