import { useId } from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md';
  showWordmark?: boolean;
  className?: string;
}

export function BrandLogo({
  size = 'md',
  showWordmark = true,
  className = '',
}: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `sb-bg-${uid}`;
  const goldId = `sb-gold-${uid}`;
  const starId = `sb-star-${uid}`;

  const iconDims = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const textSize = size === 'sm' ? 'text-lg' : 'text-lg sm:text-xl';

  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none ${className}`}>
      <svg
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
        className={`${iconDims} shrink-0 drop-shadow-[0_2px_8px_rgba(212,175,55,0.22)] transition-transform duration-200 group-hover:scale-[1.04]`}
      >
        <defs>
          <linearGradient id={bgId} x1="8" y1="3" x2="32" y2="37" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#192847" />
            <stop offset="55%" stopColor="#0E1526" />
            <stop offset="100%" stopColor="#07090E" />
          </linearGradient>
          <linearGradient id={goldId} x1="8" y1="4" x2="32" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F6E6A9" />
            <stop offset="48%" stopColor="#D4AF37" />
            <stop offset="100%" stopColor="#9A7519" />
          </linearGradient>
          <linearGradient id={starId} x1="14" y1="11" x2="26" y2="25" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FAF0CA" />
            <stop offset="60%" stopColor="#E8C966" />
            <stop offset="100%" stopColor="#C59B27" />
          </linearGradient>
        </defs>

        {/* Outer Heraldic Discovery Pin */}
        <path
          d="M20 3C28.8 3 35.5 9.6 35.5 18.2C35.5 26.2 25.6 33.7 20 37.5C14.4 33.7 4.5 26.2 4.5 18.2C4.5 9.6 11.2 3 20 3Z"
          fill={`url(#${bgId})`}
          stroke={`url(#${goldId})`}
          strokeWidth="1.9"
        />

        {/* Inner Precision Reticle Ring (Silver) */}
        <circle
          cx="20"
          cy="18.2"
          r="8.8"
          stroke="#CBD5E1"
          strokeOpacity="0.65"
          strokeWidth="1.15"
        />

        {/* Cardinal Targeting Ticks */}
        <path
          d="M20 7.4V10.1M20 26.3V29M9.2 18.2H11.9M28.1 18.2H30.8"
          stroke="#E8C966"
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* 4-Point Compass / Discovery Star */}
        <path
          d="M20 11L22.1 16.1L27.2 18.2L22.1 20.3L20 25.4L17.9 20.3L12.8 18.2L17.9 16.1Z"
          fill={`url(#${starId})`}
        />

        {/* Core Pinpoint */}
        <circle cx="20" cy="18.2" r="1.75" fill="#08090D" stroke="#FAF0CA" strokeWidth="0.9" />
      </svg>

      {showWordmark && (
        <span className={`font-display ${textSize} font-bold tracking-[0.09em] leading-none`}>
          <span className="text-[#F5F2EB] group-hover:text-white transition-colors">SERVER</span>{' '}
          <span className="text-[#E8C966] group-hover:text-[#F4E3A1] transition-colors">BUL</span>
        </span>
      )}
    </span>
  );
}
