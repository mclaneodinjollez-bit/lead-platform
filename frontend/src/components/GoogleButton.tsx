import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';

interface Props {
  mode: 'login' | 'register';
  onError?: (message: string) => void;
  onSuccess?: () => void;
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5l-3.9 3C3.3 21.3 7.3 24 12 24z" />
      <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-3.9-3C.5 8.2 0 10 0 12s.5 3.8 1.3 5.4l3.9-3z" />
      <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l3.9 3c.9-2.8 3.6-4.9 6.8-4.9z" />
    </svg>
  );
}

// "Continue with Google" popup sign-in. Rendered only when the server has
// Google OAuth keys configured (GET /api/auth/oauth-status).
export default function GoogleButton({ mode, onError, onSuccess }: Props) {
  const { loginWithToken } = useAuth();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get('/auth/oauth-status')
      .then((res) => {
        if (alive) setConfigured(Boolean(res.data?.google));
      })
      .catch(() => {
        if (alive) setConfigured(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'halo-google-auth') return;
      setBusy(false);
      if (data.ok && data.token) {
        loginWithToken(String(data.token));
        onSuccess?.();
      } else {
        onError?.(String(data.error || 'Google sign-in did not finish. Please try again.'));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loginWithToken, onError, onSuccess]);

  const start = () => {
    if (configured === false) {
      onError?.(
        'Google sign-in is not turned on yet. Use your email below — or ask the administrator to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the server environment settings.'
      );
      return;
    }
    if (configured === null) {
      onError?.('Checking Google sign-in availability — try again in a moment.');
      return;
    }
    const popup = window.open(`/api/auth/google/start?mode=${mode}`, 'halo-google-auth', 'width=540,height=680');
    if (!popup) {
      onError?.('Your browser blocked the sign-in window. Allow pop-ups for this site and try again.');
      return;
    }
    setBusy(true);
    const timer = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(timer);
        setBusy(false);
      }
    }, 800);
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="flex w-full items-center justify-center gap-3 rounded-full border border-gray-200 bg-white px-4 py-3.5 text-sm font-semibold text-gray-700 shadow-sm transition-all hover:border-gray-300 hover:shadow disabled:cursor-not-allowed disabled:opacity-50"
      >
        <GoogleIcon />
        {busy ? 'Waiting for Google...' : mode === 'register' ? 'Sign up with Google' : 'Continue with Google'}
      </button>
      {configured === false && (
        <p className="text-center text-[11px] leading-relaxed text-gray-400">
          Google sign-in activates when the administrator adds the Google keys in Vercel env settings.
        </p>
      )}
    </div>
  );
}
