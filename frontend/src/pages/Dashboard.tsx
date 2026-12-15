import { useEffect, useState } from 'react';
import api from '../api/client';
import { Users, TrendingUp, MessageSquare, Mail, Calendar, Target, UserX, Activity } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts';

interface Stats {
  totalLeads: number;
  newToday: number;
  qualified: number;
  activeProspects: number;
  followupsDue: number;
  acquired: number;
  lost: number;
  conversionRate: string;
  whatsappConversations: number;
  emailActivityToday: number;
  statusDistribution: { status: string; count: string }[];
  recentActivity: any[];
  leadsOverTime: { date: string; count: string }[];
  teamPerformance: any[];
}

export default function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/dashboard/stats').then((res) => {
      setStats(res.data);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-center py-20">Loading dashboard...</div>;
  if (!stats) return <div className="text-center py-20 text-red-500">Failed to load</div>;

  const statCards = [
    { label: 'Total Leads', value: stats.totalLeads, icon: Users, color: 'bg-blue-500' },
    { label: 'New Today', value: stats.newToday, icon: TrendingUp, color: 'bg-green-500' },
    { label: 'Qualified', value: stats.qualified, icon: Target, color: 'bg-purple-500' },
    { label: 'Active Prospects', value: stats.activeProspects, icon: Activity, color: 'bg-yellow-500' },
    { label: 'Follow-ups Due', value: stats.followupsDue, icon: Calendar, color: 'bg-orange-500' },
    { label: 'Acquired', value: stats.acquired, icon: Users, color: 'bg-emerald-500' },
    { label: 'Lost', value: stats.lost, icon: UserX, color: 'bg-red-500' },
    { label: 'Conversion Rate', value: `${stats.conversionRate}%`, icon: TrendingUp, color: 'bg-indigo-500' },
    { label: 'WhatsApp Chats', value: stats.whatsappConversations, icon: MessageSquare, color: 'bg-green-600' },
    { label: 'Emails Today', value: stats.emailActivityToday, icon: Mail, color: 'bg-gray-500' },
  ];

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Dashboard</h1>

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 mb-8">
        {statCards.map((card) => (
          <div key={card.label} className="bg-white rounded-xl shadow-sm p-4 border border-gray-100">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-gray-500 uppercase">{card.label}</span>
              <div className={`${card.color} p-1.5 rounded-lg`}>
                <card.icon className="w-4 h-4 text-white" />
              </div>
            </div>
            <p className="text-2xl font-bold text-gray-900">{card.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        {/* Leads over time */}
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
          <h2 className="text-lg font-semibold mb-4">Leads Over Time (30 days)</h2>
          <ResponsiveContainer width="100%" height={250}>
            <LineChart data={stats.leadsOverTime.map(d => ({ date: d.date, count: parseInt(d.count) }))}>
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis />
              <Tooltip />
              <Line type="monotone" dataKey="count" stroke="#25D366" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Status distribution */}
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
          <h2 className="text-lg font-semibold mb-4">Lead Status Distribution</h2>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={stats.statusDistribution.map(d => ({ status: d.status, count: parseInt(d.count) }))}>
              <XAxis dataKey="status" tick={{ fontSize: 10 }} angle={-30} textAnchor="end" height={60} />
              <YAxis />
              <Tooltip />
              <Bar dataKey="count" fill="#25D366" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent activity */}
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
          <h2 className="text-lg font-semibold mb-4">Recent Activity</h2>
          <div className="space-y-3 max-h-80 overflow-auto">
            {stats.recentActivity.map((a: any) => (
              <div key={a.id} className="flex items-start gap-3 text-sm">
                <div className="w-2 h-2 rounded-full bg-green-500 mt-1.5 flex-shrink-0" />
                <div>
                  <p className="text-gray-900">{a.description}</p>
                  <p className="text-xs text-gray-500">{a.full_name || a.phone} &middot; {new Date(a.created_at).toLocaleString()}</p>
                </div>
              </div>
            ))}
            {stats.recentActivity.length === 0 && <p className="text-gray-400 text-sm">No recent activity</p>}
          </div>
        </div>

        {/* Team performance */}
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100">
          <h2 className="text-lg font-semibold mb-4">Team Performance</h2>
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 border-b">
                  <th className="pb-2">Name</th>
                  <th className="pb-2">Role</th>
                  <th className="pb-2">Leads</th>
                  <th className="pb-2">Acquired</th>
                  <th className="pb-2">Lost</th>
                </tr>
              </thead>
              <tbody>
                {stats.teamPerformance.map((t: any) => (
                  <tr key={t.id} className="border-b border-gray-50">
                    <td className="py-2">{t.first_name} {t.last_name}</td>
                    <td className="py-2 text-gray-500">{t.role}</td>
                    <td className="py-2">{t.total_leads}</td>
                    <td className="py-2 text-green-600">{t.acquired}</td>
                    <td className="py-2 text-red-600">{t.lost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
