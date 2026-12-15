import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  ArrowLeft, Send, Mail, Phone, MapPin, Package, User, Calendar, Trash2, X, Save, CheckCircle2, XCircle,
} from 'lucide-react';

const STATUSES = [
  'new', 'contacted', 'info_collected', 'qualified', 'requirements_sent', 'follow_up',
  'interested', 'application', 'acquired', 'not_interested', 'unqualified', 'lost', 'opted_out',
];

const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

function matchesProduct(requirement: any, productText: string): boolean {
  const tags: string[] = Array.isArray(requirement.applies_to_products)
    ? requirement.applies_to_products.filter(Boolean)
    : [];
  if (tags.length === 0) return true;
  const hay = String(productText || '').toLowerCase().trim();
  if (!hay) return false;
  return tags.some((tag) => {
    const needle = String(tag).toLowerCase().trim();
    if (!needle) return false;
    return hay.includes(needle) || needle.includes(hay);
  });
}

export default function LeadDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role !== 'viewer';
  const canDelete = ['admin', 'sales_manager', 'super_admin'].includes(user?.role || '');

  const [lead, setLead] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [team, setTeam] = useState<any[]>([]);
  const [edit, setEdit] = useState<any>({
    phone: '', full_name: '', email: '', location: '', product_interest: '',
    status: 'new', assigned_to: '', notes: '', consent_given: false, opted_out: false,
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [showSend, setShowSend] = useState(false);
  const [requirements, setRequirements] = useState<any[]>([]);
  const [reqLoading, setReqLoading] = useState(false);
  const [reqError, setReqError] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [channel, setChannel] = useState<'whatsapp' | 'email' | 'both'>('whatsapp');
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<any>(null);

  const fetchLead = async () => {
    try {
      const res = await api.get(`/leads/${id}`);
      const data = res.data;
      setLead(data);
      setEdit({
        phone: data.phone || '',
        full_name: data.full_name || '',
        email: data.email || '',
        location: data.location || '',
        product_interest: data.product_interest || '',
        status: data.status || 'new',
        assigned_to: data.assigned_to || '',
        notes: data.notes || '',
        consent_given: Boolean(data.consent_given),
        opted_out: Boolean(data.opted_out),
      });
      setLoadError('');
    } catch (err: any) {
      setLoadError(err.response?.data?.error || 'Lead not found');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setLead(null);
    fetchLead();
    api.get('/users').then((res) => setTeam(res.data)).catch(() => setTeam([]));
  }, [id]);

  useEffect(() => {
    if (!showSend) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sending) setShowSend(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSend, sending]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      await api.put(`/leads/${id}`, {
        phone: edit.phone,
        full_name: edit.full_name || null,
        email: edit.email || null,
        location: edit.location || null,
        product_interest: edit.product_interest || null,
        status: edit.status,
        assigned_to: edit.assigned_to || null,
        notes: edit.notes || null,
        consent_given: edit.consent_given,
        opted_out: edit.opted_out,
      });
      setMessage('Lead updated');
      await fetchLead();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not update lead');
    } finally {
      setSaving(false);
    }
  };

  const deleteLead = async () => {
    if (!confirm('Delete this lead and its conversations, messages and follow-ups? This cannot be undone.')) return;
    setDeleting(true);
    setError('');
    try {
      await api.delete(`/leads/${id}`);
      navigate('/leads');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not delete lead');
      setDeleting(false);
    }
  };

  const openSendModal = async () => {
    setShowSend(true);
    setSendResult(null);
    setReqError('');
    setReqLoading(true);
    setSelectedIds([]);
    if (lead.phone && lead.email) setChannel('both');
    else if (lead.email) setChannel('email');
    else setChannel('whatsapp');
    try {
      const res = await api.get('/requirements');
      const all: any[] = Array.isArray(res.data) ? res.data : [];
      const active = all.filter((r) => r.is_active !== false);
      setRequirements(active);
      const relevant = active
        .filter((r) => matchesProduct(r, String(lead.product_interest || '')))
        .map((r) => r.id);
      setSelectedIds(relevant);
    } catch (err: any) {
      setReqError(err.response?.data?.error || 'Could not load requirements');
    } finally {
      setReqLoading(false);
    }
  };

  const toggleRequirement = (reqId: string) => {
    setSelectedIds((prev) => (prev.includes(reqId) ? prev.filter((v) => v !== reqId) : [...prev, reqId]));
  };

  const sendRequirements = async () => {
    if (selectedIds.length === 0) {
      setSendResult({ ok: false, message: 'Select at least one requirement to send.' });
      return;
    }
    setSending(true);
    setSendResult(null);
    try {
      const res = await api.post('/requirements/send-to-lead', {
        leadId: id,
        requirementIds: selectedIds,
        channel,
      });
      setSendResult({
        ok: true,
        message: res.data.message || 'Requirements sent to lead',
        deliveredVia: res.data.deliveredVia || {},
        failed: res.data.failed || [],
        channelErrors: res.data.channelErrors || [],
        followUpsCreated: res.data.followUpsCreated ?? 0,
      });
      setMessage('Requirements sent');
      await fetchLead();
    } catch (err: any) {
      const data = err.response?.data || {};
      setSendResult({
        ok: false,
        message: data.error || 'Requirements could not be sent.',
        deliveredVia: {},
        failed: data.failed || [],
        channelErrors: data.channelErrors || [],
        followUpsCreated: 0,
      });
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading...</div>;
  }
  if (!lead) {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-sm text-emerald-500">
        <span>{loadError || 'Lead not found'}</span>
        <button type="button" onClick={() => navigate('/leads')} className="text-sm font-medium text-emerald-700 hover:underline">Back to Leads</button>
      </div>
    );
  }

  const requirementTitle = (reqId: string) => requirements.find((r) => r.id === reqId)?.title || 'Requirement';

  return (
    <div className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-6">
        <button
          type="button"
          onClick={() => navigate('/leads')}
          className="inline-flex items-center gap-2 rounded-lg text-sm font-medium text-gray-600 transition-colors hover:text-gray-900"
        >
          <ArrowLeft size={18} className="shrink-0" /> Back to Leads
        </button>
        {canDelete && (
          <button
            type="button"
            onClick={deleteLead}
            disabled={deleting}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-medium text-emerald-600 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 size={14} className="shrink-0" /> {deleting ? 'Deleting...' : 'Delete Lead'}
          </button>
        )}
      </div>

      {message && (
        <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="min-w-0 break-words">{message}</span>
          <button type="button" onClick={() => setMessage('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}
      {error && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 sm:space-y-6 lg:col-span-2">
          {/* Lead summary */}
          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 break-words text-lg font-bold text-gray-900 sm:text-xl">{lead.full_name || 'Unnamed Lead'}</h2>
              <span className="inline-flex shrink-0 rounded-full bg-gray-100 px-2 py-1 text-xs font-medium text-gray-700">{lead.status.replace(/_/g, ' ')}</span>
              {lead.opted_out && <span className="inline-flex shrink-0 rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-700">opted out</span>}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
              <div className="flex items-start gap-3 text-sm">
                <Phone size={16} className="mt-0.5 shrink-0 text-gray-400" />
                <span className="min-w-0 break-words text-gray-700">{lead.phone}</span>
              </div>
              <div className="flex items-start gap-3 text-sm">
                <Mail size={16} className="mt-0.5 shrink-0 text-gray-400" />
                <span className="min-w-0 break-words text-gray-700">{lead.email || 'Not provided'}</span>
              </div>
              <div className="flex items-start gap-3 text-sm">
                <MapPin size={16} className="mt-0.5 shrink-0 text-gray-400" />
                <span className="min-w-0 break-words text-gray-700">{lead.location || 'Not provided'}</span>
              </div>
              <div className="flex items-start gap-3 text-sm">
                <Package size={16} className="mt-0.5 shrink-0 text-gray-400" />
                <span className="min-w-0 break-words text-gray-700">{lead.product_interest || 'Not specified'}</span>
              </div>
              <div className="flex items-start gap-3 text-sm">
                <User size={16} className="mt-0.5 shrink-0 text-gray-400" />
                <span className="min-w-0 break-words text-gray-700">Assigned: {lead.assigned_first ? `${lead.assigned_first} ${lead.assigned_last}` : 'Unassigned'}</span>
              </div>
              <div className="flex items-start gap-3 text-sm">
                <Calendar size={16} className="mt-0.5 shrink-0 text-gray-400" />
                <span className="min-w-0 break-words text-gray-700">Created: {new Date(lead.created_at).toLocaleString()}</span>
              </div>
            </div>
          </div>

          {/* Editable profile */}
          <form onSubmit={saveProfile} className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <h3 className="mb-4 font-semibold text-gray-900">Lead Details</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="lead-name" className={labelClass}>Full Name</label>
                <input id="lead-name" value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} disabled={!canEdit} className={inputClass} />
              </div>
              <div>
                <label htmlFor="lead-phone" className={labelClass}>Phone (with country code)</label>
                <input id="lead-phone" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} disabled={!canEdit} className={inputClass} placeholder="+256700000000" />
              </div>
              <div>
                <label htmlFor="lead-email" className={labelClass}>Email</label>
                <input id="lead-email" type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} disabled={!canEdit} className={inputClass} />
              </div>
              <div>
                <label htmlFor="lead-location" className={labelClass}>Location</label>
                <input id="lead-location" value={edit.location} onChange={(e) => setEdit({ ...edit, location: e.target.value })} disabled={!canEdit} className={inputClass} />
              </div>
              <div>
                <label htmlFor="lead-product" className={labelClass}>Product Interest</label>
                <input id="lead-product" value={edit.product_interest} onChange={(e) => setEdit({ ...edit, product_interest: e.target.value })} disabled={!canEdit} className={inputClass} />
              </div>
              <div>
                <label htmlFor="lead-status" className={labelClass}>Status</label>
                <select
                  id="lead-status"
                  value={edit.status}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const status = e.target.value;
                    setEdit({ ...edit, status, opted_out: status === 'opted_out' ? true : false });
                  }}
                  className={inputClass}
                >
                  {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="lead-assigned" className={labelClass}>Assigned To</label>
                <select id="lead-assigned" value={edit.assigned_to} onChange={(e) => setEdit({ ...edit, assigned_to: e.target.value })} disabled={!canEdit} className={inputClass}>
                  <option value="">Unassigned</option>
                  {team.map((member) => (
                    <option key={member.id} value={member.id}>{member.first_name} {member.last_name} ({member.role.replace(/_/g, ' ')})</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end gap-2 pb-1">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={edit.consent_given}
                    disabled={!canEdit}
                    onChange={(e) => setEdit({ ...edit, consent_given: e.target.checked })}
                    className="h-4 w-4 rounded border-gray-300 accent-emerald-600"
                  />
                  Consent given
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={edit.opted_out}
                    disabled={!canEdit}
                    onChange={(e) => setEdit({
                      ...edit,
                      opted_out: e.target.checked,
                      status: e.target.checked ? 'opted_out' : (edit.status === 'opted_out' ? 'contacted' : edit.status),
                    })}
                    className="h-4 w-4 rounded border-gray-300 accent-emerald-600"
                  />
                  Opted out (cancels pending follow-ups)
                </label>
              </div>
            </div>
            <div className="mt-4">
              <label htmlFor="lead-notes" className={labelClass}>Notes</label>
              <textarea id="lead-notes" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} disabled={!canEdit} className={`${inputClass} resize-y`} rows={3} placeholder="Private notes about this lead..." />
            </div>
            {canEdit && (
              <div className="mt-4 flex justify-end">
                <button type="submit" disabled={saving} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
                  <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            )}
          </form>

          {/* Requirements sent */}
          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
              <h3 className="font-semibold text-gray-900">Requirements Sent</h3>
              {canEdit && (
                <button
                  type="button"
                  onClick={openSendModal}
                  disabled={lead.opted_out}
                  title={lead.opted_out ? 'This lead opted out. Clear the opt-out before sending.' : undefined}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send size={14} className="shrink-0" /> Send Requirements
                </button>
              )}
            </div>
            {lead.requirements?.length > 0 ? (
              <div className="space-y-2">
                {lead.requirements.map((r: any) => (
                  <div key={r.id} className="flex flex-col gap-2 rounded-lg bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-gray-900">{r.title}</p>
                      <p className="break-words text-xs text-gray-500">
                        Sent via {r.sent_via} &middot; {new Date(r.sent_at).toLocaleString()}
                      </p>
                    </div>
                    <span className={`inline-flex shrink-0 self-start whitespace-nowrap rounded px-2 py-1 text-xs font-medium sm:self-center ${r.completed ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-100 text-emerald-700'}`}>
                      {r.completed ? 'Completed' : 'Sent'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-400">No requirements sent yet</p>
            )}
          </div>

          {/* Follow-ups */}
          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <h3 className="mb-4 font-semibold text-gray-900">Follow-ups</h3>
            {lead.followUps?.length > 0 ? (
              <div className="space-y-2">
                {lead.followUps.map((f: any) => (
                  <div key={f.id} className="flex flex-col gap-2 rounded-lg bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900">Follow-up #{f.followup_number}</p>
                      <p className="break-words text-xs text-gray-500">
                        {new Date(f.scheduled_at).toLocaleString()} &middot; {f.channel}
                        {f.sent_at ? ` · sent ${new Date(f.sent_at).toLocaleString()}` : ''}
                      </p>
                      {f.error_message && <p className="mt-1 break-words text-xs text-emerald-600">{f.error_message}</p>}
                    </div>
                    <span className={`inline-flex shrink-0 self-start whitespace-nowrap rounded px-2 py-1 text-xs font-medium sm:self-center ${
                      f.status === 'sent' ? 'bg-emerald-100 text-emerald-700' :
                      f.status === 'pending' ? 'bg-emerald-100 text-emerald-700' :
                      f.status === 'processing' ? 'bg-emerald-100 text-emerald-700' :
                      f.status === 'cancelled' || f.status === 'skipped' ? 'bg-gray-100 text-gray-700' : 'bg-emerald-100 text-emerald-700'
                    }`}>{f.status}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-400">No follow-ups scheduled</p>
            )}
          </div>
        </div>

        {/* Activity feed */}
        <div className="min-w-0 self-start rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
          <h3 className="mb-4 font-semibold text-gray-900">Activity History</h3>
          <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1 sm:max-h-[600px]">
            {lead.activities?.map((a: any) => (
              <div key={a.id} className="flex items-start gap-3 border-b border-gray-50 pb-3 text-sm last:border-b-0 last:pb-0">
                <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-gray-900">{a.description}</p>
                  <p className="break-words text-xs text-gray-500">{new Date(a.created_at).toLocaleString()}</p>
                </div>
              </div>
            ))}
            {(!lead.activities || lead.activities.length === 0) && (
              <p className="text-sm text-gray-400">No activity yet</p>
            )}
          </div>
        </div>
      </div>

      {/* Send requirements modal */}
      {showSend && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !sending && setShowSend(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="send-requirements-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="send-requirements-title" className="text-lg font-bold text-gray-900">Send Requirements</h2>
                <p className="mt-0.5 break-words text-sm text-gray-500">Choose what to send to {lead.full_name || lead.phone}.</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => !sending && setShowSend(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
              >
                <X size={18} />
              </button>
            </div>

            {reqLoading ? (
              <p className="py-8 text-center text-sm text-gray-500">Loading requirements...</p>
            ) : reqError ? (
              <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{reqError}</div>
            ) : requirements.length === 0 ? (
              <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
                There are no active requirements yet. Create one on the Requirements page first.
              </p>
            ) : (
              <>
                <div className="mb-4">
                  <label htmlFor="send-channel" className={labelClass}>Delivery channel</label>
                  <select
                    id="send-channel"
                    value={channel}
                    disabled={sending}
                    onChange={(e) => setChannel(e.target.value as 'whatsapp' | 'email' | 'both')}
                    className={inputClass}
                  >
                    <option value="whatsapp">WhatsApp{lead.phone ? '' : ' (no phone on lead)'}</option>
                    <option value="email">Email{lead.email ? ` (${lead.email})` : ' (no email on lead)'}</option>
                    <option value="both">WhatsApp and Email</option>
                  </select>
                  {channel !== 'email' && !lead.phone && <p className="mt-1 text-xs text-emerald-600">This lead has no phone number.</p>}
                  {channel !== 'whatsapp' && !lead.email && <p className="mt-1 text-xs text-emerald-600">This lead has no email address.</p>}
                </div>

                <div className="mb-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className={labelClass}>Requirements</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds(selectedIds.length === requirements.length ? [] : requirements.map((r) => r.id))}
                      className="text-xs font-medium text-emerald-700 hover:underline"
                    >
                      {selectedIds.length === requirements.length ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border border-gray-200 p-2">
                    {requirements.map((r) => (
                      <label key={r.id} className="flex cursor-pointer items-start gap-2.5 rounded-md p-2 text-sm hover:bg-gray-50">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(r.id)}
                          onChange={() => toggleRequirement(r.id)}
                          disabled={sending}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium text-gray-900">{r.title}</span>
                          <span className="block break-words text-xs text-gray-500">
                            {r.file_name ? `File: ${r.file_name}` : r.external_link ? 'Link' : r.description || r.category}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {selectedIds.length} selected. Sending also schedules the automatic follow-ups.
                  </p>
                </div>

                {sendResult && (
                  <div className={`mb-4 rounded-lg p-3 text-sm ${sendResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-emerald-50 text-emerald-700'}`}>
                    <p className="flex items-start gap-2 font-medium">
                      {sendResult.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}
                      <span className="min-w-0 break-words">{sendResult.message}</span>
                    </p>
                    {sendResult.ok && Object.keys(sendResult.deliveredVia || {}).length > 0 && (
                      <ul className="mt-2 space-y-1 pl-6 text-xs">
                        {Object.entries(sendResult.deliveredVia).map(([reqId, channels]) => (
                          <li key={reqId} className="break-words">
                            {requirementTitle(reqId)}: sent via {(channels as string[]).join(' and ')}
                          </li>
                        ))}
                      </ul>
                    )}
                    {sendResult.failed?.length > 0 && (
                      <div className="mt-2">
                        <p className="text-xs font-semibold">Not delivered:</p>
                        <ul className="mt-1 space-y-1 pl-4 text-xs">
                          {sendResult.failed.map((f: any) => (
                            <li key={f.id} className="list-disc break-words">{f.title}: {f.error}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {sendResult.channelErrors?.length > 0 && sendResult.ok && (
                      <ul className="mt-2 space-y-1 pl-4 text-xs">
                        {sendResult.channelErrors.map((e: string) => <li key={e} className="list-disc break-words">{e}</li>)}
                      </ul>
                    )}
                    {sendResult.ok && sendResult.followUpsCreated > 0 && (
                      <p className="mt-2 text-xs">{sendResult.followUpsCreated} follow-up(s) scheduled automatically.</p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSend(false)}
                    disabled={sending}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
                  >
                    {sendResult?.ok ? 'Done' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={sendRequirements}
                    disabled={sending || selectedIds.length === 0}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send size={15} className="shrink-0" /> {sending ? 'Sending...' : `Send ${selectedIds.length || ''}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
