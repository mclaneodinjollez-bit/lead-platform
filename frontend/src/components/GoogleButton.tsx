import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { firebaseConfigured, signInWithGoogleFirebase, completeGoogleRedirect } from '../services/firebaseAuth';

interface Props {
  mode: 'login' | 'register';
  onError?: (message: string) => void;
  onSuccess?: () => void;
}

function GoogleIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5l-3.9 3C3.3 21.3 7.3 24 12 24z" />
      <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-3.9-3C.5 8.2 0 10 0 12s.5 3.8 1.3 5.4l3.9-3z" />
      <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l3.9 3c.9-2.8 3.6-4.9 6.8-4.9z" />
    </svg>
  );
}

function friendlyFirebaseError(err: any): string {
  const code = String(err?.code || '');
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in window was closed. Try again when you are ready.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Your browser blocked the Google window. Allow pop-ups for this site and try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase yet. Add it under Firebase Console → Authentication → Settings → Authorized domains.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account with this email already exists with a different sign-in method. Sign in with your password instead.';
  }
  return err?.response?.data?.error || err?.message || 'Google sign-in failed. Please try again.';
}

// "Continue with Google" — Firebase popup sign-in (preferred), falling back
// to the backend OAuth popup when Firebase is not configured but Google
// OAuth keys are. Always visible; shows a helpful caption until activated.
export default function GoogleButton({ mode, onError, onSuccess }: Props) {
  const { loginWithToken } = useAuth();
  const [oauthConfigured, setOauthConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (firebaseConfigured) {
      setOauthConfigured(true);
      return;
    }
    let alive = true;
    api
      .get('/auth/oauth-status')
      .then((res) => {
        if (alive) setOauthConfigured(Boolean(res.data?.google));
      })
      .catch(() => {
        if (alive) setOauthConfigured(false);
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

  // Finish a full-page redirect sign-in (used when pop-ups are blocked). The
  // browser returns to this screen, so the token has to be picked up here.
  useEffect(() => {
    if (!firebaseConfigured) return;
    let alive = true;
    (async () => {
      const result = await completeGoogleRedirect();
      if (!alive || !result) return;
      setBusy(true);
      try {
        const res = await api.post('/auth/firebase', { idToken: result.idToken, mode });
        loginWithToken(String(res.data.token));
        onSuccess?.();
      } catch (err: any) {
        onError?.(friendlyFirebaseError(err));
      } finally {
        if (alive) setBusy(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, loginWithToken, onSuccess, onError]);

  const start = async () => {
    if (busy) return;

    // Preferred path: Firebase popup + backend token verification.
    if (firebaseConfigured) {
      setBusy(true);
      try {
        const { idToken } = await signInWithGoogleFirebase();
        const res = await api.post('/auth/firebase', { idToken, mode });
        loginWithToken(String(res.data.token));
        onSuccess?.();
      } catch (err: any) {
        // Redirect fallback: the browser is leaving for Google, so keep quiet.
        if (String(err?.code || '') === 'halo/redirecting') return;
        onError?.(friendlyFirebaseError(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    // Fallback: backend OAuth redirect popup.
    if (oauthConfigured === false) {
      onError?.(
        'Google sign-in is not activated yet. Add the Firebase web key (VITE_FIREBASE_API_KEY) in Vercel env settings and redeploy, or add GOOGLE_CLIENT_ID/SECRET for OAuth.'
      );
      return;
    }
    if (oauthConfigured === null) {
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

  const activated = firebaseConfigured || oauthConfigured === true;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="flex w-full items-center justify-center gap-3 rounded-full border border-gray-200 bg-white px-4 py-3.5 text-sm font-semibold text-gray-700 shadow-sm transition-all hover:border-emerald-200 hover:shadow disabled:cursor-not-allowed disabled:opacity-50"
      >
        <GoogleIcon />
        {busy ? 'Waiting for Google...' : mode === 'register' ? 'Sign up with Google' : 'Continue with Google'}
      </button>
      {!activated && oauthConfigured !== null && (
        <p className="text-center text-[11px] leading-relaxed text-gray-400">
          One click activates with your Firebase web key (VITE_FIREBASE_API_KEY) in Vercel env settings.
        </p>
      )}
    </div>
  );
}
