interface Props {
  size?: number;
  className?: string;
}

// Halo Halo bot mark: velvet-rose gradient squircle, pale-rose halo, friendly bot
// face inside a chat bubble. Designed to read clearly from 16px to 96px.
export default function BotLogo({ size = 40, className = '' }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role="img"
      aria-label="Halo Halo bot logo"
    >
      <defs>
        <linearGradient id="halo-logo-grad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F0C9D1" />
          <stop offset="0.52" stopColor="#C97B8C" />
          <stop offset="1" stopColor="#A85D6E" />
        </linearGradient>
        <linearGradient id="halo-logo-gold" x1="14" y1="6" x2="50" y2="18" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFE4E6" />
          <stop offset="1" stopColor="#FDA4AF" />
        </linearGradient>
      </defs>

      <rect width="64" height="64" rx="16" fill="url(#halo-logo-grad)" />
      <circle cx="18" cy="12" r="10" fill="#ffffff" opacity="0.14" />
      <circle cx="54" cy="56" r="12" fill="#ffffff" opacity="0.10" />

      {/* Halo */}
      <ellipse
        cx="32"
        cy="12.5"
        rx="13"
        ry="4.4"
        fill="none"
        stroke="url(#halo-logo-gold)"
        strokeWidth="3.2"
        transform="rotate(-8 32 12.5)"
      />

      {/* Antenna */}
      <path d="M32 16v5" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />

      {/* Ears */}
      <rect x="10.5" y="34" width="5.5" height="10" rx="2.75" fill="#ffffff" opacity="0.92" />
      <rect x="48" y="34" width="5.5" height="10" rx="2.75" fill="#ffffff" opacity="0.92" />

      {/* Head / chat bubble */}
      <rect x="16" y="21" width="32" height="26" rx="10" fill="#ffffff" />
      <path d="M26 46.4 32 54l6-7.6" fill="#ffffff" />

      {/* Face */}
      <circle cx="26" cy="33" r="3" fill="#7E3B47" />
      <circle cx="38" cy="33" r="3" fill="#7E3B47" />
      <path
        d="M26 40.2c1.8 2 3.8 3 6 3s4.2-1 6-3"
        stroke="#B76E79"
        strokeWidth="2.8"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="20.8" cy="38" r="1.8" fill="#F9A8D4" opacity="0.85" />
      <circle cx="43.2" cy="38" r="1.8" fill="#F9A8D4" opacity="0.85" />
    </svg>
  );
}
