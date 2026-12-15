import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { Search } from 'lucide-react';

export default function Conversations() {
  const [convs, setConvs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const navigate = useNavigate();

  const fetchConvs = async () => {
    setLoading(true);
    try {
      const params: any = { limit: 50 };
      if (search) params.search = search;
      const res = await api.get('/conversations', { params });
      setConvs(res.data.data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchConvs(); }, []);

  const handleSearch = (e: React.FormEvent) => { e.preventDefault(); fetchConvs(); };

  const statusColor = (s: string) => {
    const colors: Record<string, string> = {
      open: 'bg-emerald-100 text-emerald-700', closed: 'bg-gray-100 text-gray-700',
      pending: 'bg-emerald-100 text-emerald-700', bot: 'bg-emerald-100 text-emerald-700',
      human: 'bg-emerald-100 text-emerald-700',
    };
    return colors[s] || 'bg-gray-100 text-gray-700';
  };

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Conversations</h1>
      <div className="mb-5 rounded-xl border border-gray-100 bg-white p-3 shadow-sm sm:mb-6 sm:p-4">
        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations..."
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
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div className="divide-y divide-gray-100">
          {loading ? (
            <div className="px-4 py-12 text-center text-sm text-gray-400">Loading...</div>
          ) : convs.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-gray-400">No conversations</div>
          ) : convs.map((c) => (
            <div
              key={c.id}
              onClick={() => navigate(`/conversations/${c.id}`)}
              className="flex cursor-pointer flex-col gap-3 p-4 transition-colors hover:bg-gray-50 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-semibold text-emerald-700">
                  {(c.full_name || c.phone || '?')[0].toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{c.full_name || c.phone}</p>
                  <p className="truncate text-sm text-gray-500">{c.phone}</p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 pl-[3.25rem] sm:justify-end sm:gap-3 sm:pl-0">
                <span className={`inline-flex shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${statusColor(c.status)}`}>
                  {c.status}
                </span>
                {c.unread_count > 0 && (
                  <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-xs font-medium text-white">
                    {c.unread_count}
                  </span>
                )}
                <span className="whitespace-nowrap text-xs text-gray-400">{new Date(c.last_message_at).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
