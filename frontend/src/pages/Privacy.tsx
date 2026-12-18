import { Link } from 'react-router-dom';
import BotLogo from '../components/BotLogo';
import { SUPPORT_URL } from '../config/support';

const sections: { title: string; body: string[] }[] = [
  {
    title: '1. Scope and who is responsible',
    body: [
      'This policy explains what Halo Halo collects, why, and the choices you have. It covers the Halo Halo web app, this deployment\'s API and the business workspace you use it through.',
      'A business that creates a workspace (the "workspace owner") decides what customer and lead data goes into it. For that workspace content we act as a service provider processing it on the workspace owner\'s instructions. For account records (such as your sign-in details) and service logs, we act as the controller of that information. If you are a customer or lead of a business using Halo Halo, please contact that business first about your data — we will assist them as needed.',
    ],
  },
  {
    title: '2. Information we collect',
    body: [
      'Account information: your name, email address, business name and a hashed password when you register or sign in — including via Google sign-in — plus team invitations and role assignments.',
      'Workspace content: the leads, conversations, messages, requirements, documents, knowledge items, automation rules and agent settings you create in Halo Halo, including messages exchanged with your customers over WhatsApp, email and SMS and the contact details your customers provide (such as name, email, phone number, location and product interest).',
      'Provider configuration: the settings and credentials you connect for services such as WhatsApp, email, SMS and AI providers. Credentials you save in Settings are encrypted by the application before storage and are not shown back to you in full.',
      'Technical information: basic request and error logs, sign-in events, workspace audit records and usage counters needed to operate, secure and bill the service. We do not use third-party advertising trackers in the app.',
      'Billing information: when online payments are enabled, payments are handled by Stripe on Stripe\'s hosted checkout; we receive identifiers such as a customer ID, subscription ID, plan, status and period end, and do not receive or store full card numbers.',
    ],
  },
  {
    title: '3. How we use information',
    body: [
      'To provide the service for your workspace: store your content, deliver assistant replies, send requirements and follow-ups, show conversations and reports to your team, and enforce plan limits.',
      'To secure accounts and the platform: authentication, password recovery, email verification, abuse prevention, rate limiting and audit logging.',
      'To bill subscriptions through Stripe and to send service-related messages such as verification and password-reset emails.',
      'To provide support when you ask for it and to comply with legal obligations. Where data-protection law requires a legal basis, we rely on: performance of the contract with you (providing the service), our legitimate interests in operating and securing it, your consent where requested (for example optional provider connections), and legal obligations.',
      'The assistant generates suggested replies and qualifying details automatically from the instructions and knowledge configured for the workspace. Your team can review conversations, correct details and take over at any time.',
      'We do not sell your personal information or your customers\' contact details, and we do not use workspace content for third-party advertising.',
    ],
  },
  {
    title: '4. Cookies and local storage',
    body: [
      'The app keeps your sign-in session in your browser\'s localStorage (an access token and basic profile such as name, email and role) so you stay signed in between visits. It does not set advertising cookies. Signing out clears the stored session from that browser.',
      'If you use Google sign-in, Google\'s Firebase Authentication service runs the sign-in flow and may use its own browser storage or cookies to complete it. Our hosting and database providers may also process request logs needed to deliver the service.',
    ],
  },
  {
    title: '5. When information is shared',
    body: [
      'Depending on how you configure your workspace, data may be processed by: Meta (WhatsApp Cloud API) or an Evolution API server connected to the workspace; the email and SMS providers you connect; AI providers you connect (for example OpenAI-compatible services or Dify), which receive the conversation context needed to generate replies; our hosting, database and caching providers; Firebase/Google for sign-in; and Stripe for payments.',
      'Only the information needed for the feature you use is shared with each provider. We may also disclose information if required by law, to protect rights and safety, or as part of a merger or acquisition of the service, subject to appropriate safeguards.',
      'Support requests you open on our public GitHub issue tracker are public — do not include passwords, customer details or other sensitive personal information in them.',
      'Some providers operate in countries other than yours, so your information may be processed outside your country. Where required, we rely on appropriate safeguards offered by those providers, such as standard contractual clauses.',
    ],
  },
  {
    title: '6. Your rights and choices',
    body: [
      'Depending on where you live, you may have the right to access, correct, export or delete your personal information, to object to or restrict certain processing, to withdraw consent, and to complain to your local data-protection authority.',
      'For data inside a workspace (leads, conversations, uploaded knowledge), contact the workspace administrator, who can edit or delete records in the app or request deletion of the workspace. For your own account, you can update your details in the app or open a support request to ask for access, export or deletion.',
      'We may need to verify your identity or authority before acting on a request. Requests are handled within the time required by applicable law (typically 30 days).',
      'You can stop assistant emails by using the unsubscribe link in the footer of any email sent through the workspace, or stop WhatsApp messages by replying STOP. Workspace administrators can disconnect a provider from the Marketplace at any time.',
    ],
  },
  {
    title: '7. Retention and deletion',
    body: [
      'Workspace data is kept while your account is active. Leads, documents and knowledge items can be deleted in the app, and workspace deletion can be requested through your workspace administrator or support.',
      'When records are deleted or a workspace is closed, we remove or de-identify the associated data within a reasonable period, except where we must keep it to meet legal, tax or security obligations or where it remains in encrypted backups until those expire on our providers\' normal schedules.',
    ],
  },
  {
    title: '8. Security',
    body: [
      'We protect the service with measures including role-based access control, encryption of provider credentials saved in Settings, signed expiring file links, webhook signature verification, rate limiting and audit logs of key workspace actions.',
      'No online service is completely immune to risk. Please use a strong, unique password, keep your sign-in credentials private and limit team access to people who need it.',
    ],
  },
  {
    title: '9. Children',
    body: [
      'Halo Halo is a business tool and is not intended for children. Workspaces should not be created by anyone under 16, and businesses should not use the service to knowingly collect children\'s personal information without the consent required by law.',
    ],
  },
  {
    title: '10. Changes to this policy',
    body: [
      'If we change this policy materially, we will update this page and note the revised date below. Where required by law, we will provide additional notice before changes take effect.',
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
        <p className="mt-2 text-sm text-gray-500">Last updated: 18 December 2026</p>
        <p className="mt-5 break-words leading-relaxed text-gray-600">
          This policy explains what Halo Halo collects, why, and the choices you have. It applies to workspaces
          created by businesses using Halo Halo to communicate with their customers, and to the people who use
          those workspaces.
        </p>
        {sections.map((s) => (
          <section key={s.title} className="mt-8">
            <h2 className="halo-display text-lg font-bold text-gray-950">{s.title}</h2>
            {s.body.map((p, i) => (
              <p key={i} className="mt-2 break-words leading-relaxed text-gray-600">{p}</p>
            ))}
          </section>
        ))}
        <section className="mt-8">
          <h2 className="halo-display text-lg font-bold text-gray-950">11. Contact</h2>
          <p className="mt-2 break-words leading-relaxed text-gray-600">
            Privacy questions and requests can be sent through our public support tracker:{' '}
            <a
              href={SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-700 hover:underline"
            >
              open a support request
            </a>
            . Requests about data inside a workspace should go to that workspace&apos;s administrator first. Please
            do not post passwords, customer details or other sensitive personal information in public issues — ask
            us for a private channel and we will arrange one.
          </p>
        </section>
        <p className="mt-10 border-t border-emerald-100 pt-5 text-xs text-gray-500">
          See also our <Link to="/terms" className="font-semibold text-emerald-700 hover:underline">Terms of Service</Link>.
        </p>
      </main>
      <footer className="border-t border-emerald-100 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-gray-500 sm:px-6">
          <span>© 2026 Halo Halo</span>
          <span className="flex gap-4">
            <Link to="/terms" className="hover:text-emerald-700">Terms</Link>
            <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-700">Support</a>
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Start free</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
