import { useEffect, useState } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../api/client';
import {
  LayoutDashboard, Users, MessageSquare, FileText, FolderOpen,
  Calendar, Settings, ScrollText, LogOut, Menu, X, Shield, Bot, BookOpen, Crown, Mail,
  Zap, Coins, PlugZap, FlaskConical, HeartPulse
} from 'lucide-react';
import BotLogo from './BotLogo';

const navSections: { label: string; items: { to: string; icon: typeof Bot; label: string }[] }[] = [
  {
    label: 'Leads',
    items: [
      { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
      { to: '/leads', icon: Users, label: 'Leads' },
      { to: '/conversations', icon: MessageSquare, label: 'Conversations' },
      { to: '/requirements', icon: FileText, label: 'Requirements' },
      { to: '/documents', icon: FolderOpen, label: 'Documents' },
      { to: '/followups', icon: Calendar, label: 'Follow-ups' },
    ],
  },
  {
    label: 'AI Workforce',
    items: [
      { to: '/assistant', icon: Bot, label: 'AI Assistant' },
      { to: '/ai-employees', icon: Shield, label: 'AI Employees' },
      { to: '/automations', icon: Zap, label: 'Automations' },
      { to: '/knowledge', icon: BookOpen, label: 'Knowledge Base' },
    ],
  },
  {
    label: 'Platform',
    items: [
      { to: '/model-centre', icon: Coins, label: 'Model Centre' },
      { to: '/marketplace', icon: PlugZap, label: 'Marketplace' },
      { to: '/ai-lab', icon: FlaskConical, label: 'AI Lab' },
      { to: '/health', icon: HeartPulse, label: 'Command & Health' },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { to: '/team', icon: Users, label: 'Team' },
      { to: '/subscription', icon: Crown, label: 'Subscription' },
      { to: '/settings', icon: Settings, label: 'Settings' },
      { to: '/audit', icon: ScrollText, label: 'Audit Logs' },
    ],
  },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [verifySent, setVerifySent] = useState(false);

  const resendVerification = async () => {
    try {
      await api.post('/auth/resend-verification');
      setVerifySent(true);
    } catch {
      // Non-blocking reminder: ignore failures silently.
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setSidebarOpen(false);
    };
    desktop.addEventListener('change', onChange);
    return () => desktop.removeEventListener('change', onChange);
  }, []);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        id="app-sidebar"
        aria-label="Main navigation"
        className={`fixed inset-y-0 left-0 z-50 flex h-dvh w-64 max-w-[82vw] flex-col border-r border-border bg-card shadow-xl transition-transform duration-200 ease-out lg:static lg:z-auto lg:h-full lg:max-w-none lg:shrink-0 lg:translate-x-0 lg:shadow-none lg:transition-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <NavLink
            to="/"
            onClick={() => setSidebarOpen(false)}
            className="flex min-w-0 items-center gap-2.5 text-foreground hover:text-foreground"
          >
            <BotLogo size={36} className="shrink-0" />
            <span className="min-w-0">
              <span className="halo-display block truncate text-lg font-extrabold leading-tight tracking-tight">Halo Halo</span>
              <span className="block truncate text-[10px] font-semibold uppercase tracking-widest text-slate-400">AI Lead Assistant</span>
            </span>
          </NavLink>
          <button
            type="button"
            aria-label="Close navigation"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        <nav className="scrollbar-none flex-1 space-y-4 overflow-y-auto overscroll-contain p-3">
          {navSections.map((section) => (
            <div key={section.label}>
              <p className="mb-1 px-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">{section.label}</p>
              <div className="space-y-0.5">
                {section.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-gradient-to-r from-emerald-50 to-emerald-50 font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-100'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`
                    }
                  >
                    <item.icon size={18} className="shrink-0" />
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-border p-3">
          <NavLink
            to="/subscription"
            onClick={() => setSidebarOpen(false)}
            className="mb-3 block rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-emerald-900 p-3 text-white shadow-sm transition-opacity hover:opacity-95"
          >
            <span className="flex items-center gap-2 text-sm font-bold">
              <Crown size={16} className="shrink-0" /> Halo Halo Premium
            </span>
            <span className="mt-0.5 block text-xs text-white/85">Higher limits, more team members, more agents.</span>
            <span className="mt-2 inline-block rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-semibold">View plans</span>
          </NavLink>
          <div className="flex items-center gap-3 px-1 py-1">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-700">
              {user?.firstName?.[0]}{user?.lastName?.[0]}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-gray-900">{user?.firstName} {user?.lastName}</p>
              <p className="truncate text-xs text-muted-foreground">{user?.role}</p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-emerald-50 hover:text-emerald-600"
            type="button"
          >
            <LogOut size={16} className="shrink-0" /> Logout
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-border bg-card px-3 sm:gap-3 sm:px-4 lg:hidden">
          <button
            type="button"
            aria-label="Open navigation"
            aria-controls="app-sidebar"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <Menu size={22} />
          </button>
          <div className="flex min-w-0 items-center gap-2.5">
            <BotLogo size={34} className="shrink-0" />
            <span className="halo-display truncate text-base font-extrabold tracking-tight sm:text-lg">Halo Halo</span>
          </div>
        </header>

        <main className="scroll-gutter flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8">
          {user && !user.emailVerifiedAt && (
            <div className="mb-4 flex flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 sm:flex-row sm:items-center">
              <p className="flex min-w-0 flex-1 items-start gap-2">
                <Mail size={16} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">
                  <strong>Verify your email</strong> — we sent a confirmation link to <span className="font-semibold">{user.email}</span>.
                  {verifySent ? ' Sent again — check your inbox and spam folder.' : ''}
                </span>
              </p>
              <button
                type="button"
                onClick={resendVerification}
                disabled={verifySent}
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-white px-4 text-xs font-bold text-emerald-800 ring-1 ring-emerald-300 transition-colors hover:bg-emerald-100 disabled:opacity-60"
              >
                {verifySent ? 'Email sent ✓' : 'Resend email'}
              </button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
