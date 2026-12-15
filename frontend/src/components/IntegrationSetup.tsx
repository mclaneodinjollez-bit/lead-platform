import { useEffect, useState } from 'react';
import api from '../api/client';
import { CheckCircle2, ExternalLink, XCircle } from 'lucide-react';

// One field of a provider form, as described by the backend catalog.
interface Field {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  secret?: boolean;
  type?: 'text' | 'password' | 'number' | 'textarea' | 'select' | 'bool';
  value?: any;
  options?: { value: string; label: string }[];
}

interface Provider {
  id: string;
  label: string;
  badge?: string;
  help: string;
  docs_url: string;
  docs_label: string;
  require: string[];
  fields: Field[];
}

interface Channel {
  id: 'whatsapp' | 'email' | 'sms';
  label: string;
  description: string;
  provider_key: string;
  providers: Provider[];
}

interface Props {
  settings: any;
  onSaved: (next: any) => void;
}

const MASK = '***encrypted***';
const fieldClass = 'h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20';
const textareaClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

export default function IntegrationSetup({ settings, onSaved }: Props) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [webhooks, setWebhooks] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<any>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [testTo, setTestTo] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Record<string, { ok: boolean; text: string }>>({});

  useEffect(() => {
    api.get('/settings/integrations').then((res) => {
      setChannels(res.data.channels);
      setWebhooks(res.data.webhooks || {});
    }).catch(() => {});
  }, []);

  useEffect(() => { setDraft(settings || {}); }, [settings]);

  const providerOf = (channel: Channel): Provider =>
    channel.providers.find((p) => p.id === (draft[channel.provider_key] || channel.providers[0].id)) || channel.providers[0];

  const selectProvider = (channel: Channel, provider: Provider) => {
    const next: any = { ...draft, [channel.provider_key]: provider.id };
    // Fill the preset values (mail host, port, TLS, and so on).
    for (const f of provider.fields) {
      if (f.value !== undefined) next[f.key] = f.value;
    }
    setDraft(next);
    setResult({ ...result, [channel.id]: undefined as any });
  };

  const setValue = (key: string, value: any) => setDraft({ ...draft, [key]: value });

  const save = async (channel: Channel) => {
    const provider = providerOf(channel);
    setBusy(channel.id);
    try {
      const fields: any = { [channel.provider_key]: provider.id };
      for (const f of provider.fields) {
        const v = draft[f.key];
        if (v === undefined || v === MASK) continue; // keep the saved value
        fields[f.key] = v;
      }
      const res = await api.put('/settings/config', fields);
      onSaved({ ...draft, ...res.data });
      setResult({ ...result, [channel.id]: { ok: true, text: 'Saved.' } });
    } catch (err: any) {
      setResult({ ...result, [channel.id]: { ok: false, text: err.response?.data?.error || 'Could not save.' } });
    } finally {
      setBusy(null);
    }
  };

  const test = async (channel: Channel) => {
    const to = (testTo[channel.id] || '').trim();
    if (!to) {
      setResult({
        ...result,
        [channel.id]: { ok: false, text: 'Enter a test phone number first. No message was sent.' },
      });
      return;
    }
    setBusy(channel.id);
    try {
      const res = await api.post(`/settings/test/${channel.id}`, { to });
      setResult({ ...result, [channel.id]: { ok: true, text: res.data.message || 'It works.' } });
    } catch (err: any) {
      setResult({ ...result, [channel.id]: { ok: false, text: err.response?.data?.error || 'The test failed.' } });
    } finally {
      setBusy(null);
    }
  };

  const renderField = (field: Field) => {
    const value = draft[field.key] ?? (field.secret ? '' : field.value ?? '');
    const masked = field.secret && draft[field.key] === MASK;

    return (
      <div key={field.key} className={`min-w-0 ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
        <label className={labelClass}>{field.label}</label>
        {field.type === 'bool' ? (
          <label className="flex min-h-10 items-center gap-2 py-2 text-sm text-gray-700">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 rounded border-gray-300 accent-green-600"
              checked={!!draft[field.key]}
              onChange={(e) => setValue(field.key, e.target.checked)}
            />
            {field.help || 'On'}
          </label>
        ) : field.type === 'textarea' ? (
          <textarea
            rows={3}
            className={`${textareaClass} resize-y`}
            placeholder={field.placeholder}
            value={value}
            onChange={(e) => setValue(field.key, e.target.value)}
          />
        ) : field.type === 'select' ? (
          <select
            className={fieldClass}
            value={value}
            onChange={(e) => setValue(field.key, e.target.value)}
          >
            {(field.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ) : (
          <input
            type={field.secret ? 'password' : field.type === 'number' ? 'number' : 'text'}
            className={fieldClass}
            placeholder={masked ? 'Saved. Leave blank to keep it.' : field.placeholder}
            value={masked ? '' : value}
            onChange={(e) => setValue(field.key, field.type === 'number' ? parseInt(e.target.value) : e.target.value)}
          />
        )}
        {field.help && field.type !== 'bool' && <p className="mt-1 text-xs text-gray-500">{field.help}</p>}
      </div>
    );
  };

  if (channels.length === 0) {
    return <div className="flex min-h-[30vh] items-center justify-center text-sm text-gray-500">Loading integrations...</div>;
  }

  return (
    <div className="min-w-0 max-w-3xl space-y-5 sm:space-y-6">
      <p className="text-sm text-gray-500">
        Pick a provider for each channel. Fill the fields, save, then send a test message.
        Each provider has a link that shows where to get the details.
      </p>

      {channels.map((channel) => {
        const provider = providerOf(channel);
        const connected = provider.require.every((k) => !!draft[k]);
        const note = result[channel.id];

        return (
          <div key={channel.id} className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-gray-900 sm:text-lg">{channel.label}</h2>
                <p className="mt-0.5 break-words text-sm text-gray-500">{channel.description}</p>
              </div>
              {connected && (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-green-50 px-2 py-1 text-xs font-medium text-green-700">
                  <CheckCircle2 size={14} className="shrink-0" /> Ready
                </span>
              )}
            </div>

            <div className="mt-4">
              <label className={labelClass}>Provider</label>
              <select
                className={`${fieldClass} mb-2`}
                value={provider.id}
                onChange={(e) => selectProvider(channel, channel.providers.find((p) => p.id === e.target.value) || provider)}
              >
                {channel.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}{p.badge ? ` - ${p.badge}` : ''}</option>
                ))}
              </select>
              <p className="mt-1 break-words text-xs text-gray-500">{provider.help}</p>
              <a
                href={provider.docs_url}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-green-700 hover:underline"
              >
                <ExternalLink size={12} className="shrink-0" /> {provider.docs_label}
              </a>
            </div>

            {channel.id === 'whatsapp' && provider.id === 'meta_cloud' && webhooks.whatsapp && (
              <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
                <p className="mb-1 text-xs font-medium text-gray-700">Webhook URL (paste this in Meta)</p>
                <code className="block break-all text-xs text-gray-800">{webhooks.whatsapp}</code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(webhooks.whatsapp);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="mt-2 inline-flex h-8 items-center justify-center rounded-md border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <p className="mt-1 text-xs text-gray-500">Meta needs a public HTTPS address. Use your live domain, not localhost.</p>
              </div>
            )}

            <div className="mb-5 mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {provider.fields.map((f) => renderField(f))}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => save(channel)}
                disabled={busy === channel.id}
                className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-green-600 px-5 text-sm font-medium text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === channel.id ? 'Working...' : 'Save'}
              </button>
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  className={`${fieldClass} min-w-0 flex-1`}
                  placeholder={channel.id === 'email' ? 'Test email address' : 'Test phone number'}
                  value={testTo[channel.id] || ''}
                  onChange={(e) => setTestTo({ ...testTo, [channel.id]: e.target.value })}
                />
                <button
                  type="button"
                  onClick={() => test(channel)}
                  disabled={busy === channel.id}
                  className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-green-600 bg-white px-4 text-sm font-medium text-green-700 transition-colors hover:bg-green-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Send test
                </button>
              </div>
            </div>

            {channel.id === 'whatsapp' && (
              <p className="mt-3 text-xs text-gray-500">
                The test message arrives on the phone you type in the box, not on the business phone. A phone that
                is logged in to the business number cannot show its own messages. On a brand new number, Meta can
                only message people outside the 24-hour window with an approved template, and the test number can
                only message numbers on your Meta recipient list.
              </p>
            )}

            {note && (
              <p className={`mt-3 flex items-start gap-1.5 text-sm ${note.ok ? 'text-green-700' : 'text-red-600'}`}>
                {note.ok
                  ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
                  : <XCircle size={14} className="mt-0.5 shrink-0" />}
                <span className="min-w-0 break-words">{note.text}</span>
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
