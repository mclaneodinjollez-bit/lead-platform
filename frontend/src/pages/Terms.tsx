import { Link } from 'react-router-dom';
import BotLogo from '../components/BotLogo';
import { SUPPORT_URL } from '../config/support';

const sections: { title: string; body: string[] }[] = [
  {
    title: '1. The service',
    body: [
      'Halo Halo provides an AI-assisted messaging workspace for WhatsApp, email and SMS: lead records, agent configuration, knowledge-based replies, requirements delivery, scheduled follow-ups, a team inbox, automation rules, a marketplace of integrations and reporting, organised by subscription plan.',
      'Features available to you depend on your plan, on this deployment\'s configuration, and on the third-party providers you connect (for example Meta WhatsApp, your email or SMS provider, or an AI provider). Capabilities described in the app are available only once the relevant provider is connected and verified for your workspace.',
    ],
  },
  {
    title: '2. Accounts and acceptable use',
    body: [
      'You must provide accurate account information and keep your password confidential. Workspace administrators are responsible for team members they invite, for the actions those members take, and for removing access when it is no longer needed.',
      'You agree not to use Halo Halo to send unlawful, deceptive or unsolicited bulk messages; to violate WhatsApp\'s or other providers\' commerce, messaging or automation policies; to misrepresent your business; to upload content you do not have the right to use; or to attempt to disrupt, probe, reverse-engineer or abuse the service or other workspaces.',
      'You are responsible for obtaining any consent your customers\' messages require, for the accuracy of the knowledge and instructions you configure, and for honouring opt-outs. Halo Halo provides opt-out handling tools (including unsubscribe links and STOP keyword handling), but compliance with applicable messaging, marketing and privacy law remains your responsibility.',
    ],
  },
  {
    title: '3. AI-generated content',
    body: [
      'The assistant replies using the instructions, knowledge and documents you configure, plus general model capabilities. AI output can be inaccurate or incomplete: review conversations, test your agents before making them live, and do not rely on the assistant for binding prices, legal, medical or financial advice unless a human has confirmed the information.',
      'You are responsible for messages your agents send on your behalf, including any commitments they make to your customers.',
    ],
  },
  {
    title: '4. Subscriptions, billing and cancellation',
    body: [
      'Customer workspaces created through self-serve signup start on a 14-day free trial with the limits shown on the Subscription page (100 leads, 1 team member, 1 AI agent and 10 knowledge files). When the trial ends, actions governed by plan limits are blocked until you choose a paid plan; existing leads, conversations and knowledge are kept.',
      'Paid plans (Starter, Growth and Pro) are billed monthly in advance in US dollars through Stripe where online payments are enabled on this deployment, and renew automatically until cancelled. Current plan limits and features are listed on the Subscription page. Prices may change with notice before your next renewal.',
      'A workspace administrator can cancel a Stripe-billed paid plan from the Subscription page. Cancellation is scheduled for the end of the current paid period: you keep your plan until then, it does not renew, and you can undo the cancellation from the same page before the period ends. Once the period ends, plan-governed actions are blocked until you choose a plan again; cancelling does not delete your workspace data.',
      'If your plan was set up manually or online payments are not enabled on this deployment, the Subscription page will not offer cancellation; contact support through the channel in section 13 and we will help. If a renewal payment fails, we may retry it, and plan-governed actions may be restricted if the payment remains unpaid after a short grace period.',
      'Fees already paid are non-refundable except where required by law. Nothing in these terms limits any statutory cancellation or refund rights you may have as a consumer.',
    ],
  },
  {
    title: '5. Third-party services',
    body: [
      'Halo Halo connects to services run by others, such as Meta (WhatsApp Cloud API), Evolution API servers you host or connect, email and SMS providers, AI model providers, our database and hosting providers, and Stripe for payments. Your use of those services may be subject to their own terms and policies.',
      'We do not control third-party services and are not responsible for their availability, pricing, policy decisions (for example message-template approval or account review), or changes they make. A provider outage or policy action can interrupt messaging even while Halo Halo is working as intended.',
    ],
  },
  {
    title: '6. Availability and warranty disclaimer',
    body: [
      'We aim to operate Halo Halo reliably, but we do not guarantee that the service will be uninterrupted, error-free or available at any particular time, particularly where delivery depends on third-party networks or on credentials and configuration you control.',
      'To the maximum extent permitted by law, Halo Halo is provided "as is" and "as available", without warranties of any kind, whether express or implied, including implied warranties of merchantability, fitness for a particular purpose, accuracy and non-infringement. We do not warrant that AI-generated replies will be accurate, complete or suitable for any particular purpose.',
    ],
  },
  {
    title: '7. Intellectual property',
    body: [
      'Halo Halo, including its software, design, interfaces and brand, is owned by the operator of this deployment and its licensors and is protected by applicable intellectual-property laws. You receive a limited, non-exclusive, non-transferable, revocable right to use the service for your business during your subscription, subject to these terms.',
      'You keep ownership of the content you upload or connect, such as knowledge files, business information and lead data. You grant us the limited rights needed to host, process and transmit that content solely to operate the service for your workspace.',
    ],
  },
  {
    title: '8. Indemnity',
    body: [
      'To the extent permitted by law, you agree to indemnify and hold harmless the operator of this Halo Halo deployment and its affiliates, officers, agents and personnel from and against third-party claims, liabilities, damages, losses and reasonable legal costs arising out of or connected with: (a) your content or the messages your agents send; (b) your breach of these terms, applicable law or third-party provider terms; or (c) your misuse of the service.',
      'We will give you reasonable notice of any such claim and may participate in its defence. You may not settle a claim in a way that admits fault on our part without our written consent.',
    ],
  },
  {
    title: '9. Limitation of liability',
    body: [
      'To the maximum extent permitted by law, the operator of this Halo Halo deployment, its affiliates and suppliers will not be liable for any indirect, incidental, special, consequential, exemplary or punitive damages, or for loss of profits, revenue, goodwill, business opportunity or data, arising out of or relating to the service or these terms, even if advised such damages were possible.',
      'Our total aggregate liability for all claims arising out of or relating to the service or these terms is limited to the amount you paid for the service in the twelve (12) months before the event giving rise to the claim, or one hundred US dollars (US$100) if you paid nothing, whichever is greater.',
      'Some jurisdictions do not allow certain exclusions or limitations, so parts of this section may not apply to you. Nothing in these terms limits liability that cannot be limited by law, such as liability for fraud or wilful misconduct.',
    ],
  },
  {
    title: '10. Suspension and termination',
    body: [
      'We may suspend or terminate access where your use violates these terms, creates a security risk, breaches provider policies, or where a paid plan remains unpaid beyond any grace period. Where reasonable, we will give notice before doing so.',
      'You may stop using the service at any time. To delete a workspace and its data, ask your workspace administrator or open a support request; we will respond within a reasonable time and let you know what can be deleted.',
    ],
  },
  {
    title: '11. Governing law and disputes',
    body: [
      'These terms are governed by the laws of the jurisdiction in which the operator of this Halo Halo deployment is established, without regard to conflict-of-law rules. Disputes will be subject to the courts of that jurisdiction, except that mandatory consumer-protection rules of your place of residence still apply where they cannot be contracted out of.',
      'Before bringing a formal claim, please raise the issue with us through the support channel in section 13 so we have an opportunity to resolve it.',
    ],
  },
  {
    title: '12. Changes and general terms',
    body: [
      'We may update these terms as the service evolves. We will note material changes on this page and update the date below; where required by law, we will give additional notice or ask for your acceptance before changes take effect. Continuing to use Halo Halo after changes take effect constitutes acceptance of the revised terms.',
      'If any provision of these terms is found unenforceable, the remaining provisions remain in full force. Our failure to enforce a provision is not a waiver. These terms, together with the Privacy Policy, are the entire agreement between you and us regarding the service, and you may not assign them without our consent.',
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
        <p className="mt-2 text-sm text-gray-500">Last updated: 18 December 2026</p>
        <p className="mt-5 break-words leading-relaxed text-gray-600">
          By creating a Halo Halo workspace or using the service, you agree to these terms. If you do not agree,
          please do not use Halo Halo. These terms apply to the business or organisation that owns the workspace
          (&quot;you&quot;). If you use Halo Halo on behalf of a business, you confirm you are authorised to accept
          these terms for it.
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
          <h2 className="halo-display text-lg font-bold text-gray-950">13. Contact</h2>
          <p className="mt-2 break-words leading-relaxed text-gray-600">
            Questions about these terms, billing or cancellation can be sent through our public support tracker:{' '}
            <a
              href={SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-700 hover:underline"
            >
              open a support request
            </a>
            . For requests about data inside a workspace, contact that workspace&apos;s administrator first; if you
            cannot reach them, open a support request and we will help route it.
          </p>
        </section>
        <p className="mt-10 border-t border-emerald-100 pt-5 text-xs text-gray-500">
          See also our <Link to="/privacy" className="font-semibold text-emerald-700 hover:underline">Privacy Policy</Link>.
        </p>
      </main>
      <footer className="border-t border-emerald-100 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-gray-500 sm:px-6">
          <span>© 2026 Halo Halo</span>
          <span className="flex gap-4">
            <Link to="/privacy" className="hover:text-emerald-700">Privacy</Link>
            <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-700">Support</a>
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Start free</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
