import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';

const apiKey = String((import.meta.env as any).VITE_FIREBASE_API_KEY || 'AIzaSyA-4VZ7yqK2Gk8kya1ltFm9wBMFEPoxyBQ').trim();

// Firebase web config for project halo-halo-b40cb (from Firebase Console).
// The web apiKey is a public app identifier, not a secret; access is
// controlled by Firebase Auth rules and the authorized-domains list.
// VITE_FIREBASE_API_KEY in the environment overrides the embedded default.
const firebaseConfig = {
  apiKey,
  authDomain: 'halo-halo-b40cb.firebaseapp.com',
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
