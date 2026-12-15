import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../api/client';
import { MessageSquare, Lock } from 'lucide-react';

export default function Register() {
  const [form, setForm] = useState({
    email: '', password: '', firstName: '', lastName: '', businessName: '', businessSlug: ''
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/auth/setup-status')
      .then((res) => setNeedsSetup(Boolean(res.data?.needsSetup)))
      .catch(() => setNeedsSetup(false))
      .finally(() => setChecking(false));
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

  const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20';
  const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

  return (
    <div className="flex min-h-dvh w-full flex-col items-center justify-center bg-gradient-to-br from-green-50 to-green-100 px-4 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-md rounded-2xl border border-green-100 bg-white p-6 shadow-xl sm:p-8">
        <div className="mb-8 text-center">
          <div className="mb-5 inline-flex items-center gap-2.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-green-600 text-white shadow-sm">
              <MessageSquare size={22} strokeWidth={2.4} />
            </span>
            <span className="text-xl font-bold tracking-tight text-gray-900">Lead Platform</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">{needsSetup ? 'Create Owner Account' : 'Registration Closed'}</h1>
          <p className="mt-2 text-sm text-gray-500">
            {needsSetup ? 'Set up your business and the first administrator account' : 'This platform has already been set up'}
          </p>
        </div>

        {checking ? (
          <p className="py-8 text-center text-sm text-gray-500">Checking setup status...</p>
        ) : !needsSetup ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              <Lock size={16} className="mt-0.5 shrink-0" />
              <span>Registration is closed. Ask an administrator to invite you from the Team page, then sign in with the email and password they give you.</span>
            </div>
            <Link
              to="/login"
              className="flex w-full items-center justify-center rounded-lg bg-green-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-green-700"
            >
              Go to Sign In
            </Link>
          </div>
        ) : (
          <>
            {error && (
              <div role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="register-first-name" className={labelClass}>First Name</label>
                  <input
                    id="register-first-name"
                    autoComplete="given-name"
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
                    value={form.lastName}
                    onChange={(e) => update('lastName', e.target.value)}
                    required
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="register-email" className={labelClass}>Email</label>
                <input
                  id="register-email"
                  type="email"
                  autoComplete="email"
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
                  value={form.password}
                  onChange={(e) => update('password', e.target.value)}
                  required
                  minLength={8}
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-gray-500">At least 8 characters.</p>
              </div>
              <div>
                <label htmlFor="register-business-name" className={labelClass}>Business Name</label>
                <input
                  id="register-business-name"
                  autoComplete="organization"
                  value={form.businessName}
                  onChange={(e) => update('businessName', e.target.value)}
                  required
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-green-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-green-700 disabled:opacity-50"
              >
                {loading ? 'Creating...' : 'Create Account'}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-gray-500">
              Already have an account? <Link to="/login" className="font-medium text-green-600 hover:underline">Sign In</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
