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
    if (s === 'sent') return <CheckCircle size={16} className="shrink-0 text-green-500" />;
    if (s === 'failed') return <XCircle size={16} className="shrink-0 text-red-500" />;
    return <Clock size={16} className="shrink-0 text-yellow-500" />;
  };

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Follow-up Calendar</h1>

      {loading ? (
        <div className="flex min-h-[30vh] items-center justify-center text-sm text-gray-400">Loading...</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="border-b border-gray-100 bg-gray-50">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Lead</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">#</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Scheduled</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Channel</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Status</th>
                </tr>
              </thead>
              <tbody>
                {followups.map((f) => (
                  <tr key={f.id} className="border-b border-gray-50 last:border-b-0 hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-gray-900">{f.full_name || f.phone}</div>
                      <div className="text-xs text-gray-500">{f.phone}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-gray-700">{f.followup_number}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-600">{new Date(f.scheduled_at).toLocaleString()}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-600">{f.channel}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${statusColor(f.status)}`}>
                        {statusIcon(f.status)} {f.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {followups.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">No follow-ups scheduled</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
