import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';

const apiKey = String((import.meta.env as any).VITE_FIREBASE_API_KEY || '').trim();

// Firebase web config for project halo-halo-b40cb. The apiKey is public by
// design (it identifies the app, access is controlled by Firebase rules);
// set the real key in Vercel env as VITE_FIREBASE_API_KEY and redeploy.
const firebaseConfig = {
  apiKey,
  authDomain: 'halo-halo-b40cb.firebaseapp.com',
  projectId: 'halo-halo-b40cb',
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
// backend to verify and exchange for a Halo Halo session.
export async function signInWithGoogleFirebase(): Promise<{ idToken: string; email: string }> {
  if (!firebaseConfigured) {
    throw new Error('Firebase is not configured yet. Add VITE_FIREBASE_API_KEY in the server environment settings.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(getFirebaseAuth(), provider);
  const idToken = await result.user.getIdToken();
  return { idToken, email: result.user.email || '' };
}
