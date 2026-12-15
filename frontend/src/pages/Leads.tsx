import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { Plus, Search, Download } from 'lucide-react';

const STATUSES = ['new', 'contacted', 'info_collected', 'qualified', 'requirements_sent', 'follow_up', 'interested', 'application', 'acquired', 'not_interested', 'unqualified', 'lost', 'opted_out'];

export default function Leads() {
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [newLead, setNewLead] = useState({ phone: '', full_name: '', email: '', location: '', product_interest: '' });
  const navigate = useNavigate();

  const fetchLeads = async () => {
    setLoading(true);
    try {
      const params: any = { page, limit: 20 };
      if (search) params.search = search;
      if (statusFilter) params.status = statusFilter;
      const res = await api.get('/leads', { params });
      setLeads(res.data.data);
      setTotal(res.data.pagination.total);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchLeads(); }, [page, statusFilter]);

  const handleSearch = (e: React.FormEvent) => { e.preventDefault(); setPage(1); fetchLeads(); };

  const createLead = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/leads', newLead);
      setShowCreate(false);
      setNewLead({ phone: '', full_name: '', email: '', location: '', product_interest: '' });
      fetchLeads();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed');
    }
  };

  const statusColor = (s: string) => {
    const colors: Record<string, string> = {
      new: 'bg-blue-100 text-blue-700', contacted: 'bg-cyan-100 text-cyan-700',
      info_collected: 'bg-indigo-100 text-indigo-700', qualified: 'bg-purple-100 text-purple-700',
      requirements_sent: 'bg-yellow-100 text-yellow-700', follow_up: 'bg-orange-100 text-orange-700',
      interested: 'bg-green-100 text-green-700', application: 'bg-teal-100 text-teal-700',
      acquired: 'bg-emerald-100 text-emerald-700', not_interested: 'bg-gray-100 text-gray-700',
      unqualified: 'bg-red-100 text-red-700', lost: 'bg-red-200 text-red-800',
      opted_out: 'bg-gray-200 text-gray-800',
    };
    return colors[s] || 'bg-gray-100 text-gray-700';
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Leads</h1>
        <div className="flex gap-2">
          <button onClick={() => window.open('/api/leads/export/csv', '_blank')}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-lg text-sm hover:bg-gray-50">
            <Download size={16} /> Export
          </button>
          <button onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700">
            <Plus size={16} /> New Lead
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl shadow-sm p-4 mb-6 border border-gray-100 flex flex-wrap gap-4">
        <form onSubmit={handleSearch} className="flex gap-2 flex-1 min-w-[200px]">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search leads..."
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <button type="submit" className="px-4 py-2 bg-gray-100 rounded-lg text-sm hover:bg-gray-200">Search</button>
        </form>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          className="px-4 py-2 border border-gray-300 rounded-lg text-sm">
          <option value="">All Statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Name</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Phone</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Email</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Product</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Status</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Source</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Created</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="text-center py-10 text-gray-400">Loading...</td></tr>
              ) : leads.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-10 text-gray-400">No leads found</td></tr>
              ) : leads.map((lead) => (
                <tr key={lead.id} className="border-b border-gray-50 hover:bg-gray-50 cursor-pointer"
                  onClick={() => navigate(`/leads/${lead.id}`)}>
                  <td className="px-4 py-3 font-medium text-gray-900">{lead.full_name || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{lead.phone}</td>
                  <td className="px-4 py-3 text-gray-600">{lead.email || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{lead.product_interest || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${statusColor(lead.status)}`}>
                      {lead.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500">{lead.source}</td>
                  <td className="px-4 py-3 text-gray-500">{new Date(lead.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t">
          <span className="text-sm text-gray-500">Total: {total}</span>
          <div className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(p => p - 1)}
              className="px-3 py-1 border rounded text-sm disabled:opacity-50">Prev</button>
            <span className="px-3 py-1 text-sm">Page {page}</span>
            <button disabled={page * 20 >= total} onClick={() => setPage(p => p + 1)}
              className="px-3 py-1 border rounded text-sm disabled:opacity-50">Next</button>
          </div>
        </div>
      </div>

      {/* Create modal */}
      {showCreate && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-full max-w-md">
            <h2 className="text-lg font-bold mb-4">New Lead</h2>
            <form onSubmit={createLead} className="space-y-4">
              <input placeholder="Phone *" value={newLead.phone} onChange={(e) => setNewLead({ ...newLead, phone: e.target.value })} required
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <input placeholder="Full Name" value={newLead.full_name} onChange={(e) => setNewLead({ ...newLead, full_name: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <input placeholder="Email" value={newLead.email} onChange={(e) => setNewLead({ ...newLead, email: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <input placeholder="Location" value={newLead.location} onChange={(e) => setNewLead({ ...newLead, location: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <input placeholder="Product Interest" value={newLead.product_interest} onChange={(e) => setNewLead({ ...newLead, product_interest: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm">Create</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
