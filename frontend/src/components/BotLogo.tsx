interface Props {
  size?: number;
  className?: string;
}

// Halo Halo bot mark: jade-gradient squircle, headphone-wearing bot head in
// a chat bubble, and a minimal jade suit with shirt and tie. All jade grades.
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
          <stop offset="0" stopColor="#A7F3D0" />
          <stop offset="0.45" stopColor="#34D399" />
          <stop offset="0.75" stopColor="#059669" />
          <stop offset="1" stopColor="#047857" />
        </linearGradient>
      </defs>

      <rect width="64" height="64" rx="16" fill="url(#halo-logo-grad)" />
      <circle cx="18" cy="12" r="10" fill="#ffffff" opacity="0.16" />
      <circle cx="54" cy="56" r="12" fill="#ffffff" opacity="0.10" />

      {/* Suit body */}
      <path d="M13 64v-5c0-6.5 5-11 12-12.2L32 52l7-5.2c7 1.2 12 5.7 12 12.2v5H13Z" fill="#064E3B" />
      {/* Shirt */}
      <path d="M26.5 46.8 32 54l5.5-7.2-1.7 9.2h-7.6l-1.7-9.2Z" fill="#ffffff" />
      {/* Tie */}
      <path d="M32 51.5 30.1 54l1 6.8.9 2.1.9-2.1 1-6.8L32 51.5Z" fill="#00A86B" />

      {/* Headphone band (behind head) */}
      <path d="M18.5 36v-6a13.5 13.5 0 0 1 27 0v6" fill="none" stroke="#064E3B" strokeWidth="4.5" strokeLinecap="round" />

      {/* Head */}
      <rect x="17" y="19" width="30" height="26" rx="10" fill="#ffffff" />

      {/* Ear cups */}
      <rect x="12.5" y="30" width="7" height="13" rx="3.5" fill="#064E3B" />
      <rect x="44.5" y="30" width="7" height="13" rx="3.5" fill="#064E3B" />
      <circle cx="16" cy="36.5" r="1.7" fill="#34D399" />
      <circle cx="48" cy="36.5" r="1.7" fill="#34D399" />

      {/* Face */}
      <circle cx="26" cy="31.5" r="3" fill="#064E3B" />
      <circle cx="38" cy="31.5" r="3" fill="#064E3B" />
      <path
        d="M26 39c1.8 2 3.8 3 6 3s4.2-1 6-3"
        stroke="#00A86B"
        strokeWidth="2.8"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="20.8" cy="36.5" r="1.8" fill="#A7F3D0" />
      <circle cx="43.2" cy="36.5" r="1.8" fill="#A7F3D0" />
    </svg>
  );
}
