import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import BotLogo from './BotLogo';
import { GmailIcon, WhatsAppIcon } from './BrandIcons';
import { MessageSquare } from 'lucide-react';

interface Props {
  children: ReactNode;
}

const chips = [
  {
    label: 'WhatsApp',
    classes: 'left-[6%] top-[16%]',
    delay: '0s',
    circle: 'bg-[#25D366] text-white',
    render: <WhatsAppIcon size={22} />,
  },
  {
    label: 'Gmail',
    classes: 'right-[7%] top-[22%]',
    delay: '0.9s',
    circle: 'bg-white text-[#EA4335] ring-1 ring-gray-100',
    render: <GmailIcon size={20} />,
  },
  {
    label: 'SMS',
    classes: 'left-[10%] bottom-[18%]',
    delay: '1.7s',
    circle: 'bg-rose-500 text-white',
    render: <MessageSquare size={20} />,
  },
  {
    label: 'Email',
    classes: 'right-[12%] bottom-[12%]',
    delay: '2.4s',
    circle: 'bg-emerald-700 text-white',
    render: <span className="text-sm font-extrabold">@</span>,
  },
];

// Minimal, calm auth shell: soft rose wash, brand header, one white card.
// Floating channel chips (real WhatsApp/Gmail glyphs) add life on desktop
// without cluttering the form.
export default function AuthShell({ children }: Props) {
  return (
    <div
      className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4 py-10"
      style={{
        background:
          'radial-gradient(720px 460px at 12% -10%, rgba(215,138,156,0.30), transparent 60%), radial-gradient(640px 420px at 92% 105%, rgba(199,123,140,0.22), transparent 60%), linear-gradient(160deg, #FDF3F5 0%, #FBEDF0 45%, #FFFFFF 100%)',
      }}
    >
      <div className="absolute -left-28 top-1/3 h-72 w-72 rounded-full bg-emerald-200/40 blur-3xl" aria-hidden="true" />
      <div className="absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-emerald-200/30 blur-3xl" aria-hidden="true" />

      {chips.map((chip) => (
        <div
          key={chip.label}
          className={`halo-float absolute hidden items-center gap-2.5 rounded-full bg-white/85 py-2 pl-2 pr-4 shadow-lg shadow-rose-900/5 ring-1 ring-rose-100 backdrop-blur lg:flex ${chip.classes}`}
          style={{ animationDelay: chip.delay }}
          aria-hidden="true"
        >
          <span className={`grid h-9 w-9 place-items-center rounded-full ${chip.circle}`}>{chip.render}</span>
          <span className="text-xs font-bold text-rose-950">{chip.label}</span>
        </div>
      ))}

      <div className="relative w-full max-w-[430px]">
        <div className="mb-6 text-center">
          <BotLogo size={76} className="mx-auto drop-shadow-lg shadow-rose-600/20" />
          <h2 className="halo-display mt-4 text-[28px] font-extrabold tracking-tight text-rose-950">
            Halo <span className="text-rose-600">Halo</span>
          </h2>
          <p className="mt-1 text-sm text-rose-900/55">Every hello, handled beautifully.</p>
        </div>

        <div className="rounded-[24px] border border-rose-100/80 bg-white p-7 shadow-[0_24px_60px_-24px_rgba(190,24,93,0.35)] sm:p-8">
          {children}
        </div>

        <p className="mt-5 text-center text-xs text-rose-900/40">
          Secure sign-in · Your workspace stays private · Cancel anytime
          <span className="mx-2">·</span>
          <Link to="/privacy" className="font-semibold text-rose-600 hover:underline">Privacy</Link>
          <span className="mx-1.5">·</span>
          <Link to="/terms" className="font-semibold text-rose-600 hover:underline">Terms</Link>
        </p>
      </div>
    </div>
  );
}
