import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult } from 'firebase/auth';

const apiKey = String((import.meta.env as any).VITE_FIREBASE_API_KEY || 'AIzaSyA-4VZ7yqK2Gk8kya1ltFm9wBMFEPoxyBQ').trim();

// The auth handler can run on OUR domain via the Vercel rewrite proxy
// (/__/auth/* -> firebaseapp.com), which avoids third-party-storage issues.
// That only works after the OAuth client for project halo-halo-b40cb has
//   https://lead-platform-one.vercel.app/__/auth/handler
// registered as an authorized redirect URI in Google Cloud Console
// (APIs & Services -> Credentials -> the Firebase Web OAuth client).
// Until then — verified live: the proxied handler returns
// redirect_uri_mismatch — use the Firebase default auth domain, whose
// redirect URI is registered automatically. To switch to the first-party
// handler later, add the URI in Cloud Console and set
// VITE_FIREBASE_AUTH_DOMAIN=lead-platform-one.vercel.app in Vercel.
const configuredAuthDomain = String((import.meta.env as any).VITE_FIREBASE_AUTH_DOMAIN || '').trim();
const authDomain = configuredAuthDomain || 'halo-halo-b40cb.firebaseapp.com';

// Firebase web config for project halo-halo-b40cb (from Firebase Console).
// The web apiKey is a public app identifier, not a secret; access is
// controlled by Firebase Auth rules and the authorized-domains list.
// VITE_FIREBASE_API_KEY in the environment overrides the embedded default.
const firebaseConfig = {
  apiKey,
  authDomain,
  projectId: 'halo-halo-b40cb',
  storageBucket: 'halo-halo-b40cb.firebasestorage.app',
  messagingSenderId: '93930474182',
  appId: '1:93930474182:web:f5511e9657b0625ac565c7',
  measurementId: 'G-C6RB0E13SN',
};

export const firebaseConfigured = Boolean(apiKey);

let authPromise: ReturnType<typeof getAuth> | null = null;

function getFirebaseAuth() {
  if (!authPromise) {
    const app = initializeApp(firebaseConfig);
    authPromise = getAuth(app);
  }
  return authPromise;
}

// Signs in with the Google popup and returns a Firebase ID token for the
// backend to verify and exchange for a Halo Halo session. If the browser blocks
// pop-ups, it falls back to a full-page redirect and the login screen picks the
// result up on return.
export async function signInWithGoogleFirebase(): Promise<{ idToken: string; email: string }> {
  if (!firebaseConfigured) {
    throw new Error('Firebase is not configured yet. Add VITE_FIREBASE_API_KEY in the server environment settings.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(getFirebaseAuth(), provider);
    const idToken = await result.user.getIdToken();
    return { idToken, email: result.user.email || '' };
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      // Leaves the page; the login screen picks the result up on return.
      await signInWithRedirect(getFirebaseAuth(), provider);
      const redirecting: any = new Error('Redirecting to Google...');
      redirecting.code = 'halo/redirecting';
      throw redirecting;
    }
    throw err;
  }
}

// After a redirect sign-in the browser comes back to /login with no in-memory
// state. This resolves the result and hands back a token, or null when the user
// arrived normally.
export async function completeGoogleRedirect(): Promise<{ idToken: string; email: string } | null> {
  if (!firebaseConfigured) return null;
  try {
    const result = await getRedirectResult(getFirebaseAuth());
    if (!result || !result.user) return null;
    return { idToken: await result.user.getIdToken(), email: result.user.email || '' };
  } catch {
    return null;
  }
}
