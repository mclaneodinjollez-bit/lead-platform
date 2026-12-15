import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { ArrowLeft, Send, Mail, Phone, MapPin, Package, User, Calendar } from 'lucide-react';

export default function LeadDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [lead, setLead] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [newStatus, setNewStatus] = useState('');
  const [note, setNote] = useState('');

  const fetchLead = async () => {
    try {
      const res = await api.get(`/leads/${id}`);
      setLead(res.data);
      setNewStatus(res.data.status);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchLead(); }, [id]);

  const updateStatus = async () => {
    try {
      await api.put(`/leads/${id}`, { status: newStatus, notes: note || lead.notes });
      fetchLead();
    } catch (e) {
      console.error(e);
    }
  };

  const sendRequirements = async () => {
    const reqs = prompt('Enter requirement IDs (comma-separated):');
    if (!reqs) return;
    try {
      await api.post('/requirements/send-to-lead', {
        leadId: id,
        requirementIds: reqs.split(',').map(s => s.trim()),
        channel: 'both',
      });
      alert('Requirements sent!');
      fetchLead();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed');
    }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading...</div>;
  }
  if (!lead) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-red-500">Lead not found</div>;
  }

  const statuses = ['new', 'contacted', 'info_collected', 'qualified', 'requirements_sent', 'follow_up', 'interested', 'application', 'acquired', 'not_interested', 'unqualified', 'lost', 'opted_out'];

  const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20';

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => navigate('/leads')}
        className="mb-4 inline-flex items-center gap-2 rounded-lg text-sm font-medium text-gray-600 transition-colors hover:text-gray-900 sm:mb-6"
      >
        <ArrowLeft size={18} className="shrink-0" /> Back to Leads
      </button>

      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
        {/* Lead info */}
        <div className="min-w-0 space-y-4 sm:space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <h2 className="mb-4 break-words text-lg font-bold text-gray-900 sm:text-xl">{lead.full_name || 'Unnamed Lead'}</h2>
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

          {/* Status update */}
          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <h3 className="mb-4 font-semibold text-gray-900">Update Status</h3>
            <div className="flex flex-col gap-3 sm:flex-row">
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value)}
                className={`${inputClass} h-10 min-w-0 flex-1`}
              >
                {statuses.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
              </select>
              <button
                onClick={updateStatus}
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-green-600 px-4 text-sm font-medium text-white transition-colors hover:bg-green-700"
              >
                Update
              </button>
            </div>
            <textarea
              value={note || lead.notes || ''}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Notes..."
              className={`${inputClass} mt-3 resize-y`}
              rows={3}
            />
          </div>

          {/* Requirements sent */}
          <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
              <h3 className="font-semibold text-gray-900">Requirements Sent</h3>
              <button
                onClick={sendRequirements}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-green-600 px-3 text-xs font-medium text-white transition-colors hover:bg-green-700"
              >
                <Send size={14} className="shrink-0" /> Send Requirements
              </button>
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
                    <span className={`inline-flex shrink-0 self-start whitespace-nowrap rounded px-2 py-1 text-xs font-medium sm:self-center ${r.completed ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                      {r.completed ? 'Completed' : 'Pending'}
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
                      </p>
                    </div>
                    <span className={`inline-flex shrink-0 self-start whitespace-nowrap rounded px-2 py-1 text-xs font-medium sm:self-center ${
                      f.status === 'sent' ? 'bg-green-100 text-green-700' :
                      f.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                      f.status === 'cancelled' ? 'bg-gray-100 text-gray-700' : 'bg-red-100 text-red-700'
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
                <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-green-500" />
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
    </div>
  );
}
