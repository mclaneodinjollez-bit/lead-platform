import { useEffect, useState } from 'react';
import api from '../api/client';
import IntegrationSetup from '../components/IntegrationSetup';
import { Save } from 'lucide-react';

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

  if (loading) return <div className="text-center py-20">Loading...</div>;

  const tabs = [
    { id: 'integrations', label: 'Integrations' },
    { id: 'business', label: 'Business' },
    { id: 'whatsapp', label: 'WhatsApp' },
    { id: 'email', label: 'Email' },
    { id: 'ai', label: 'AI Assistant' },
    { id: 'followup', label: 'Follow-ups' },
  ];

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Settings</h1>

      <div className="flex gap-2 mb-6 border-b">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setActiveTab(t.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === t.id ? 'border-green-600 text-green-600' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}>
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'integrations' && settings && (
        <IntegrationSetup settings={settings} onSaved={setSettings} />
      )}

      {activeTab === 'business' && tenant && (
        <form onSubmit={saveTenant} className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 space-y-4 max-w-2xl">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Business Name</label>
            <input value={tenant.name || ''} onChange={(e) => setTenant({ ...tenant, name: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Website</label>
            <input value={tenant.website_url || ''} onChange={(e) => setTenant({ ...tenant, website_url: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Industry</label>
            <input value={tenant.industry || ''} onChange={(e) => setTenant({ ...tenant, industry: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Primary Color</label>
            <input type="color" value={tenant.primary_color || '#25D366'} onChange={(e) => setTenant({ ...tenant, primary_color: e.target.value })}
              className="w-20 h-10 border rounded-lg" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Timezone</label>
            <input value={tenant.timezone || 'UTC'} onChange={(e) => setTenant({ ...tenant, timezone: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <button type="submit" disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm">
            <Save size={16} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'whatsapp' && settings && (
        <form onSubmit={saveConfig} className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 space-y-4 max-w-2xl">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">API URL (Evolution API)</label>
            <input value={settings.whatsapp_api_url || ''} onChange={(e) => setSettings({ ...settings, whatsapp_api_url: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" placeholder="https://your-evolution-api.com" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">API Key</label>
            <input value={settings.whatsapp_api_key === '***encrypted***' ? '' : (settings.whatsapp_api_key || '')}
              onChange={(e) => setSettings({ ...settings, whatsapp_api_key: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" placeholder="Enter API key" type="password" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Instance Name</label>
            <input value={settings.whatsapp_instance_name || ''} onChange={(e) => setSettings({ ...settings, whatsapp_instance_name: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number</label>
            <input value={settings.whatsapp_phone_number || ''} onChange={(e) => setSettings({ ...settings, whatsapp_phone_number: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Connection Type</label>
            <select value={settings.whatsapp_connection_type || 'cloud_api'} onChange={(e) => setSettings({ ...settings, whatsapp_connection_type: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm">
              <option value="cloud_api">WhatsApp Cloud API (Recommended)</option>
              <option value="baileys">Baileys (Unofficial)</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Welcome Message</label>
            <textarea value={settings.welcome_message || ''} onChange={(e) => setSettings({ ...settings, welcome_message: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" rows={3} />
          </div>
          <button type="submit" disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm">
            <Save size={16} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'email' && settings && (
        <form onSubmit={saveConfig} className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 space-y-4 max-w-2xl">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">SMTP Host</label>
            <input value={settings.smtp_host || ''} onChange={(e) => setSettings({ ...settings, smtp_host: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Port</label>
              <input type="number" value={settings.smtp_port || 587} onChange={(e) => setSettings({ ...settings, smtp_port: parseInt(e.target.value) })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Secure (TLS)</label>
              <select value={settings.smtp_secure ? 'true' : 'false'} onChange={(e) => setSettings({ ...settings, smtp_secure: e.target.value === 'true' })}
                className="w-full px-4 py-2 border rounded-lg text-sm">
                <option value="false">No (STARTTLS)</option>
                <option value="true">Yes (TLS)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">SMTP User</label>
            <input value={settings.smtp_user || ''} onChange={(e) => setSettings({ ...settings, smtp_user: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">SMTP Password</label>
            <input type="password" value={settings.smtp_password === '***encrypted***' ? '' : (settings.smtp_password || '')}
              onChange={(e) => setSettings({ ...settings, smtp_password: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" placeholder="Enter password" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">From Name</label>
            <input value={settings.smtp_from_name || ''} onChange={(e) => setSettings({ ...settings, smtp_from_name: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">From Email</label>
            <input value={settings.smtp_from_email || ''} onChange={(e) => setSettings({ ...settings, smtp_from_email: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <button type="submit" disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm">
            <Save size={16} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'ai' && settings && (
        <form onSubmit={saveConfig} className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 space-y-4 max-w-2xl">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">AI Provider</label>
            <select value={settings.ai_provider || 'openai'} onChange={(e) => setSettings({ ...settings, ai_provider: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm">
              <option value="openai">OpenAI</option>
              <option value="dify">Dify</option>
              <option value="ollama">Ollama (Local)</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">API URL</label>
            <input value={settings.ai_api_url || ''} onChange={(e) => setSettings({ ...settings, ai_api_url: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" placeholder="https://api.openai.com/v1" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">API Key</label>
            <input type="password" value={settings.ai_api_key === '***encrypted***' ? '' : (settings.ai_api_key || '')}
              onChange={(e) => setSettings({ ...settings, ai_api_key: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" placeholder="Enter API key" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Model</label>
            <input value={settings.ai_model || ''} onChange={(e) => setSettings({ ...settings, ai_model: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" placeholder="gpt-4o-mini" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">System Prompt</label>
            <textarea value={settings.ai_system_prompt || ''} onChange={(e) => setSettings({ ...settings, ai_system_prompt: e.target.value })}
              className="w-full px-4 py-2 border rounded-lg text-sm" rows={5} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Temperature</label>
              <input type="number" step="0.1" min="0" max="2" value={settings.ai_temperature || 0.7}
                onChange={(e) => setSettings({ ...settings, ai_temperature: parseFloat(e.target.value) })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Max Tokens</label>
              <input type="number" value={settings.ai_max_tokens || 500} onChange={(e) => setSettings({ ...settings, ai_max_tokens: parseInt(e.target.value) })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
            </div>
          </div>
          <button type="submit" disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm">
            <Save size={16} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {activeTab === 'followup' && settings && (
        <form onSubmit={saveConfig} className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 space-y-4 max-w-2xl">
          <p className="text-sm text-gray-500 mb-4">Configure follow-up schedule (in hours/days). These apply when requirements are sent.</p>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">First Follow-up (hours after requirements)</label>
            <input type="number" value={settings.followup_rules?.first_hours || 24}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, first_hours: parseInt(e.target.value) } })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Second Follow-up (days after requirements)</label>
            <input type="number" value={settings.followup_rules?.second_days || 3}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, second_days: parseInt(e.target.value) } })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Third Follow-up (days after requirements)</label>
            <input type="number" value={settings.followup_rules?.third_days || 7}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, third_days: parseInt(e.target.value) } })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Max Follow-ups</label>
            <input type="number" value={settings.followup_rules?.max_followups || 5}
              onChange={(e) => setSettings({ ...settings, followup_rules: { ...settings.followup_rules, max_followups: parseInt(e.target.value) } })}
              className="w-full px-4 py-2 border rounded-lg text-sm" />
          </div>
          <button type="submit" disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm">
            <Save size={16} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}
    </div>
  );
}
