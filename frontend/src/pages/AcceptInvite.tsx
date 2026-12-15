import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AuthShell from '../components/AuthShell';
import { useAuth } from '../context/AuthContext';
import api from '../api/client';
import { ArrowLeft, Building2, CheckCircle2, Lock, Mail, User, XCircle } from 'lucide-react';

interface InviteInfo {
  email: string;
  role: string;
  tenantName: string;
  expiresAt: string;
}

function extractToken(value: string): string {
  const raw = value.trim();
  const match = raw.match(/[?&]token=([^&\s]+)/);
  return match ? decodeURIComponent(match[1]) : raw;
}

function roleLabel(role: string): string {
  return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function AcceptInvite() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { loginWithToken } = useAuth();

  const [tokenInput, setTokenInput] = useState(params.get('token') || '');
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ firstName: '', lastName: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);

  const checkInvite = async (rawValue: string) => {
    const token = extractToken(rawValue);
    if (!token) {
      setError('Paste your invitation link or code first.');
      return;
    }
    setChecking(true);
    setError('');
    setInfo(null);
    try {
      const res = await api.get('/auth/invite-info', { params: { token } });
      setInfo(res.data);
      setTokenInput(token);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not verify this invitation.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    const token = params.get('token');
    if (token) checkInvite(token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!info) return;
    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/auth/accept-invite', {
        token: extractToken(tokenInput),
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        password: form.password,
      });
      loginWithToken(res.data.token);
      navigate('/');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not accept the invitation.');
    } finally {
      setBusy(false);
    }
  };

  const update = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const inputClass = 'w-full rounded-xl border border-gray-300 bg-white px-4 py-3.5 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50';
  const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

  return (
    <AuthShell>
      <div className="mb-6 text-center">
        <h1 className="halo-display text-2xl font-extrabold tracking-tight text-gray-900">Accept invitation</h1>
        <p className="mt-1.5 text-sm text-gray-500">
          Paste the invitation link your administrator shared with you, then set your password.
        </p>
      </div>

      {error && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-600">
          <XCircle size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label htmlFor="invite-token" className={labelClass}>Invitation link or code</label>
          <div className="flex gap-2">
            <input
              id="invite-token"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste the full invitation link..."
              className={`${inputClass} min-w-0 flex-1`}
              autoComplete="off"
            />
            <button
              type="button"
              onClick={() => checkInvite(tokenInput)}
              disabled={checking || !tokenInput.trim()}
              className="inline-flex h-[42px] shrink-0 items-center rounded-xl border border-emerald-600 bg-white px-3.5 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {checking ? 'Checking...' : 'Check'}
            </button>
          </div>
        </div>

        {info && (
          <div role="status" className="flex items-start gap-3 rounded-2xl border border-emerald-100 bg-emerald-50/80 p-4">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-emerald-700 shadow-sm">
              <Building2 size={18} />
            </span>
            <div className="min-w-0">
              <p className="flex items-start gap-1.5 break-words text-sm font-semibold text-emerald-950">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" />
                You are invited to {info.tenantName}
              </p>
              <p className="mt-1 break-words text-xs text-emerald-900/65">
                {info.email} · {roleLabel(info.role)} · Link valid until {new Date(info.expiresAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
              </p>
            </div>
          </div>
        )}

        {info && (
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="accept-first" className={labelClass}>First name</label>
                <div className="relative">
                  <User size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input id="accept-first" value={form.firstName} onChange={(e) => update('firstName', e.target.value)} required className={`${inputClass} pl-10`} placeholder="Jane" autoComplete="given-name" />
                </div>
              </div>
              <div>
                <label htmlFor="accept-last" className={labelClass}>Last name</label>
                <input id="accept-last" value={form.lastName} onChange={(e) => update('lastName', e.target.value)} required className={inputClass} placeholder="Doe" autoComplete="family-name" />
              </div>
            </div>
            <div>
              <label htmlFor="accept-email" className={labelClass}>Email</label>
              <div className="relative">
                <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input id="accept-email" value={info.email} disabled className={`${inputClass} pl-10`} />
              </div>
            </div>
            <div>
              <label htmlFor="accept-password" className={labelClass}>Choose a password</label>
              <div className="relative">
                <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input id="accept-password" type="password" value={form.password} onChange={(e) => update('password', e.target.value)} required minLength={8} className={`${inputClass} pl-10`} placeholder="At least 8 characters" autoComplete="new-password" />
              </div>
            </div>
            <div>
              <label htmlFor="accept-confirm" className={labelClass}>Confirm password</label>
              <input id="accept-confirm" type="password" value={form.confirm} onChange={(e) => update('confirm', e.target.value)} required minLength={8} className={inputClass} placeholder="Repeat the password" autoComplete="new-password" />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-700 to-emerald-900 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-600/20 transition-all hover:from-emerald-800 hover:to-emerald-950 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Joining...' : 'Join workspace'}
            </button>
          </form>
        )}
      </div>

      <p className="mt-6 text-center text-sm text-gray-500">
        <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
          <ArrowLeft size={14} /> Back to Sign In
        </Link>
      </p>
    </AuthShell>
  );
}
