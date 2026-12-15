import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthShell from '../components/AuthShell';
import GoogleButton from '../components/GoogleButton';
import BotLogo from '../components/BotLogo';
import api from '../api/client';
import { Lock } from 'lucide-react';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/auth/setup-status')
      .then((res) => setNeedsSetup(Boolean(res.data?.needsSetup)))
      .catch(() => setNeedsSetup(false));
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

  const inputClass = 'w-full rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20';

  return (
    <AuthShell>
      <div className="mb-7 text-center lg:text-left">
        <div className="mb-4 flex items-center justify-center gap-2.5 lg:hidden">
          <BotLogo size={44} />
          <span className="halo-display text-xl font-extrabold tracking-tight text-gray-900">Halo Halo</span>
        </div>
        <h1 className="halo-display text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">Welcome back</h1>
        <p className="mt-2 text-sm text-gray-500">
          Sign in to continue the conversations your assistant started for you.
        </p>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">
          {error}
        </div>
      )}

      <GoogleButton mode="login" onError={(m) => setError(m)} onSuccess={() => navigate('/')} />

      <div className="my-5 flex items-center gap-3 text-xs text-gray-400">
        <span className="h-px flex-1 bg-gray-200" />
        or continue with email
        <span className="h-px flex-1 bg-gray-200" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="login-email" className="mb-1 block text-sm font-medium text-gray-700">Email</label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="you@yourbusiness.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className={inputClass}
          />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">Password</label>
            <Link to="/forgot-password" className="text-xs font-semibold text-indigo-600 hover:underline">
              Forgot password?
            </Link>
          </div>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition-all hover:from-indigo-700 hover:to-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Lock size={15} className="shrink-0" />
          {loading ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-gray-500">
        {needsSetup ? (
          <>
            Setting up Halo Halo for the first time?{' '}
            <Link to="/register" className="font-semibold text-indigo-600 hover:underline">Create the owner account</Link>
          </>
        ) : (
          <>
            New to Halo Halo?{' '}
            <Link to="/register" className="font-semibold text-indigo-600 hover:underline">Create your workspace</Link>
            <span className="mt-1 block text-xs text-gray-400">Team members only need the invitation from your admin.</span>
          </>
        )}
      </p>
    </AuthShell>
  );
}
