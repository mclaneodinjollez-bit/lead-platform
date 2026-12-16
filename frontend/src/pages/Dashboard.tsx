import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import BotLogo from '../components/BotLogo';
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
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [aiMissing, setAiMissing] = useState(false);

  useEffect(() => {
    Promise.all([
      api.get('/dashboard/stats'),
      api.get('/settings').catch(() => null),
      api.get('/settings/ai-providers').catch(() => null),
    ])
      .then(([statsRes, settingsRes, providersRes]) => {
        setStats(statsRes.data);
        const s = settingsRes?.data?.settings || {};
        const localProvider = s.ai_provider === 'ollama' || s.ai_provider === 'lmstudio';
        const connected = s.ai_api_key === '***encrypted***' || localProvider || Boolean(providersRes?.data?.platformFree?.available);
        setAiMissing(!connected);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">
        Loading dashboard...
      </div>
    );
  }
  if (!stats) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-emerald-500">
        Failed to load
      </div>
    );
  }

  const statCards = [
    { label: 'Total Leads', value: stats.totalLeads, icon: Users, color: 'bg-emerald-500' },
    { label: 'New Today', value: stats.newToday, icon: TrendingUp, color: 'bg-emerald-500' },
    { label: 'Qualified', value: stats.qualified, icon: Target, color: 'bg-emerald-500' },
    { label: 'Active Prospects', value: stats.activeProspects, icon: Activity, color: 'bg-emerald-500' },
    { label: 'Follow-ups Due', value: stats.followupsDue, icon: Calendar, color: 'bg-emerald-500' },
    { label: 'Acquired', value: stats.acquired, icon: Users, color: 'bg-emerald-500' },
    { label: 'Lost', value: stats.lost, icon: UserX, color: 'bg-emerald-500' },
    { label: 'Conversion Rate', value: `${stats.conversionRate}%`, icon: TrendingUp, color: 'bg-emerald-500' },
    { label: 'WhatsApp Chats', value: stats.whatsappConversations, icon: MessageSquare, color: 'bg-emerald-600' },
    { label: 'Emails Today', value: stats.emailActivityToday, icon: Mail, color: 'bg-gray-500' },
  ];

  return (
    <div className="min-w-0">
      <div className="relative mb-5 overflow-hidden rounded-3xl bg-gradient-to-r from-emerald-900 via-emerald-700 to-emerald-900 p-5 text-white shadow-lg shadow-emerald-600/20 sm:mb-6 sm:p-6">
        <div className="absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
        <div className="relative flex items-center gap-4">
          <BotLogo size={58} className="shrink-0 drop-shadow-lg" />
          <div className="min-w-0 flex-1">
            <h1 className="halo-display truncate text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              Welcome{user?.firstName ? `, ${user.firstName}` : ''} to Halo Halo
            </h1>
            <p className="mt-1 break-words text-sm text-emerald-50/85">
              Your assistant is qualifying leads and following up automatically. Here is what is happening today.
            </p>
          </div>
          <div className="hidden shrink-0 flex-col gap-2 sm:flex">
            <Link to="/assistant" className="rounded-full bg-white px-4 py-2 text-center text-xs font-bold text-emerald-800 shadow-sm transition-colors hover:bg-emerald-50">
              Open AI Assistant
            </Link>
            <Link to="/knowledge" className="rounded-full bg-white/15 px-4 py-2 text-center text-xs font-bold text-white ring-1 ring-inset ring-white/30 transition-colors hover:bg-white/25">
              Knowledge Base
            </Link>
          </div>
        </div>
      </div>

      {aiMissing && (
        <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 sm:flex-row sm:items-center">
          <BotLogo size={44} className="shrink-0" />
          <p className="min-w-0 flex-1 break-words text-sm leading-relaxed">
            <strong>AI replies aren’t connected yet.</strong> WhatsApp and email will send short holding replies
            until an AI provider is added. Connect a free one (Groq/OpenRouter/Gemini — about 2 minutes, no card)
            or a local model.
          </p>
          <Link
            to="/assistant"
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-emerald-700"
          >
            Connect free AI
          </Link>
        </div>
      )}

      {/* Stat cards */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:mb-6 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
        {statCards.map((card) => (
          <div key={card.label} className="min-w-0 rounded-xl border border-gray-100 bg-white p-3.5 shadow-sm sm:p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[11px] font-medium uppercase tracking-wide text-gray-500 sm:text-xs">
                {card.label}
              </span>
              <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${card.color}`}>
                <card.icon className="h-4 w-4 text-white" />
              </div>
            </div>
            <p className="truncate text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">{card.value}</p>
          </div>
        ))}
      </div>

      <div className="mb-5 grid grid-cols-1 gap-4 sm:mb-6 sm:gap-6 lg:grid-cols-2">
        {/* Leads over time */}
        <div className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="mb-4 text-base font-semibold text-gray-900 sm:text-lg">Leads Over Time (30 days)</h2>
          <div className="h-[240px] w-full min-w-0 sm:h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={stats.leadsOverTime.map(d => ({ date: d.date, count: parseInt(d.count) }))}>
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis />
                <Tooltip />
                <Line type="monotone" dataKey="count" stroke="#059669" strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Status distribution */}
        <div className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="mb-4 text-base font-semibold text-gray-900 sm:text-lg">Lead Status Distribution</h2>
          <div className="h-[240px] w-full min-w-0 sm:h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.statusDistribution.map(d => ({ status: d.status, count: parseInt(d.count) }))}>
                <XAxis dataKey="status" tick={{ fontSize: 10 }} angle={-30} textAnchor="end" height={60} />
                <YAxis />
                <Tooltip />
                <Bar dataKey="count" fill="#059669" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
        {/* Recent activity */}
        <div className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="mb-4 text-base font-semibold text-gray-900 sm:text-lg">Recent Activity</h2>
          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {stats.recentActivity.map((a: any) => (
              <div key={a.id} className="flex items-start gap-3 text-sm">
                <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-gray-900">{a.description}</p>
                  <p className="break-words text-xs text-gray-500">
                    {a.full_name || a.phone} &middot; {new Date(a.created_at).toLocaleString()}
                  </p>
                </div>
              </div>
            ))}
            {stats.recentActivity.length === 0 && <p className="text-sm text-gray-400">No recent activity</p>}
          </div>
        </div>

        {/* Team performance */}
        <div className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="mb-4 text-base font-semibold text-gray-900 sm:text-lg">Team Performance</h2>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-left text-gray-500">
                  <th className="whitespace-nowrap pb-2 pr-3 font-medium">Name</th>
                  <th className="whitespace-nowrap pb-2 pr-3 font-medium">Role</th>
                  <th className="whitespace-nowrap pb-2 pr-3 font-medium">Leads</th>
                  <th className="whitespace-nowrap pb-2 pr-3 font-medium">Acquired</th>
                  <th className="whitespace-nowrap pb-2 font-medium">Lost</th>
                </tr>
              </thead>
              <tbody>
                {stats.teamPerformance.map((t: any) => (
                  <tr key={t.id} className="border-b border-gray-50 last:border-b-0">
                    <td className="whitespace-nowrap py-2.5 pr-3 text-gray-900">{t.first_name} {t.last_name}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-gray-500">{t.role}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-gray-900">{t.total_leads}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-emerald-600">{t.acquired}</td>
                    <td className="whitespace-nowrap py-2.5 tabular-nums text-emerald-600">{t.lost}</td>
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
