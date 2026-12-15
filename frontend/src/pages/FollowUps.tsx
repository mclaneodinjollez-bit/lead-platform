import { useEffect, useState } from 'react';
import api from '../api/client';
import { CheckCircle, XCircle, Clock } from 'lucide-react';

export default function FollowUps() {
  const [followups, setFollowups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchFollowups = async () => {
    setLoading(true);
    try {
      const res = await api.get('/dashboard/followups');
      setFollowups(res.data);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchFollowups(); }, []);

  const statusColor = (s: string) => {
    const colors: Record<string, string> = {
      pending: 'bg-yellow-100 text-yellow-700',
      sent: 'bg-green-100 text-green-700',
      cancelled: 'bg-gray-100 text-gray-700',
      failed: 'bg-red-100 text-red-700',
      skipped: 'bg-gray-200 text-gray-600',
    };
    return colors[s] || 'bg-gray-100 text-gray-700';
  };

  const statusIcon = (s: string) => {
    if (s === 'sent') return <CheckCircle size={16} className="text-green-500" />;
    if (s === 'failed') return <XCircle size={16} className="text-red-500" />;
    return <Clock size={16} className="text-yellow-500" />;
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Follow-up Calendar</h1>

      {loading ? (
        <div className="text-center py-10 text-gray-400">Loading...</div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Lead</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">#</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Scheduled</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Channel</th>
                <th className="text-left px-4 py-3 font-medium text-gray-500">Status</th>
              </tr>
            </thead>
            <tbody>
              {followups.map((f) => (
                <tr key={f.id} className="border-b border-gray-50 hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <div className="font-medium">{f.full_name || f.phone}</div>
                    <div className="text-xs text-gray-500">{f.phone}</div>
                  </td>
                  <td className="px-4 py-3">{f.followup_number}</td>
                  <td className="px-4 py-3 text-gray-600">{new Date(f.scheduled_at).toLocaleString()}</td>
                  <td className="px-4 py-3 text-gray-600">{f.channel}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${statusColor(f.status)}`}>
                      {statusIcon(f.status)} {f.status}
                    </span>
                  </td>
                </tr>
              ))}
              {followups.length === 0 && (
                <tr><td colSpan={5} className="text-center py-10 text-gray-400">No follow-ups scheduled</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
