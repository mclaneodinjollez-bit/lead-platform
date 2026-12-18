import { Link } from 'react-router-dom';
import BotLogo from '../components/BotLogo';
import { GmailIcon, WhatsAppIcon } from '../components/BrandIcons';
import { SUPPORT_URL } from '../config/support';
import {
  ArrowRight,
  BookOpen,
  Bot,
  CalendarClock,
  Check,
  Crown,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';

const features = [
  {
    icon: Bot,
    title: 'AI agents with roles',
    text: 'Sales, support, booking and consultant agents — each with its own tone, language, instructions and knowledge. Activate whoever should be talking to leads right now.',
  },
  {
    icon: BookOpen,
    title: 'Your knowledge, your voice',
    text: 'Teach your agent with FAQs and files — PDFs, price lists, photos and videos — plus your business story, services, questions and automation rules.',
  },
  {
    icon: Target,
    title: 'Leads qualified automatically',
    text: 'Halo Halo greets each incoming lead, collects the qualifying details you configure, and can send the right requirements for their product — even from a free-text message.',
  },
  {
    icon: CalendarClock,
    title: 'Follow-ups that stay on schedule',
    text: 'Scheduled follow-ups on WhatsApp, email and SMS — inside the 24-hour window or with approved templates — with delivery status and a human takeover path. Pending follow-ups are paused when a lead replies or opts out.',
  },
  {
    icon: Zap,
    title: 'Automation rules',
    text: 'Keyword-to-reply, hand-to-human and send-requirements rules for the moments that should run the same way every time. No AI key required for these.',
  },
  {
    icon: ShieldCheck,
    title: 'Access you can control',
    text: 'Workspace admin and team roles, provider credentials encrypted when saved in Settings, opt-out handling and an audit log of key actions in your workspace.',
  },
];

// Keep these in step with PLANS in backend/src/services/subscription.ts: the
// Subscription page is the source of truth for limits and feature wording.
const plans = [
  { name: 'Free Trial', price: 'Free', period: '14 days', features: ['1 AI agent', '100 leads', 'WhatsApp, Email & SMS', 'Knowledge base'] },
  { name: 'Starter', price: '$19', period: '/ month', features: ['3 AI agents', '500 leads', '3 team members', 'Automation rules'] },
  { name: 'Growth', price: '$49', period: '/ month', features: ['Unlimited agents', '5,000 leads', '10 team members', '500 knowledge files'] },
  { name: 'Pro', price: '$99', period: '/ month', features: ['Unlimited leads, team members, agents & knowledge files', 'Priority support'] },
];

export default function Landing() {
  return (
    <div className="min-h-dvh bg-white text-gray-900">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-emerald-100/70 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <BotLogo size={38} />
            <span className="halo-display text-lg font-extrabold tracking-tight">
              Halo <span className="text-emerald-700">Halo</span>
            </span>
          </Link>
          <nav className="ml-6 hidden items-center gap-5 text-sm font-medium text-gray-600 md:flex">
            <a href="#features" className="hover:text-emerald-700">Features</a>
            <a href="#how" className="hover:text-emerald-700">How it works</a>
            <a href="#pricing" className="hover:text-emerald-700">Pricing</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/login" className="rounded-full px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-emerald-50 hover:text-emerald-700">
              Sign in
            </Link>
            <Link
              to="/register"
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-emerald-600 to-emerald-800 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-emerald-500/25 transition-all hover:from-emerald-700 hover:to-emerald-900"
            >
              Start free <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </header>

      <main>
      {/* Hero */}
      <section
        className="relative overflow-hidden"
        style={{
          background:
            'radial-gradient(760px 460px at 10% -10%, rgba(52,211,153,0.35), transparent 60%), radial-gradient(640px 420px at 95% 10%, rgba(16,185,129,0.20), transparent 60%), linear-gradient(180deg, #F0FDF9 0%, #FFFFFF 78%)',
        }}
      >
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 px-4 pb-16 pt-12 sm:px-6 sm:pt-16 lg:grid-cols-2 lg:pb-24">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700 shadow-sm">
              <Sparkles size={13} /> AI assistant for WhatsApp · Email · SMS
            </p>
            <h1 className="halo-display mt-5 text-4xl font-extrabold leading-[1.08] tracking-tight text-gray-950 sm:text-5xl">
              Every hello, handled <span className="bg-gradient-to-r from-emerald-600 to-emerald-800 bg-clip-text text-transparent">beautifully.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-gray-600 sm:text-lg">
              Halo Halo receives your leads' messages, answers from the knowledge you provide, collects the details
              you configure, sends requirements and schedules follow-ups — so routine questions get handled even
              when your team is busy.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <Link
                to="/register"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-600 to-emerald-800 px-6 text-sm font-bold text-white shadow-lg shadow-emerald-500/30 transition-all hover:from-emerald-700 hover:to-emerald-900"
              >
                Start your free trial <ArrowRight size={16} />
              </Link>
              <a
                href="#how"
                className="inline-flex h-12 items-center justify-center rounded-full border border-emerald-200 bg-white px-6 text-sm font-bold text-emerald-700 shadow-sm transition-colors hover:bg-emerald-50"
              >
                See how it works
              </a>
            </div>
            <div className="mt-7 flex flex-wrap items-center gap-2.5 text-xs font-semibold text-gray-500">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 shadow-sm ring-1 ring-gray-100">
                <WhatsAppIcon size={15} className="text-emerald-700" /> WhatsApp
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 shadow-sm ring-1 ring-gray-100">
                <GmailIcon size={15} className="text-emerald-700" /> Gmail & Outlook
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 shadow-sm ring-1 ring-gray-100">
                <MessageSquare size={15} className="text-emerald-700" /> SMS
              </span>
              <span className="text-gray-500">14-day trial · No card required · Plans from $19/month</span>
            </div>
          </div>

          {/* Chat preview (illustrative, not a live transcript) */}
          <div className="relative mx-auto w-full max-w-md lg:max-w-none" aria-hidden="true">
            <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-widest text-gray-400">
              Illustrative example
            </p>
            <div className="halo-float-slow absolute -left-4 top-12 z-10 hidden items-center gap-2 rounded-full bg-white py-1.5 pl-1.5 pr-3.5 shadow-lg ring-1 ring-emerald-100 sm:flex">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-emerald-600 text-white"><WhatsAppIcon size={15} /></span>
              <span className="text-xs font-bold text-gray-800">Example conversation</span>
            </div>
            <div className="rounded-[28px] border border-emerald-100 bg-white p-4 shadow-2xl shadow-emerald-900/10 sm:p-5">
              <div className="mb-4 flex items-center gap-3 border-b border-gray-100 pb-3">
                <BotLogo size={40} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-gray-900">Halo — your assistant</p>
                  <p className="flex items-center gap-1.5 text-xs text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Sample assistant · auto-replies</p>
                </div>
              </div>
              <div className="space-y-2.5 text-sm">
                <div className="max-w-[82%] rounded-2xl rounded-bl-md bg-gray-100 px-3.5 py-2.5 text-gray-800">Hi! I need a solar kit for my home in Kampala. Do you install?</div>
                <div className="ml-auto max-w-[82%] rounded-2xl rounded-br-md bg-gradient-to-r from-emerald-600 to-emerald-800 px-3.5 py-2.5 text-white">Hello Jane! Yes, we install countrywide. May I have your email so I can send the catalogue & price list?</div>
                <div className="max-w-[82%] rounded-2xl rounded-bl-md bg-gray-100 px-3.5 py-2.5 text-gray-800">Thanks — jane@example.com</div>
                <div className="ml-auto max-w-[82%] rounded-2xl rounded-br-md bg-gradient-to-r from-emerald-600 to-emerald-800 px-3.5 py-2.5 text-white">Perfect. Sending your solar requirements now — and I will follow up tomorrow if you need anything else.</div>
              </div>
              <p className="mt-4 flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                <Check size={14} className="shrink-0" /> Sample: lead qualified · requirements sent · follow-up scheduled
              </p>
            </div>
            <p className="mt-2 text-center text-[11px] leading-relaxed text-gray-400">
              Illustrative chat. Actual replies depend on your knowledge, connected providers and settings.
            </p>
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-20 border-t border-gray-100">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="halo-display text-center text-3xl font-extrabold tracking-tight text-gray-950">Built for teams that sell on messaging</h2>
          <p className="mx-auto mt-3 max-w-2xl text-center text-sm leading-relaxed text-gray-500 sm:text-base">
            One workspace for conversations, knowledge and follow-through — customized by each business from the dashboard, no code required.
          </p>
          <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md sm:p-6">
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 text-white shadow-md shadow-emerald-500/25">
                  <f.icon size={20} />
                </span>
                <h3 className="mt-4 text-base font-bold text-gray-900">{f.title}</h3>
                <p className="mt-1.5 break-words text-sm leading-relaxed text-gray-500">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="scroll-mt-20 bg-emerald-50/60">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="halo-display text-center text-3xl font-extrabold tracking-tight text-gray-950">Set up in three steps</h2>
          <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
            {[
              { step: '1', title: 'Connect your channels', text: 'Scan a WhatsApp QR code or connect Gmail/Outlook for email with the guided setup, then send a test message to confirm it works.' },
              { step: '2', title: 'Shape your agent', text: 'Pick a role — sales, support, booking — add your knowledge and files, choose the questions to ask, and press Make live.' },
              { step: '3', title: 'Put your assistant to work', text: 'Halo Halo replies, sends requirements and schedules follow-ups, while your team can jump into any conversation from the shared inbox.' },
            ].map((s) => (
              <div key={s.step} className="rounded-3xl bg-white p-6 shadow-sm">
                <span className="halo-display grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-emerald-600 to-emerald-800 text-lg font-extrabold text-white shadow-md shadow-emerald-500/25">{s.step}</span>
                <h3 className="mt-4 text-base font-bold text-gray-900">{s.title}</h3>
                <p className="mt-1.5 break-words text-sm leading-relaxed text-gray-500">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="halo-display text-center text-3xl font-extrabold tracking-tight text-gray-950">Straightforward monthly pricing</h2>
          <p className="mt-3 text-center text-sm text-gray-500">Start free for 14 days. No credit card required.</p>
          <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {plans.map((plan) => (
              <div key={plan.name} className="flex flex-col rounded-3xl border border-gray-100 bg-white p-6 shadow-sm">
                <h3 className="halo-display text-lg font-extrabold text-gray-900">{plan.name}</h3>
                <p className="mt-3">
                  <span className="halo-display text-3xl font-extrabold text-gray-950">{plan.price}</span>{' '}
                  <span className="text-sm text-gray-500">{plan.period}</span>
                </p>
                <ul className="mt-4 flex-1 space-y-2 border-t border-gray-100 pt-4 text-sm text-gray-600">
                  {plan.features.map((f) => (
                    <li key={f} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-700" /> {f}</li>
                  ))}
                </ul>
                <Link
                  to="/register"
                  className={`mt-6 inline-flex h-11 items-center justify-center rounded-full text-sm font-bold transition-all ${
                    plan.name === 'Free Trial'
                      ? 'border border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                      : 'bg-gradient-to-r from-emerald-600 to-emerald-800 text-white shadow-md shadow-emerald-500/25 hover:from-emerald-700 hover:to-emerald-900'
                  }`}
                >
                  {plan.name === 'Free Trial' ? 'Start free trial' : `Choose ${plan.name}`}
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="px-4 pb-16 sm:px-6 sm:pb-20">
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[32px] bg-gradient-to-r from-emerald-700 via-emerald-700 to-emerald-900 px-6 py-12 text-center text-white shadow-xl shadow-emerald-600/25 sm:px-10">
          <div className="absolute -left-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
          <div className="absolute -bottom-24 -right-10 h-64 w-64 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
          <BotLogo size={64} className="relative mx-auto" />
          <h2 className="halo-display relative mt-5 text-3xl font-extrabold tracking-tight">Your next customer is already messaging.</h2>
          <p className="relative mx-auto mt-3 max-w-xl text-sm leading-relaxed text-emerald-50/90 sm:text-base">
            Be the business that answers promptly — from your own knowledge, whenever a lead messages.
          </p>
          <Link
            to="/register"
            className="relative mt-7 inline-flex h-12 items-center gap-2 rounded-full bg-white px-7 text-sm font-bold text-emerald-700 shadow-lg transition-colors hover:bg-emerald-50"
          >
            <Crown size={16} /> Start free — no card required
          </Link>
        </div>
      </section>
      </main>

      <footer className="border-t border-gray-100">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-4 py-8 text-center sm:flex-row sm:justify-between sm:px-6 sm:text-left">
          <div className="flex items-center gap-2.5">
            <BotLogo size={32} />
            <div>
              <p className="halo-display text-sm font-extrabold text-gray-900">Halo Halo</p>
              <p className="text-xs text-gray-500">Every hello, handled beautifully.</p>
            </div>
          </div>
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-gray-500">
            <Link to="/privacy" className="hover:text-emerald-700">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-emerald-700">Terms of Service</Link>
            <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-700">Support</a>
            <Link to="/login" className="hover:text-emerald-700">Sign in</Link>
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Start free</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
