interface Props {
  size?: number;
  className?: string;
}

// Halo Halo bot mark (Concept T · Duo): a mint bot peeking behind the main
// assistant — AI + your team together — both wearing headphones, front bot
// in a minimal suit. All jade grades.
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
      <rect width="64" height="64" rx="16" fill="#059669" />
      <circle cx="54" cy="10" r="9" fill="#34D399" opacity="0.5" />

      {/* Back bot */}
      <rect x="12" y="16" width="26" height="22" rx="9" fill="#34D399" opacity="0.75" />
      <path d="M16 27v-4a9 9 0 0 1 18 0v4" fill="none" stroke="#ECFDF5" strokeWidth="3" strokeLinecap="round" />
      <circle cx="20.5" cy="28" r="2" fill="#064E3B" />
      <circle cx="29.5" cy="28" r="2" fill="#064E3B" />

      {/* Front bot suit */}
      <path d="M26 64v-6c0-5 4-8.5 9-9.2l4 3.2 4-3.2c5 0.7 9 4.2 9 9.2v6H26Z" fill="#064E3B" />

      {/* Front head */}
      <rect x="24" y="24" width="30" height="26" rx="11" fill="#ffffff" />
      <path d="M28 36v-6a11 11 0 0 1 22 0v6" fill="none" stroke="#064E3B" strokeWidth="3.6" strokeLinecap="round" />
      <rect x="20.5" y="32" width="6.5" height="12" rx="3.25" fill="#064E3B" />
      <rect x="51" y="32" width="6.5" height="12" rx="3.25" fill="#064E3B" />
      <circle cx="33" cy="37" r="2.8" fill="#064E3B" />
      <circle cx="45" cy="37" r="2.8" fill="#064E3B" />
      <path
        d="M33 44c1.8 2 3.8 3 6 3s4.2-1 6-3"
        stroke="#059669"
        strokeWidth="2.8"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
