import { useEffect, useState } from 'react';
import api from '../api/client';
import IntegrationSetup from '../components/IntegrationSetup';
import { Save } from 'lucide-react';

const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const cardClass = 'w-full max-w-2xl space-y-4 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6';
const saveButtonClass = 'inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-green-600 px-4 text-sm font-medium text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50';

export default function Settings() {
  const [tenant, setTenant] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('business');

  useEffect(() => {
    api.get('/settings').then((res) => {
      setTenant(res.data.tenant);
      setSettings(res.data.settings);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const saveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put('/settings/tenant', tenant);
      setTenant(res.data);
      alert('Business settings saved');
    } catch (err: any) { alert(err.response?.data?.error || 'Failed'); }
    finally { setSaving(false); }
  };

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put('/settings/config', settings);
      setSettings(res.data);
      alert('Configuration saved');
    } catch (err: any) { alert(err.response?.data?.error || 'Failed'); }
    finally { setSaving(false); }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading...</div>;
  }

  const tabs = [
    { id: 'integrations', label: 'Integrations' },
    { id: 'business', label: 'Business' },
    { id: 'whatsapp', label: 'WhatsApp' },
    { id: 'email', label: 'Email' },
    { id: 'ai', label: 'AI Assistant' },
    { id: 'followup', label: 'Follow-ups' },
  ];

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Settings</h1>

      <div
        role="tablist"
        aria-label="Settings sections"
        className="scrollbar-none -mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-gray-200 px-4 sm:mx-0 sm:mb-6 sm:px-0"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            onClick={() => setActiveTab(t.id)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors sm:px-4 ${
              activeTab === t.id
                ? 'border-green-600 text-green-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'integrations' && settings && (
        <IntegrationSetup settings={settings} onSaved={setSettings} />
      )}

      {activeTab === 'business' && tenant && (
        <form onSubmit={saveTenant} className={cardClass}>
          <div>
            <label htmlFor="tenant-name" className={labelClass}>Business Name</label>
            <input
              id="tenant-name"
              value={tenant.name || ''}
              onChange={(e) => setTenant({ ...tenant, name: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-website" className={labelClass}>Website</label>
            <input
              id="tenant-website"
              value={tenant.website_url || ''}
              onChange={(e) => setTenant({ ...tenant, website_url: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-industry" className={labelClass}>Industry</label>
            <input
              id="tenant-industry"
              value={tenant.industry || ''}
              onChange={(e) => setTenant({ ...tenant, industry: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-color" className={labelClass}>Primary Color</label>
            <input
              id="tenant-color"
              type="color"
              value={tenant.primary_color || '#25D366'}
              onChange={(e) => setTenant({ ...tenant, primary_color: e.target.value })}
              className="h-10 w-20 cursor-pointer rounded-lg border border-gray-300 bg-white p-1"
            />
          </div>
          <div>
            <label htmlFor="tenant-timezone" className={labelClass}>Timezone</label>
            <input
              id="tenant-timezone"
              value={tenant.timezone || 'UTC'}
              onChange={(e) => setTenant({ ...tenant, timezone: e.target.value })}
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={saving} className={saveButtonClass}>
            <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'whatsapp' && settings && (
        <form onSubmit={saveConfig} className={cardClass}>
          <div>
            <label htmlFor="wa-api-url" className={labelClass}>API URL (Evolution API)</label>
            <input
              id="wa-api-url"
              value={settings.whatsapp_api_url || ''}
              onChange={(e) => setSettings({ ...settings, whatsapp_api_url: e.target.value })}
              className={inputClass}
              placeholder="https://your-evolution-api.com"
            />
          </div>
          <div>
            <label htmlFor="wa-api-key" className={labelClass}>API Key</label>
            <input
              id="wa-api-key"
              value={settings.whatsapp_api_key === '***encrypted***' ? '' : (settings.whatsapp_api_key || '')}
              onChange={(e) => setSettings({ ...settings, whatsapp_api_key: e.target.value })}
              className={inputClass}
              placeholder="Enter API key"
              type="password"
            />
          </div>
          <div>
            <label htmlFor="wa-instance" className={labelClass}>Instance Name</label>
            <input
              id="wa-instance"
              value={settings.whatsapp_instance_name || ''}
              onChange={(e) => setSettings({ ...settings, whatsapp_instance_name: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="wa-phone" className={labelClass}>Phone Number</label>
            <input
              id="wa-phone"
              value={settings.whatsapp_phone_number || ''}
              onChange={(e) => setSettings({ ...settings, whatsapp_phone_number: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="wa-connection" className={labelClass}>Connection Type</label>
            <select
              id="wa-connection"
              value={settings.whatsapp_connection_type || 'cloud_api'}
              onChange={(e) => setSettings({ ...settings, whatsapp_connection_type: e.target.value })}
              className={inputClass}
            >
              <option value="cloud_api">WhatsApp Cloud API (Recommended)</option>
              <option value="baileys">Baileys (Unofficial)</option>
            </select>
          </div>
          <div>
            <label htmlFor="wa-welcome" className={labelClass}>Welcome Message</label>
            <textarea
              id="wa-welcome"
              value={settings.welcome_message || ''}
              onChange={(e) => setSettings({ ...settings, welcome_message: e.target.value })}
              className={`${inputClass} resize-y`}
              rows={3}
            />
          </div>
          <button type="submit" disabled={saving} className={saveButtonClass}>
            <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'email' && settings && (
        <form onSubmit={saveConfig} className={cardClass}>
          <div>
            <label htmlFor="smtp-host" className={labelClass}>SMTP Host</label>
            <input
              id="smtp-host"
              value={settings.smtp_host || ''}
              onChange={(e) => setSettings({ ...settings, smtp_host: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="smtp-port" className={labelClass}>Port</label>
              <input
                id="smtp-port"
                type="number"
                value={settings.smtp_port || 587}
                onChange={(e) => setSettings({ ...settings, smtp_port: parseInt(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="smtp-secure" className={labelClass}>Secure (TLS)</label>
              <select
                id="smtp-secure"
                value={settings.smtp_secure ? 'true' : 'false'}
                onChange={(e) => setSettings({ ...settings, smtp_secure: e.target.value === 'true' })}
                className={inputClass}
              >
                <option value="false">No (STARTTLS)</option>
                <option value="true">Yes (TLS)</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="smtp-user" className={labelClass}>SMTP User</label>
            <input
              id="smtp-user"
              value={settings.smtp_user || ''}
              onChange={(e) => setSettings({ ...settings, smtp_user: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="smtp-password" className={labelClass}>SMTP Password</label>
            <input
              id="smtp-password"
              type="password"
              value={settings.smtp_password === '***encrypted***' ? '' : (settings.smtp_password || '')}
              onChange={(e) => setSettings({ ...settings, smtp_password: e.target.value })}
              className={inputClass}
              placeholder="Enter password"
            />
          </div>
          <div>
            <label htmlFor="smtp-from-name" className={labelClass}>From Name</label>
            <input
              id="smtp-from-name"
              value={settings.smtp_from_name || ''}
              onChange={(e) => setSettings({ ...settings, smtp_from_name: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="smtp-from-email" className={labelClass}>From Email</label>
            <input
              id="smtp-from-email"
              value={settings.smtp_from_email || ''}
              onChange={(e) => setSettings({ ...settings, smtp_from_email: e.target.value })}
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={saving} className={saveButtonClass}>
            <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'ai' && settings && (
        <form onSubmit={saveConfig} className={cardClass}>
          <div>
            <label htmlFor="ai-provider" className={labelClass}>AI Provider</label>
            <select
              id="ai-provider"
              value={settings.ai_provider || 'openai'}
              onChange={(e) => setSettings({ ...settings, ai_provider: e.target.value })}
              className={inputClass}
            >
              <option value="openai">OpenAI</option>
              <option value="dify">Dify</option>
              <option value="ollama">Ollama (Local)</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label htmlFor="ai-api-url" className={labelClass}>API URL</label>
            <input
              id="ai-api-url"
              value={settings.ai_api_url || ''}
              onChange={(e) => setSettings({ ...settings, ai_api_url: e.target.value })}
              className={inputClass}
              placeholder="https://api.openai.com/v1"
            />
          </div>
          <div>
            <label htmlFor="ai-api-key" className={labelClass}>API Key</label>
            <input
              id="ai-api-key"
              type="password"
              value={settings.ai_api_key === '***encrypted***' ? '' : (settings.ai_api_key || '')}
              onChange={(e) => setSettings({ ...settings, ai_api_key: e.target.value })}
              className={inputClass}
              placeholder="Enter API key"
            />
          </div>
          <div>
            <label htmlFor="ai-model" className={labelClass}>Model</label>
            <input
              id="ai-model"
              value={settings.ai_model || ''}
              onChange={(e) => setSettings({ ...settings, ai_model: e.target.value })}
              className={inputClass}
              placeholder="gpt-4o-mini"
            />
          </div>
          <div>
            <label htmlFor="ai-system-prompt" className={labelClass}>System Prompt</label>
            <textarea
              id="ai-system-prompt"
              value={settings.ai_system_prompt || ''}
              onChange={(e) => setSettings({ ...settings, ai_system_prompt: e.target.value })}
              className={`${inputClass} resize-y`}
              rows={5}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ai-temperature" className={labelClass}>Temperature</label>
              <input
                id="ai-temperature"
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={settings.ai_temperature || 0.7}
                onChange={(e) => setSettings({ ...settings, ai_temperature: parseFloat(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ai-max-tokens" className={labelClass}>Max Tokens</label>
              <input
                id="ai-max-tokens"
                type="number"
                value={settings.ai_max_tokens || 500}
                onChange={(e) => setSettings({ ...settings, ai_max_tokens: parseInt(e.target.value) })}
                className={inputClass}
              />
            </div>
          </div>
          <button type="submit" disabled={saving} className={saveButtonClass}>
            <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'followup' && settings && (
        <form onSubmit={saveConfig} className={cardClass}>
          <p className="text-sm text-gray-500">
            Configure follow-up schedule (in hours/days). These apply when requirements are sent.
          </p>
          <div>
            <label htmlFor="followup-first" className={labelClass}>First Follow-up (hours after requirements)</label>
            <input
              id="followup-first"
              type="number"
              value={settings.followup_rules?.first_hours || 24}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, first_hours: parseInt(e.target.value) } })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="followup-second" className={labelClass}>Second Follow-up (days after requirements)</label>
            <input
              id="followup-second"
              type="number"
              value={settings.followup_rules?.second_days || 3}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, second_days: parseInt(e.target.value) } })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="followup-third" className={labelClass}>Third Follow-up (days after requirements)</label>
            <input
              id="followup-third"
              type="number"
              value={settings.followup_rules?.third_days || 7}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, third_days: parseInt(e.target.value) } })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="followup-max" className={labelClass}>Max Follow-ups</label>
            <input
              id="followup-max"
              type="number"
              value={settings.followup_rules?.max_followups || 5}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, max_followups: parseInt(e.target.value) } })}
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={saving} className={saveButtonClass}>
            <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}
    </div>
  );
}
