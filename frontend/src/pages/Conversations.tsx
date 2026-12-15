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
      open: 'bg-green-100 text-green-700', closed: 'bg-gray-100 text-gray-700',
      pending: 'bg-yellow-100 text-yellow-700', bot: 'bg-blue-100 text-blue-700',
      human: 'bg-purple-100 text-purple-700',
    };
    return colors[s] || 'bg-gray-100 text-gray-700';
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Conversations</h1>
      <div className="bg-white rounded-xl shadow-sm p-4 mb-6 border border-gray-100">
        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search conversations..."
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <button type="submit" className="px-4 py-2 bg-gray-100 rounded-lg text-sm hover:bg-gray-200">Search</button>
        </form>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="divide-y">
          {loading ? (
            <div className="text-center py-10 text-gray-400">Loading...</div>
          ) : convs.length === 0 ? (
            <div className="text-center py-10 text-gray-400">No conversations</div>
          ) : convs.map((c) => (
            <div key={c.id} onClick={() => navigate(`/conversations/${c.id}`)}
              className="p-4 hover:bg-gray-50 cursor-pointer flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-green-100 flex items-center justify-center text-green-700 font-semibold">
                  {(c.full_name || c.phone || '?')[0].toUpperCase()}
                </div>
                <div>
                  <p className="font-medium text-gray-900">{c.full_name || c.phone}</p>
                  <p className="text-sm text-gray-500">{c.phone}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className={`px-2 py-1 rounded-full text-xs font-medium ${statusColor(c.status)}`}>{c.status}</span>
                {c.unread_count > 0 && (
                  <span className="bg-green-600 text-white text-xs px-2 py-0.5 rounded-full">{c.unread_count}</span>
                )}
                <span className="text-xs text-gray-400">{new Date(c.last_message_at).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
