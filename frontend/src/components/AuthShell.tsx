import type { ReactNode } from 'react';
import BotLogo from './BotLogo';
import { CheckCircle2, Mail, MessageCircle, MessageSquare, Phone, ShieldCheck, Sparkles } from 'lucide-react';

interface Props {
  children: ReactNode;
}

const channelChips = [
  { icon: MessageCircle, label: 'WhatsApp', classes: 'bg-green-500 text-white', pos: 'left-[8%] top-[18%]', delay: '0s' },
  { icon: Mail, label: 'Gmail', classes: 'bg-white text-red-600', pos: 'right-[10%] top-[26%]', delay: '0.8s' },
  { icon: MessageSquare, label: 'SMS', classes: 'bg-sky-500 text-white', pos: 'left-[14%] bottom-[24%]', delay: '1.6s' },
  { icon: Mail, label: 'Outlook', classes: 'bg-blue-600 text-white', pos: 'right-[16%] bottom-[32%]', delay: '2.2s' },
  { icon: Phone, label: 'Calls', classes: 'bg-amber-400 text-amber-900', pos: 'right-[30%] top-[10%]', delay: '1.2s' },
];

const points = [
  'AI agent that chats like your best rep — on WhatsApp, email and SMS',
  'Automatic lead qualification, requirements and follow-ups',
  'Your knowledge, your tone, your rules — ready in minutes',
];

// Split-screen auth layout: premium wallpaper panel (channel icons, trust
// psychology) beside a clean form card. Collapses to a compact hero on mobile.
export default function AuthShell({ children }: Props) {
  return (
    <div className="flex min-h-dvh w-full bg-white">
      {/* Wallpaper / brand panel */}
      <div className="relative hidden w-[46%] shrink-0 overflow-hidden bg-gradient-to-br from-violet-700 via-indigo-700 to-emerald-600 text-white lg:flex lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <div className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
        <div className="absolute -bottom-32 -right-16 h-96 w-96 rounded-full bg-emerald-300/20 blur-3xl" aria-hidden="true" />
        <div className="absolute right-[22%] top-[38%] h-40 w-40 rounded-full border border-white/15" aria-hidden="true" />
        <div className="absolute left-[30%] bottom-[14%] h-24 w-24 rounded-full border border-white/10" aria-hidden="true" />

        {channelChips.map((chip) => (
          <div
            key={chip.label}
            className={`halo-float absolute flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold shadow-lg shadow-black/10 ${chip.classes} ${chip.pos}`}
            style={{ animationDelay: chip.delay }}
            aria-hidden="true"
          >
            <chip.icon size={15} />
            {chip.label}
          </div>
        ))}

        <div className="relative flex items-center gap-3">
          <BotLogo size={52} />
          <div>
            <p className="halo-display text-2xl font-extrabold tracking-tight">Halo Halo</p>
            <p className="text-xs font-medium uppercase tracking-widest text-white/70">AI Lead Assistant</p>
          </div>
        </div>

        <div className="relative max-w-md">
          <p className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15">
            <Sparkles size={22} />
          </p>
          <h1 className="halo-display text-4xl font-extrabold leading-tight tracking-tight xl:text-5xl">
            Every hello, handled beautifully.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-white/85">
            Halo Halo greetings your leads on WhatsApp, email and SMS — answers questions, collects details and
            follows up, so no buyer waits and no lead goes cold.
          </p>
          <ul className="mt-7 space-y-3">
            {points.map((point) => (
              <li key={point} className="flex items-start gap-2.5 text-sm text-white/90">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-300" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative flex items-center gap-2 text-xs text-white/70">
          <ShieldCheck size={15} className="shrink-0" />
          Encrypted credentials · Your data stays in your workspace · Cancel anytime
        </p>
      </div>

      {/* Form side */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative flex items-center gap-3 overflow-hidden bg-gradient-to-r from-violet-700 via-indigo-700 to-emerald-600 px-5 py-5 text-white lg:hidden">
          <div className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10 blur-xl" aria-hidden="true" />
          <BotLogo size={44} className="relative shrink-0" />
          <div className="relative min-w-0">
            <p className="halo-display truncate text-xl font-extrabold tracking-tight">Halo Halo</p>
            <p className="truncate text-xs text-white/80">Every hello, handled beautifully.</p>
          </div>
          <div className="relative ml-auto flex shrink-0 gap-1.5" aria-hidden="true">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-green-500"><MessageCircle size={15} /></span>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-white text-red-600"><Mail size={15} /></span>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-sky-500"><MessageSquare size={15} /></span>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-8 sm:px-8 sm:py-10">
          <div className="w-full max-w-md">{children}</div>
        </div>
      </div>
    </div>
  );
}
