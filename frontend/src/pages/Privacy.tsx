import { Link } from 'react-router-dom';
import BotLogo from '../components/BotLogo';

const sections: { title: string; body: string[] }[] = [
  {
    title: '1. Information we collect',
    body: [
      'Account information: your name, email address, business name and password (stored hashed) when you register or sign in — including via Google sign-in.',
      'Workspace content: the leads, conversations, requirements, documents and knowledge items you create in Halo Halo, including messages exchanged with your customers over WhatsApp, email and SMS, and the contact details your customers provide (such as name, email, phone number, location and product interest).',
      'Technical information: basic usage and security logs needed to operate and protect the service, such as sign-in times and audit records of actions taken in your workspace.',
    ],
  },
  {
    title: '2. How we use information',
    body: [
      'To operate Halo Halo for your workspace: delivering assistant replies, sending requirements and follow-ups, and showing conversations and reports to your team.',
      'To secure accounts: authentication, password recovery, email verification, abuse prevention and audit logging.',
      'To bill subscriptions through our payment processor (Stripe) and to communicate service-related messages.',
      'We do not sell your personal information or your customers\' contact details.',
    ],
  },
  {
    title: '3. Service providers',
    body: [
      'Depending on how you configure your workspace, data may be processed by: Meta (WhatsApp Cloud API) or your Evolution API server; your chosen email/SMS providers; AI providers you connect (for example OpenAI-compatible services or Dify) which receive conversation context needed to generate replies; hosting and database providers; and Stripe for payments.',
      'Only the information needed for the feature you use is shared with each provider. Provider credentials you connect are encrypted at rest.',
    ],
  },
  {
    title: '4. Your responsibilities',
    body: [
      'You are responsible for having a lawful basis to message your customers (for example their consent or an existing business relationship), for honouring opt-outs, and for the accuracy of the knowledge and agent instructions you provide.',
      'Halo Halo\'s automated assistant operates under the instructions and knowledge you configure. Review conversations regularly and take over whenever a human touch is required.',
    ],
  },
  {
    title: '5. Retention and deletion',
    body: [
      'Workspace data is kept while your account is active. You may delete leads, documents and knowledge items at any time from the app, and you may request deletion of your workspace and account through your workspace administrator.',
    ],
  },
  {
    title: '6. Security',
    body: [
      'We protect the service with encrypted credential storage, role-based access control, signed file links, webhook signature verification, rate limiting and audit logs. No online service is completely immune to risk, so please use a strong, unique password and limit team access to people who need it.',
    ],
  },
  {
    title: '7. Changes and contact',
    body: [
      'If this policy changes materially, we will update this page and note the revision date below. Questions about privacy can be raised with your workspace administrator or through the contact route shown in the app.',
    ],
  },
];

export default function Privacy() {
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
        <h1 className="halo-display text-3xl font-extrabold tracking-tight text-gray-950">Privacy Policy</h1>
        <p className="mt-2 text-sm text-gray-500">Last updated: 15 December 2026</p>
        <p className="mt-5 break-words leading-relaxed text-gray-600">
          This policy explains what Halo Halo collects, why, and the choices you have. It applies to workspaces
          created by businesses using Halo Halo to communicate with their customers.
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
          See also our <Link to="/terms" className="font-semibold text-emerald-700 hover:underline">Terms of Service</Link>.
        </p>
      </main>
      <footer className="border-t border-emerald-100 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-gray-500 sm:px-6">
          <span>© 2026 Halo Halo</span>
          <span className="flex gap-4">
            <Link to="/terms" className="hover:text-emerald-700">Terms</Link>
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Start free</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
