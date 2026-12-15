import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import AuthShell from '../components/AuthShell';
import BotLogo from '../components/BotLogo';
import api from '../api/client';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setSent(true);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not send the reset email. Please try again.');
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
        <h1 className="halo-display text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">Reset your password</h1>
        <p className="mt-2 text-sm text-gray-500">
          Enter the email you signed up with and we will send you a secure reset link.
        </p>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">
          {error}
        </div>
      )}

      {sent ? (
        <div className="space-y-4">
          <div role="status" className="flex items-start gap-2 rounded-xl bg-green-50 p-4 text-sm text-green-800">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
            <span>
              If an account exists for <strong>{email.trim()}</strong>, a reset link is on its way. It is valid for 1 hour —
              check your spam folder if you do not see it.
            </span>
          </div>
          <Link
            to="/login"
            className="flex w-full items-center justify-center rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 hover:from-indigo-700 hover:to-violet-700"
          >
            Back to Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="forgot-email" className="mb-1 block text-sm font-medium text-gray-700">Email</label>
            <input
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="you@yourbusiness.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition-all hover:from-indigo-700 hover:to-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Mail size={15} className="shrink-0" />
            {loading ? 'Sending...' : 'Send Reset Link'}
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-gray-500">
        <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:underline">
          <ArrowLeft size={14} /> Back to Sign In
        </Link>
      </p>
    </AuthShell>
  );
}
