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

  if (loading) return <div className="text-center py-20">Loading...</div>;
  if (!lead) return <div className="text-center py-20 text-red-500">Lead not found</div>;

  const statuses = ['new', 'contacted', 'info_collected', 'qualified', 'requirements_sent', 'follow_up', 'interested', 'application', 'acquired', 'not_interested', 'unqualified', 'lost', 'opted_out'];

  return (
    <div>
      <button onClick={() => navigate('/leads')} className="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6">
        <ArrowLeft size={18} /> Back to Leads
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Lead info */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
            <h2 className="text-xl font-bold mb-4">{lead.full_name || 'Unnamed Lead'}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center gap-3 text-sm">
                <Phone size={16} className="text-gray-400" />
                <span>{lead.phone}</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Mail size={16} className="text-gray-400" />
                <span>{lead.email || 'Not provided'}</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <MapPin size={16} className="text-gray-400" />
                <span>{lead.location || 'Not provided'}</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Package size={16} className="text-gray-400" />
                <span>{lead.product_interest || 'Not specified'}</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <User size={16} className="text-gray-400" />
                <span>Assigned: {lead.assigned_first ? `${lead.assigned_first} ${lead.assigned_last}` : 'Unassigned'}</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Calendar size={16} className="text-gray-400" />
                <span>Created: {new Date(lead.created_at).toLocaleString()}</span>
              </div>
            </div>
          </div>

          {/* Status update */}
          <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
            <h3 className="font-semibold mb-4">Update Status</h3>
            <div className="flex gap-3">
              <select value={newStatus} onChange={(e) => setNewStatus(e.target.value)}
                className="flex-1 px-4 py-2 border rounded-lg text-sm">
                {statuses.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
              </select>
              <button onClick={updateStatus} className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm">Update</button>
            </div>
            <textarea value={note || lead.notes || ''} onChange={(e) => setNote(e.target.value)}
              placeholder="Notes..." className="w-full mt-3 px-4 py-2 border rounded-lg text-sm" rows={3} />
          </div>

          {/* Requirements sent */}
          <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold">Requirements Sent</h3>
              <button onClick={sendRequirements} className="flex items-center gap-2 px-3 py-1.5 bg-green-600 text-white rounded-lg text-xs">
                <Send size={14} /> Send Requirements
              </button>
            </div>
            {lead.requirements?.length > 0 ? (
              <div className="space-y-2">
                {lead.requirements.map((r: any) => (
                  <div key={r.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                    <div>
                      <p className="text-sm font-medium">{r.title}</p>
                      <p className="text-xs text-gray-500">Sent via {r.sent_via} &middot; {new Date(r.sent_at).toLocaleString()}</p>
                    </div>
                    <span className={`text-xs px-2 py-1 rounded ${r.completed ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                      {r.completed ? 'Completed' : 'Pending'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-400 text-sm">No requirements sent yet</p>
            )}
          </div>

          {/* Follow-ups */}
          <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
            <h3 className="font-semibold mb-4">Follow-ups</h3>
            {lead.followUps?.length > 0 ? (
              <div className="space-y-2">
                {lead.followUps.map((f: any) => (
                  <div key={f.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                    <div>
                      <p className="text-sm font-medium">Follow-up #{f.followup_number}</p>
                      <p className="text-xs text-gray-500">{new Date(f.scheduled_at).toLocaleString()} &middot; {f.channel}</p>
                    </div>
                    <span className={`text-xs px-2 py-1 rounded ${
                      f.status === 'sent' ? 'bg-green-100 text-green-700' :
                      f.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                      f.status === 'cancelled' ? 'bg-gray-100 text-gray-700' : 'bg-red-100 text-red-700'
                    }`}>{f.status}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-400 text-sm">No follow-ups scheduled</p>
            )}
          </div>
        </div>

        {/* Activity feed */}
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
          <h3 className="font-semibold mb-4">Activity History</h3>
          <div className="space-y-3 max-h-[600px] overflow-auto">
            {lead.activities?.map((a: any) => (
              <div key={a.id} className="flex items-start gap-3 text-sm border-b border-gray-50 pb-3">
                <div className="w-2 h-2 rounded-full bg-green-500 mt-1.5 flex-shrink-0" />
                <div>
                  <p className="text-gray-900">{a.description}</p>
                  <p className="text-xs text-gray-500">{new Date(a.created_at).toLocaleString()}</p>
                </div>
              </div>
            ))}
            {(!lead.activities || lead.activities.length === 0) && (
              <p className="text-gray-400 text-sm">No activity yet</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
