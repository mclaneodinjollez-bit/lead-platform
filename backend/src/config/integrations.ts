// Ready-made integration choices shown in Settings > Integrations.
// The user picks a provider, fills the fields, and clicks Test.
// No API documentation needed: each provider carries its setup link.

export interface IntegrationField {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  secret?: boolean;
  type?: 'text' | 'password' | 'number' | 'textarea' | 'select' | 'bool';
  value?: any; // preset used when the provider is chosen
  options?: { value: string; label: string }[];
}

export interface IntegrationProvider {
  id: string;
  label: string;
  badge?: string;
  help: string;
  docs_url: string;
  docs_label: string;
  require: string[];
  fields: IntegrationField[];
}

export interface IntegrationChannel {
  id: 'whatsapp' | 'email' | 'sms';
  label: string;
  description: string;
  provider_key: string;
  providers: IntegrationProvider[];
}

const welcomeField: IntegrationField = {
  key: 'welcome_message',
  label: 'Welcome message',
  type: 'textarea',
  placeholder: 'Hello! Welcome to our business. How can I help you today?',
  help: 'Sent when a new lead writes to you for the first time.',
};

const emailAccountFields: IntegrationField[] = [
  { key: 'smtp_user', label: 'Login (email or user name)', placeholder: 'you@yourbusiness.com' },
  { key: 'smtp_password', label: 'Password or app password', secret: true, placeholder: 'Paste the password here' },
  { key: 'smtp_from_name', label: 'Sender name', placeholder: 'Your Business' },
  { key: 'smtp_from_email', label: 'Sender email', placeholder: 'you@yourbusiness.com' },
];

