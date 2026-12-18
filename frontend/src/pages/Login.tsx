import React, { useEffect, useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthShell from '../components/AuthShell';
import GoogleButton from '../components/GoogleButton';
import api from '../api/client';
import { Lock, Mail, Users } from 'lucide-react';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [googleAuth, setGoogleAuth] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const justVerified = params.get('verified') === '1';

  useEffect(() => {
    api.get('/auth/setup-status')
      .then((res) => {
        setNeedsSetup(Boolean(res.data?.needsSetup));
        setGoogleAuth(Boolean(res.data?.googleAuth));
      })
      .catch(() => {
        setNeedsSetup(false);
        setGoogleAuth(false);
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const inputClass = 'w-full rounded-xl border border-gray-300 bg-white px-4 py-3.5 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20';

  return (
    <AuthShell googleAuth={googleAuth}>
      <div className="mb-6 text-center">
        <h1 className="halo-display text-2xl font-extrabold tracking-tight text-gray-900">Welcome back</h1>
        <p className="mt-1.5 text-sm text-gray-500">
          Sign in to continue the conversations your assistant started.
        </p>
      </div>

      {justVerified && (
        <div role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
          Email verified successfully — sign in below.
        </div>
      )}
      {error && (
        <div role="alert" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">
          {error}
        </div>
      )}

      {googleAuth && (
        <>
          <GoogleButton mode="login" onError={(m) => setError(m)} onSuccess={() => navigate('/')} />

          <div className="my-5 flex items-center gap-3 text-xs text-gray-500">
            <span className="h-px flex-1 bg-gray-200" />
            or continue with email
            <span className="h-px flex-1 bg-gray-200" />
          </div>
        </>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="login-email" className="mb-1 block text-sm font-medium text-gray-700">Email</label>
          <div className="relative">
            <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="you@yourbusiness.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className={`${inputClass} pl-10`}
            />
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">Password</label>
            <Link to="/forgot-password" className="text-xs font-semibold text-emerald-700 hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className={`${inputClass} pl-10`}
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-700 to-emerald-900 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-600/20 transition-all hover:from-emerald-800 hover:to-emerald-950 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Lock size={15} className="shrink-0" />
          {loading ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      <div className="mt-6 flex items-start gap-3 rounded-2xl border border-emerald-100 bg-emerald-50/80 p-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-emerald-700 shadow-sm">
          <Users size={17} />
        </span>
        <div className="min-w-0 text-left">
          <p className="text-sm font-semibold text-emerald-950">Joining a team?</p>
          <p className="mt-0.5 break-words text-xs leading-relaxed text-emerald-900/65">
            If your admin invited you, accept the invitation to set your password and enter your workspace.{' '}
            <Link to="/accept-invite" className="font-bold text-emerald-700 hover:underline">
              Accept an invitation →
            </Link>
          </p>
        </div>
      </div>

      <p className="mt-5 text-center text-sm text-gray-500">
        {needsSetup ? (
          <>
            Setting up Halo Halo for the first time?{' '}
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Create the owner account</Link>
          </>
        ) : (
          <>
            New to Halo Halo?{' '}
            <Link to="/register" className="font-semibold text-emerald-700 hover:underline">Create your workspace</Link>
            <span className="mt-1 block text-xs text-gray-500">Team members only need the invitation from your admin.</span>
          </>
        )}
      </p>
    </AuthShell>
  );
}
