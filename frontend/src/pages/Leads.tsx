import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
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
  const [exporting, setExporting] = useState(false);
  const [actionError, setActionError] = useState('');
  const { user } = useAuth();
  const canEdit = user?.role !== 'viewer';
  const navigate = useNavigate();

  const fetchLeads = async (pageNumber = page) => {
    setLoading(true);
    try {
      const params: any = { page: pageNumber, limit: 20 };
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

  useEffect(() => { fetchLeads(page); }, [page, statusFilter]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchLeads(1);
  };

  const handleExport = async () => {
    setActionError('');
    setExporting(true);
    try {
      const res = await api.get('/leads/export/csv', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const disposition = String(res.headers['content-disposition'] || '');
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const link = document.createElement('a');
      link.href = url;
      link.download = match?.[1] || 'leads.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      let message = 'Could not export leads.';
      const data = err?.response?.data;
      if (data instanceof Blob) {
        try {
          const parsed = JSON.parse(await data.text());
          message = parsed.error || message;
        } catch {
          // keep default message
        }
      }
      setActionError(message);
    } finally {
      setExporting(false);
    }
  };

  const createLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    try {
      await api.post('/leads', newLead);
      setShowCreate(false);
      setNewLead({ phone: '', full_name: '', email: '', location: '', product_interest: '' });
      setPage(1);
      fetchLeads(1);
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Failed to create lead');
    }
  };

  const statusColor = (s: string) => {
    const colors: Record<string, string> = {
      new: 'bg-emerald-100 text-emerald-700', contacted: 'bg-emerald-100 text-emerald-700',
      info_collected: 'bg-emerald-100 text-emerald-700', qualified: 'bg-emerald-100 text-emerald-700',
      requirements_sent: 'bg-emerald-100 text-emerald-700', follow_up: 'bg-emerald-100 text-emerald-700',
      interested: 'bg-emerald-100 text-emerald-700', application: 'bg-emerald-100 text-emerald-700',
      acquired: 'bg-emerald-100 text-emerald-700', not_interested: 'bg-gray-100 text-gray-700',
      unqualified: 'bg-emerald-100 text-emerald-700', lost: 'bg-emerald-200 text-emerald-800',
      opted_out: 'bg-gray-200 text-gray-800',
    };
    return colors[s] || 'bg-gray-100 text-gray-700';
  };

  return (
    <div className="min-w-0">
      <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Leads</h1>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button
            onClick={handleExport}
            disabled={exporting}
            className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
          >
            <Download size={16} className="shrink-0" /> {exporting ? 'Exporting...' : 'Export'}
          </button>
          {canEdit && (
            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white transition-colors hover:bg-emerald-700 sm:px-4"
            >
              <Plus size={16} className="shrink-0" /> New Lead
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="min-w-0 break-words">{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      {/* Filters */}
      <div className="mb-5 rounded-xl border border-gray-100 bg-white p-3 shadow-sm sm:mb-6 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <form onSubmit={handleSearch} className="flex min-w-0 flex-1 gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search leads..."
                className="h-10 w-full rounded-lg border border-gray-300 bg-white pl-10 pr-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <button
              type="submit"
              className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-200 sm:px-4"
            >
              Search
            </button>
          </form>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 sm:w-48"
          >
            <option value="">All Statuses</option>
            {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-gray-100 bg-gray-50">
              <tr>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Name</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Phone</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Email</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Product</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Status</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Source</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Created</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-gray-400">Loading...</td></tr>
              ) : leads.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-gray-400">No leads found</td></tr>
              ) : leads.map((lead) => (
                <tr
                  key={lead.id}
                  className="cursor-pointer border-b border-gray-50 last:border-b-0 hover:bg-gray-50"
                  onClick={() => navigate(`/leads/${lead.id}`)}
                >
                  <td className="px-4 py-3 font-medium text-gray-900">{lead.full_name || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-gray-600">{lead.phone}</td>
                  <td className="px-4 py-3 text-gray-600">{lead.email || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{lead.product_interest || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${statusColor(lead.status)}`}>
                      {lead.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-gray-500">{lead.source}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-gray-500">{new Date(lead.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-3 py-3 sm:px-4">
          <span className="text-sm text-gray-500">Total: {total}</span>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage(p => p - 1)}
              className="inline-flex h-8 items-center justify-center rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Prev
            </button>
            <span className="whitespace-nowrap px-2 text-sm text-gray-600">Page {page}</span>
            <button
              disabled={page * 20 >= total}
              onClick={() => setPage(p => p + 1)}
              className="inline-flex h-8 items-center justify-center rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Create modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowCreate(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-lead-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl bg-white p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="new-lead-title" className="mb-4 text-lg font-bold text-gray-900">New Lead</h2>
            <form onSubmit={createLead} className="space-y-3">
              <input
                placeholder="Phone *"
                value={newLead.phone}
                onChange={(e) => setNewLead({ ...newLead, phone: e.target.value })}
                required
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
              <input
                placeholder="Full Name"
                value={newLead.full_name}
                onChange={(e) => setNewLead({ ...newLead, full_name: e.target.value })}
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
              <input
                placeholder="Email"
                value={newLead.email}
                onChange={(e) => setNewLead({ ...newLead, email: e.target.value })}
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
              <input
                placeholder="Location"
                value={newLead.location}
                onChange={(e) => setNewLead({ ...newLead, location: e.target.value })}
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
              <input
                placeholder="Product Interest"
                value={newLead.product_interest}
                onChange={(e) => setNewLead({ ...newLead, product_interest: e.target.value })}
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex h-10 items-center justify-center rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
                >
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