export const INTEGRATIONS: IntegrationChannel[] = [
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    description: 'Leads write to your WhatsApp number. The platform replies and saves every message.',
    provider_key: 'whatsapp_provider',
    providers: [
      {
        id: 'meta_cloud',
        label: 'WhatsApp Cloud API (official, by Meta)',
        badge: 'Recommended',
        help: 'Official WhatsApp. You need a Meta Business account and a phone number. Create an app, add the WhatsApp product, then copy the Phone Number ID and a permanent Access Token.',
        docs_url: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
        docs_label: 'Open the Meta setup page',
        require: ['whatsapp_phone_number_id', 'whatsapp_access_token'],
        fields: [
          { key: 'whatsapp_phone_number_id', label: 'Phone Number ID', placeholder: '123456789012345', help: 'Shown in Meta > WhatsApp > API Setup.' },
          { key: 'whatsapp_waba_id', label: 'WhatsApp Business Account ID (WABA ID)', placeholder: '123456789012345', help: 'Optional. Shown in Meta > WhatsApp > API Setup. Used for templates and account management.' },
          { key: 'whatsapp_access_token', label: 'Access Token', secret: true, placeholder: 'EAAG...', help: 'Use a permanent system user token so it does not expire.' },
          { key: 'whatsapp_phone_number', label: 'Display phone number', placeholder: '+254712345678' },
          { key: 'whatsapp_verify_token', label: 'Webhook verify token', placeholder: 'my-secret-word', help: 'Type any word here. Use the same word in the Meta webhook settings.' },
          { key: 'whatsapp_webhook_secret', label: 'App Secret', secret: true, placeholder: 'From Meta > App settings > Basic', help: 'Used to verify incoming webhooks really come from Meta (X-Hub-Signature-256). Required in production.' },
          welcomeField,
        ],
      },
      {
        id: 'evolution',
        label: 'Evolution API (QR code scan)',
        help: 'Use this if you do not want a Meta app. Run Evolution API (it is in docker-compose.yml), then paste its URL and API key and scan the QR code. Point its webhook at the URL shown below and add an "apikey" header with your API key so incoming messages can be verified.',
        docs_url: 'https://doc.evolution-api.com/v2/en/get-started/introduction',
        docs_label: 'Open the Evolution API guide',
        require: ['whatsapp_api_url', 'whatsapp_api_key', 'whatsapp_instance_name'],
        fields: [
          { key: 'whatsapp_api_url', label: 'Evolution API URL', placeholder: 'https://evolution.yourdomain.com', help: 'Local Docker: http://evolution-api:8080' },
          { key: 'whatsapp_api_key', label: 'API key', secret: true, placeholder: 'Paste the AUTHENTICATION_API_KEY' },
          { key: 'whatsapp_instance_name', label: 'Instance name', placeholder: 'my-business' },
          { key: 'whatsapp_connection_type', label: 'Connection type', type: 'select', value: 'cloud_api', options: [
            { value: 'cloud_api', label: 'Cloud API (needs Meta credentials in Evolution)' },
            { value: 'baileys', label: 'QR code (scan with your phone)' },
          ] },
          { key: 'whatsapp_phone_number', label: 'Display phone number', placeholder: '+254712345678' },
          { key: 'whatsapp_webhook_secret', label: 'Webhook secret (optional)', secret: true, placeholder: 'Any long random word', help: 'If set, incoming webhooks must send this value in X-Webhook-Secret or Authorization: Bearer, or send an HMAC-SHA256 body signature in X-Hub-Signature-256 / X-Webhook-Signature. If left blank, the API key must be sent in the apikey header.' },
          welcomeField,
        ],
      },
    ],
  },
  {
    id: 'email',
    label: 'Email',
    description: 'Sends welcome mail, requirements and follow-ups. Pick your mail host and paste the password.',
    provider_key: 'email_provider',
    providers: [
      {
        id: 'gmail',
        label: 'Gmail or Google Workspace',
        help: 'Turn on 2-step verification, then create an App password. Use that 16-letter password, not your normal Google password.',
        docs_url: 'https://support.google.com/accounts/answer/185833',
        docs_label: 'Create a Google App password',
        require: ['smtp_host', 'smtp_user', 'smtp_password'],
        fields: [
          { key: 'smtp_host', label: 'Mail server', value: 'smtp.gmail.com' },
          { key: 'smtp_port', label: 'Port', type: 'number', value: 465 },
          { key: 'smtp_secure', label: 'Use TLS', type: 'bool', value: true },
          ...emailAccountFields,
        ],
      },
      {
        id: 'outlook',
        label: 'Outlook or Microsoft 365',
        help: 'Use your Microsoft 365 login. If it fails, an app password may be needed from your Microsoft account security page.',
        docs_url: 'https://support.microsoft.com/office/pop-imap-and-smtp-settings-8361e398-8af4-4e97-b147-6c6c3e3cfdf1',
        docs_label: 'Open the Microsoft mail settings',
        require: ['smtp_host', 'smtp_user', 'smtp_password'],
        fields: [
          { key: 'smtp_host', label: 'Mail server', value: 'smtp.office365.com' },
          { key: 'smtp_port', label: 'Port', type: 'number', value: 587 },
          { key: 'smtp_secure', label: 'Use TLS', type: 'bool', value: false },
          ...emailAccountFields,
        ],
      },
      {
        id: 'zoho',
        label: 'Zoho Mail',
        help: 'Use your Zoho mailbox login. Zoho may ask you to create an app password first.',
        docs_url: 'https://www.zoho.com/mail/help/zoho-smtp.html',
        docs_label: 'Open the Zoho SMTP guide',
        require: ['smtp_host', 'smtp_user', 'smtp_password'],
        fields: [
          { key: 'smtp_host', label: 'Mail server', value: 'smtp.zoho.com' },
          { key: 'smtp_port', label: 'Port', type: 'number', value: 465 },
          { key: 'smtp_secure', label: 'Use TLS', type: 'bool', value: true },
          ...emailAccountFields,
        ],
      },
      {
        id: 'brevo',
        label: 'Brevo (free plan available)',
        help: 'Create a Brevo account, open SMTP and API, then copy the SMTP login and the SMTP key.',
        docs_url: 'https://help.brevo.com/hc/en-us/articles/209467485-Create-and-manage-your-SMTP-key',
        docs_label: 'Get a Brevo SMTP key',
        require: ['smtp_host', 'smtp_user', 'smtp_password'],
        fields: [
          { key: 'smtp_host', label: 'Mail server', value: 'smtp-relay.brevo.com' },
          { key: 'smtp_port', label: 'Port', type: 'number', value: 587 },
          { key: 'smtp_secure', label: 'Use TLS', type: 'bool', value: false },
          ...emailAccountFields,
        ],
      },
      {
        id: 'resend',
        label: 'Resend',
        help: 'Create an API key in Resend and paste it as the password. The login is always "resend".',
        docs_url: 'https://resend.com/docs/send-with-smtp',
        docs_label: 'Open the Resend SMTP guide',
        require: ['smtp_host', 'smtp_user', 'smtp_password'],
        fields: [
          { key: 'smtp_host', label: 'Mail server', value: 'smtp.resend.com' },
          { key: 'smtp_port', label: 'Port', type: 'number', value: 465 },
          { key: 'smtp_secure', label: 'Use TLS', type: 'bool', value: true },
          { key: 'smtp_user', label: 'Login', value: 'resend' },
          { key: 'smtp_password', label: 'API key', secret: true, placeholder: 're_...' },
          { key: 'smtp_from_name', label: 'Sender name', placeholder: 'Your Business' },
          { key: 'smtp_from_email', label: 'Sender email', placeholder: 'you@yourdomain.com', help: 'The domain must be verified in Resend.' },
        ],
      },
      {
        id: 'smtp',
        label: 'Other mail server (SMTP)',
        help: 'Any mail host works. Copy the SMTP details from your mail provider.',
        docs_url: 'https://www.cloudflare.com/learning/email-security/what-is-smtp/',
        docs_label: 'What is SMTP?',
        require: ['smtp_host', 'smtp_user', 'smtp_password'],
        fields: [
          { key: 'smtp_host', label: 'Mail server', placeholder: 'smtp.yourprovider.com' },
          { key: 'smtp_port', label: 'Port', type: 'number', value: 587 },
          { key: 'smtp_secure', label: 'Use TLS', type: 'bool', value: false },
          ...emailAccountFields,
        ],
      },
    ],
  },
  {
    id: 'sms',
    label: 'SMS',
    description: 'Sends short follow-up messages to a lead phone number. Turn it on per business.',
    provider_key: 'sms_provider',
    providers: [
      {
        id: 'twilio',
        label: 'Twilio',
        badge: 'Recommended',
        help: 'Open the Twilio console, copy the Account SID and Auth Token, then buy or verify a sender number.',
        docs_url: 'https://console.twilio.com',
        docs_label: 'Open the Twilio console',
        require: ['sms_api_key', 'sms_api_secret', 'sms_from'],
        fields: [
          { key: 'sms_api_key', label: 'Account SID', placeholder: 'AC...' },
          { key: 'sms_api_secret', label: 'Auth Token', secret: true, placeholder: 'Paste the auth token' },
          { key: 'sms_from', label: 'Sender number', placeholder: '+15005550006', help: 'A Twilio number you own, in full international form.' },
          { key: 'sms_enabled', label: 'Send SMS follow-ups', type: 'bool', value: true },
        ],
      },
      {
        id: 'vonage',
        label: 'Vonage (Nexmo)',
        help: 'Copy the API key and secret from the Vonage dashboard. The sender can be a number or an approved sender name.',
        docs_url: 'https://dashboard.nexmo.com',
        docs_label: 'Open the Vonage dashboard',
        require: ['sms_api_key', 'sms_api_secret', 'sms_from'],
        fields: [
          { key: 'sms_api_key', label: 'API key', placeholder: 'a1b2c3d4' },
          { key: 'sms_api_secret', label: 'API secret', secret: true },
          { key: 'sms_from', label: 'Sender number or name', placeholder: 'YourBrand' },
          { key: 'sms_enabled', label: 'Send SMS follow-ups', type: 'bool', value: true },
        ],
      },
      {
        id: 'custom',
        label: 'My own SMS gateway',
        help: 'Your gateway must accept POST JSON with { to, from, message } and a Bearer token.',
        docs_url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Methods/POST',
        docs_label: 'Request format',
        require: ['sms_api_key', 'sms_api_secret', 'sms_from'],
        fields: [
          { key: 'sms_api_secret', label: 'Gateway URL', placeholder: 'https://sms.example.com/send' },
          { key: 'sms_api_key', label: 'Bearer token', secret: true },
          { key: 'sms_from', label: 'Sender ID', placeholder: 'YourBrand' },
          { key: 'sms_enabled', label: 'Send SMS follow-ups', type: 'bool', value: true },
        ],
      },
    ],
  },
];

export function findProvider(channelId: string, providerId: string) {
  const channel = INTEGRATIONS.find((c) => c.id === channelId);
  return channel?.providers.find((p) => p.id === providerId) || null;
}

export default INTEGRATIONS;
