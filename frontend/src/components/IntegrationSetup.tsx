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
    const common = 'input';

    return (
      <div key={field.key} className={field.type === 'textarea' ? 'md:col-span-2' : ''}>
        <label className="label block text-sm font-medium text-foreground mb-1">{field.label}</label>
        {field.type === 'bool' ? (
          <label className="flex items-center gap-2 text-sm text-foreground/70 py-2">
            <input type="checkbox" checked={!!draft[field.key]} onChange={(e) => setValue(field.key, e.target.checked)} />
            {field.help || 'On'}
          </label>
        ) : field.type === 'textarea' ? (
          <textarea rows={3} className={`${common} appearance-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder-muted-foreground focus:border-placeholder focus:outline-none focus:ring-2 focus:ring-primary/20 transition-colors`} placeholder={field.placeholder}
            value={value} onChange={(e) => setValue(field.key, e.target.value)} />
        ) : field.type === 'select' ? (
          <select className={`${common} appearance-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground select-none focus:outline-none focus:ring-2 focus:ring-primary/20 bg-no-repeat right-4 top-1/2 bg-[url(data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16' fill='none'%3E%3Cpath d='M2 5l6 6 6-4' stroke='%2364748b' stroke-width='2'/%3E%3C/svg%3E)'}`}
            value={value} onChange={(e) => setValue(field.key, e.target.value)}>
            {(field.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ) : (
          <input
            type={field.secret ? 'password' : field.type === 'number' ? 'number' : 'text'}
            className={`${common} appearance-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 transition-colors`}
            placeholder={masked ? 'Saved. Leave blank to keep it.' : field.placeholder}
            value={masked ? '' : value}
            onChange={(e) => setValue(field.key, field.type === 'number' ? parseInt(e.target.value) : e.target.value)}
          />
        )}
        {field.help && field.type !== 'bool' && <p className="text-xs text-muted-foreground mt-1">{field.help}</p>}
      </div>
    );
  };

  if (channels.length === 0) return <div className="text-center py-10 text-muted-foreground">Loading integrations...</div>;

  return (
    <div className="space-y-6 max-w-3xl">
      <p className="text-sm text-muted-foreground">
        Pick a provider for each channel. Fill the fields, save, then send a test message.
        Each provider has a link that shows where to get the details.
      </p>

      {channels.map((channel) => {
        const provider = providerOf(channel);
        const connected = provider.require.every((k) => !!draft[k]);
        const note = result[channel.id];

        return (
          <div key={channel.id} className="card p-6">
            <div className="flex items-start justify-between gap-3 mb-1">
              <div>
                <h2 className="text-lg font-semibold text-foreground">{channel.label}</h2>
                <p className="text-sm text-muted-foreground">{channel.description}</p>
              </div>
              {connected && (
                <span className="flex items-center gap-1 text-xs font-medium text-primary bg-primary/5 px-2 py-1 rounded-full">
                  <CheckCircle2 size={14} /> Ready
                </span>
              )}
            </div>

            <div className="mt-4">
              <label className="block text-sm font-medium text-foreground mb-1">Provider</label>
              <select
                className="w-full appearance-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground select-none focus:outline-none focus:ring-2 focus:ring-primary/20 mb-2"
                value={provider.id}
                onChange={(e) => selectProvider(channel, channel.providers.find((p) => p.id === e.target.value) || provider)}
              >
                {channel.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}{p.badge ? ` - ${p.badge}` : ''}</option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground mt-1">{provider.help}</p>
              <a href={provider.docs_url} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline mt-1">
                <ExternalLink size={12} /> {provider.docs_label}
              </a>
            </div>

            {channel.id === 'whatsapp' && provider.id === 'meta_cloud' && webhooks.whatsapp && (
              <div className="mt-4 card p-3">
                <p className="text-xs font-medium text-foreground/70 mb-1">Webhook URL (paste this in Meta)</p>
                <code className="block text-xs text-foreground/90 break-all">{webhooks.whatsapp}</code>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(webhooks.whatsapp);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="mt-2 px-3 py-1 rounded text-sm text-foreground/70"
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <p className="text-xs text-muted-foreground mt-1">Meta needs a public HTTPS address. Use your live domain, not localhost.</p>
              </div>
            )}

            <div className="mb-4">
              {provider.fields.map((f) => renderField(f))}
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-4">
              <button onClick={() => save(channel)} disabled={busy === channel.id}
                className="btn btn-primary">
                {busy === channel.id ? 'Working...' : 'Save'}
              </button>
              <input
                className="input"
                placeholder={channel.id === 'email' ? 'Test email address' : 'Test phone number'}
                value={testTo[channel.id] || ''}
                onChange={(e) => setTestTo({ ...testTo, [channel.id]: e.target.value })}
              />
              <button onClick={() => test(channel)} disabled={busy === channel.id}
                className="btn btn-secondary">
                Send test
              </button>
            </div>

            {channel.id === 'whatsapp' && (
              <p className="text-xs text-muted-foreground mt-3">
                The test message arrives on the phone you type in the box, not on the business phone. A phone that
                is logged in to the business number cannot show its own messages. On a brand new number, Meta can
                only message people outside the 24-hour window with an approved template, and the test number can
                only message numbers on your Meta recipient list.
              </p>
            )}

            {note && (
              <p className="flex items-center gap-1 text-sm mt-3">
                {note.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {note.text}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
