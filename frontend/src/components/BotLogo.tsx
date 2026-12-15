interface Props {
  size?: number;
  className?: string;
}

// Halo Halo bot mark: gradient rounded tile with a friendly assistant face.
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
          <stop stopColor="#7C3AED" />
          <stop offset="0.55" stopColor="#4F46E5" />
          <stop offset="1" stopColor="#059669" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#halo-logo-grad)" />
      <circle cx="20" cy="14" r="10" fill="#ffffff" opacity="0.10" />
      <circle cx="52" cy="54" r="13" fill="#ffffff" opacity="0.10" />
      <path d="M32 14v7" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="32" cy="11" r="3.2" fill="#ffffff" />
      <rect x="15" y="21" width="34" height="27" rx="10" fill="#ffffff" />
      <circle cx="25.5" cy="33" r="3" fill="#4F46E5" />
      <circle cx="38.5" cy="33" r="3" fill="#4F46E5" />
      <path d="M25 41.5c2.2 2.4 4.6 3.6 7 3.6s4.8-1.2 7-3.6" stroke="#059669" strokeWidth="3" strokeLinecap="round" fill="none" />
      <path d="M10 32h5M49 32h5" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" opacity="0.9" />
    </svg>
  );
}
