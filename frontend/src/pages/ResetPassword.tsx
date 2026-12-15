import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AuthShell from '../components/AuthShell';
import BotLogo from '../components/BotLogo';
import api from '../api/client';
import { ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(token ? '' : 'This reset link is missing its token. Request a new one from the Sign In page.');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await api.post('/auth/reset-password', { token, password });
      setDone(true);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not reset your password. Please try again.');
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
        <h1 className="halo-display text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">Choose a new password</h1>
        <p className="mt-2 text-sm text-gray-500">At least 8 characters. You will stay signed out on other devices' old sessions.</p>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">
          {error}
        </div>
      )}

      {done ? (
        <div className="space-y-4">
          <div role="status" className="flex items-start gap-2 rounded-xl bg-green-50 p-4 text-sm text-green-800">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
            <span>Your password has been updated. Sign in with your new password to continue.</span>
          </div>
          <Link
            to="/login"
            className="flex w-full items-center justify-center rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 hover:from-indigo-700 hover:to-violet-700"
          >
            Go to Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="reset-password" className="mb-1 block text-sm font-medium text-gray-700">New password</label>
            <input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              disabled={!token}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="reset-confirm" className="mb-1 block text-sm font-medium text-gray-700">Confirm new password</label>
            <input
              id="reset-confirm"
              type="password"
              autoComplete="new-password"
              placeholder="Repeat the new password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              minLength={8}
              disabled={!token}
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            disabled={loading || !token}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition-all hover:from-indigo-700 hover:to-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <KeyRound size={15} className="shrink-0" />
            {loading ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-gray-500">
        <Link to="/forgot-password" className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:underline">
          <ArrowLeft size={14} /> Request a new reset link
        </Link>
      </p>
    </AuthShell>
  );
}
