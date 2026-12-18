import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthShell from '../components/AuthShell';
import GoogleButton from '../components/GoogleButton';
import api from '../api/client';
import { CheckCircle2, Sparkles } from 'lucide-react';

export default function Register() {
  const [form, setForm] = useState({
    email: '', password: '', firstName: '', lastName: '', businessName: '', businessSlug: ''
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [googleAuth, setGoogleAuth] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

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
      await register(form);
      navigate('/');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const update = (key: string, value: string) => setForm(prev => ({ ...prev, [key]: value }));

  const inputClass = 'w-full rounded-xl border border-gray-300 bg-white px-4 py-3.5 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20';
  const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

  return (
    <AuthShell googleAuth={googleAuth}>
      <div className="mb-6 text-center">
        <h1 className="halo-display text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">
          {needsSetup ? 'Create your Halo Halo' : 'Create your workspace'}
        </h1>
        <p className="mt-2 text-sm text-gray-500">
          {needsSetup
            ? 'Set up the platform owner account and your first business workspace.'
            : 'Set up your workspace for WhatsApp, email and SMS.'}
        </p>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">
          {error}
        </div>
      )}

      {googleAuth && (
        <>
          <GoogleButton mode="register" onError={(m) => setError(m)} onSuccess={() => navigate('/')} />

          <div className="my-5 flex items-center gap-3 text-xs text-gray-500">
            <span className="h-px flex-1 bg-gray-200" />
            or sign up with email
            <span className="h-px flex-1 bg-gray-200" />
          </div>
        </>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="register-first-name" className={labelClass}>First Name</label>
            <input
              id="register-first-name"
              autoComplete="given-name"
              placeholder="Jane"
              value={form.firstName}
              onChange={(e) => update('firstName', e.target.value)}
              required
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="register-last-name" className={labelClass}>Last Name</label>
            <input
              id="register-last-name"
              autoComplete="family-name"
              placeholder="Doe"
              value={form.lastName}
              onChange={(e) => update('lastName', e.target.value)}
              required
              className={inputClass}
            />
          </div>
        </div>
        <div>
          <label htmlFor="register-business-name" className={labelClass}>Business Name</label>
          <input
            id="register-business-name"
            autoComplete="organization"
            placeholder="Your business"
            value={form.businessName}
            onChange={(e) => update('businessName', e.target.value)}
            required
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="register-email" className={labelClass}>Work Email</label>
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            placeholder="you@yourbusiness.com"
            value={form.email}
            onChange={(e) => update('email', e.target.value)}
            required
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="register-password" className={labelClass}>Password</label>
          <input
            id="register-password"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={form.password}
            onChange={(e) => update('password', e.target.value)}
            required
            minLength={8}
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-700 to-emerald-900 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-600/20 transition-all hover:from-emerald-800 hover:to-emerald-950 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles size={15} className="shrink-0" />
          {loading ? 'Creating your workspace...' : needsSetup ? 'Create Owner Account' : 'Start Free Trial'}
        </button>
      </form>

      {!needsSetup && (
        <ul className="mt-5 space-y-1.5 text-xs text-gray-500">
          {['14-day free trial — no credit card required', 'Manage your plan from Subscription'].map((line) => (
            <li key={line} className="flex items-center justify-center gap-1.5 lg:justify-start">
              <CheckCircle2 size={14} className="shrink-0 text-emerald-700" />
              {line}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 text-center text-sm text-gray-500">
        Joining an existing team?{' '}
        <Link to="/accept-invite" className="font-semibold text-emerald-700 hover:underline">Accept an invitation</Link>
      </p>

      <p className="mt-6 text-center text-sm text-gray-500">
        Already have an account? <Link to="/login" className="font-semibold text-emerald-700 hover:underline">Sign In</Link>
      </p>
    </AuthShell>
  );
}
