import { Link } from 'react-router-dom';
import BotLogo from '../components/BotLogo';

const sections: { title: string; body: string[] }[] = [
  {
    title: '1. The service',
    body: [
      'Halo Halo provides an AI-backed messaging assistant for WhatsApp, email and SMS: lead qualification, requirements delivery, follow-ups, a team inbox, knowledge management and reporting, organised by subscription plan.',
      'Features available to you depend on your plan and on the third-party providers you connect (for example Meta WhatsApp, your mail provider, or an AI provider).',
    ],
  },
  {
    title: '2. Accounts and acceptable use',
    body: [
      'You must provide accurate account information and keep your password confidential. Workspace administrators are responsible for team members they invite and for removing access when it is no longer needed.',
      'You agree not to use Halo Halo to send unlawful, deceptive or unsolicited bulk messages; to violate WhatsApp\'s or other providers\' commerce and messaging policies; to misrepresent your business; or to attempt to disrupt, reverse-engineer or abuse the service.',
      'You are responsible for obtaining any consent your customers\' messages require and for honouring opt-outs. Halo Halo provides opt-out handling, but compliance with applicable messaging and privacy law remains your responsibility.',
    ],
  },
  {
    title: '3. AI-generated content',
    body: [
      'The assistant replies using the instructions, knowledge and documents you configure, plus general model capabilities. AI output can be inaccurate: review conversations, and do not rely on the assistant for binding prices, legal, medical or financial advice unless a human has confirmed the information.',
      'You retain ownership of the content you upload. You grant Halo Halo the limited rights needed to store and process it solely to operate the service for your workspace.',
    ],
  },
  {
    title: '4. Subscriptions and billing',
    body: [
      'Paid plans are billed monthly through Stripe and renew automatically until cancelled. You can cancel anytime from the Subscription page; cancellation takes effect at the end of the current paid period, after which the workspace moves to a read-only/limited state as described in the app.',
      'Trial workspaces have the limits shown at sign-up. Plan limits (leads, team members, agents, knowledge files) apply as described on the Subscription page. Fees are non-refundable except where required by law.',
    ],
  },
  {
    title: '5. Availability and liability',
    body: [
      'We aim for reliable service but do not guarantee uninterrupted operation, particularly where delivery depends on third-party networks (Meta, carriers, mail providers) or on credentials and configuration you control.',
      'To the maximum extent permitted by law, Halo Halo is not liable for indirect or consequential losses arising from use of the service, including lost conversations caused by provider outages or incorrect configuration.',
    ],
  },
  {
    title: '6. Suspension and termination',
    body: [
      'We may suspend or terminate access where use violates these terms, creates security risk, or remains unpaid beyond any grace period. You may stop using the service at any time and request workspace deletion through your administrator.',
    ],
  },
  {
    title: '7. Changes',
    body: [
      'We may update these terms as the service evolves. Material changes will be noted on this page with a revised date. Continuing to use Halo Halo after changes take effect constitutes acceptance.',
    ],
  },
];

export default function Terms() {
  return (
    <div className="min-h-dvh bg-[#F0FDF9] text-gray-800">
      <header className="border-b border-emerald-100 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-4xl items-center gap-3 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <BotLogo size={36} />
            <span className="halo-display text-lg font-extrabold tracking-tight text-gray-900">
              Halo <span className="text-emerald-700">Halo</span>
            </span>
          </Link>
          <Link to="/login" className="ml-auto text-sm font-semibold text-emerald-700 hover:underline">Sign in</Link>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
        <h1 className="halo-display text-3xl font-extrabold tracking-tight text-gray-950">Terms of Service</h1>
        <p className="mt-2 text-sm text-gray-500">Last updated: 15 December 2026</p>
        <p className="mt-5 break-words leading-relaxed text-gray-600">
          By creating a Halo Halo workspace or using the service, you agree to these terms. If you do not agree,
          please do not use Halo Halo.
        </p>
        {sections.map((s) => (
          <section key={s.title} className="mt-8">
            <h2 className="halo-display text-lg font-bold text-gray-950">{s.title}</h2>
            {s.body.map((p, i) => (
              <p key={i} className="mt-2 break-words leading-relaxed text-gray-600">{p}</p>
            ))}
          </section>
        ))}
        <p className="mt-10 border-t border-emerald-100 pt-5 text-xs text-gray-500">
          See also our <Link to="/privacy" className="font-semibold text-emerald-700 hover:underline">Privacy Policy</Link>.
        </p>
      </main>
      <footer className="border-t border-emerald-100 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-gray-500 sm:px-6">
          <span>© 2026 Halo Halo</span>
          <span className="flex gap-4">
            <Link to="/privacy" className="hover:text-emerald-700">Privacy</Link>
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Start free</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
