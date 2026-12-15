import { useEffect, useState } from 'react';
import api from '../api/client';

export default function AuditLogs() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const res = await api.get('/audit', { params: { page, limit: 30 } });
      setLogs(res.data.data);
      setTotal(res.data.pagination.total);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchLogs(); }, [page]);

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Audit Logs</h1>
      <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-gray-100 bg-gray-50">
              <tr>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Time</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">User</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Action</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Entity</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Details</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">Loading...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">No audit logs</td></tr>
              ) : logs.map((l) => (
                <tr key={l.id} className="border-b border-gray-50 last:border-b-0 hover:bg-gray-50">
                  <td className="whitespace-nowrap px-4 py-3 text-gray-500">{new Date(l.created_at).toLocaleString()}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-gray-900">{l.first_name ? `${l.first_name} ${l.last_name}` : 'System'}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-gray-900">{l.action}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-gray-500">{l.entity_type || '—'}</td>
                  <td className="px-4 py-3">
                    <div className="max-w-xs truncate text-xs text-gray-400" title={JSON.stringify(l.details)}>
                      {JSON.stringify(l.details)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
              disabled={page * 30 >= total}
              onClick={() => setPage(p => p + 1)}
              className="inline-flex h-8 items-center justify-center rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
