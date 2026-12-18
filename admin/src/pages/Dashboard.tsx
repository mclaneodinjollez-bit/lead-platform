import { useEffect, useState } from 'react';
import { api, setToken } from '../api';

interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: string;
  created_at: string;
  users_count: number;
  leads_count: number;
  ai_calls_month: number;
  ai_cost_month: number;
}

export default function Dashboard() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [err, setErr] = useState('');
  const [selected, setSelected] = useState<any>(null);

  useEffect(() => {
    (async () => {
      try {
        const [t, s] = await Promise.all([api.get('/admin/tenants'), api.get('/admin/summary')]);
        setTenants(t.data.tenants || []);
        setSummary(s.data);
      } catch (e: any) {
        if (e?.response?.status === 401) {
          setToken(null);
          window.location.href = '/login';
          return;
        }
        setErr(e?.response?.data?.error || e?.message || 'Failed to load');
      }
    })();
  }, []);

  const updateStatus = async (id: string, status: string) => {
    await api.patch(`/admin/tenants/${id}/status`, { status });
    setTenants((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
  };

  const view = async (id: string) => {
    const r = await api.get(`/admin/tenants/${id}`);
    setSelected(r.data);
  };

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-semibold">Halo Halo Admin Console</h1>
        <button onClick={() => { setToken(null); window.location.href = '/login'; }} className="text-sm text-gray-600">Sign out</button>
      </div>

      {err && <p className="text-red-600 mb-4">{err}</p>}

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-xl p-4 shadow">
            <p className="text-xs text-gray-500">Tenants</p>
            <p className="text-2xl font-semibold">{summary.tenants?.total ?? 0}</p>
            <p className="text-xs text-gray-500">active {summary.tenants?.active ?? 0} · trial {summary.tenants?.trial ?? 0}</p>
          </div>
          <div className="bg-white rounded-xl p-4 shadow">
            <p className="text-xs text-gray-500">Users</p>
            <p className="text-2xl font-semibold">{summary.users?.total ?? 0}</p>
          </div>
          <div className="bg-white rounded-xl p-4 shadow">
            <p className="text-xs text-gray-500">AI calls (month)</p>
            <p className="text-2xl font-semibold">{summary.ai?.calls ?? 0}</p>
            <p className="text-xs text-gray-500">${Number(summary.ai?.cost_usd ?? 0).toFixed(4)}</p>
          </div>
          <div className="bg-white rounded-xl p-4 shadow">
            <p className="text-xs text-gray-500">Leads</p>
            <p className="text-2xl font-semibold">{summary.leads ?? 0}</p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl shadow overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-100">
            <tr>
              <th className="text-left p-3">Name</th>
              <th className="text-left p-3">Slug</th>
              <th className="text-left p-3">Status</th>
              <th className="text-right p-3">Users</th>
              <th className="text-right p-3">Leads</th>
              <th className="text-right p-3">AI calls</th>
              <th className="text-right p-3">AI cost</th>
              <th className="text-left p-3">Created</th>
              <th className="text-left p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {tenants.map((t) => (
              <tr key={t.id} className="border-t">
                <td className="p-3 font-medium">{t.name}</td>
                <td className="p-3 text-gray-500">{t.slug}</td>
                <td className="p-3">
                  <select value={t.status} onChange={(e) => updateStatus(t.id, e.target.value)} className="border rounded p-1">
                    <option value="active">active</option>
                    <option value="trial">trial</option>
                    <option value="suspended">suspended</option>
                    <option value="cancelled">cancelled</option>
                  </select>
                </td>
                <td className="p-3 text-right">{t.users_count}</td>
                <td className="p-3 text-right">{t.leads_count}</td>
                <td className="p-3 text-right">{t.ai_calls_month}</td>
                <td className="p-3 text-right">${Number(t.ai_cost_month || 0).toFixed(4)}</td>
                <td className="p-3 text-gray-500">{new Date(t.created_at).toLocaleDateString()}</td>
                <td className="p-3">
                  <button onClick={() => view(t.id)} className="text-emerald-600 hover:underline">View</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4" onClick={() => setSelected(null)}>
          <div className="bg-white rounded-xl p-6 max-w-2xl w-full max-h-[80vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-2">{selected.tenant?.name}</h2>
            <p className="text-sm text-gray-500 mb-4">{selected.tenant?.slug} · {selected.tenant?.status}</p>
            <h3 className="font-medium mb-2">Users ({selected.users?.length ?? 0})</h3>
            <ul className="text-sm mb-4 space-y-1">
              {(selected.users || []).map((u: any) => (
                <li key={u.id}>{u.first_name} {u.last_name} — {u.email} ({u.role}){u.is_active ? '' : ' [disabled]'}</li>
              ))}
            </ul>
            <h3 className="font-medium mb-2">AI usage (month)</h3>
            <ul className="text-sm space-y-1">
              {(selected.usage || []).map((u: any, i: number) => (
                <li key={i}>{u.provider} · {u.model}: {u.calls} calls, ${Number(u.cost).toFixed(4)}, avg {Math.round(Number(u.avg_latency))}ms</li>
              ))}
            </ul>
            <button onClick={() => setSelected(null)} className="mt-4 text-sm text-gray-600">Close</button>
          </div>
        </div>
      )}
    </div>
  );
}