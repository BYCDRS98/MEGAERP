import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import type { FirebaseConfigFields } from '../types';

export const DEFAULT_FIREBASE_CONFIG: FirebaseConfigFields = {
  apiKey: 'AIzaSyCS5VMYU3Tqzc36YyPArQGtg82sbeO1fDs',
  authDomain: 'sistema-3634a.firebaseapp.com',
  projectId: 'sistema-3634a',
  storageBucket: 'sistema-3634a.firebasestorage.app',
  messagingSenderId: '187550896808',
  appId: '1:187550896808:web:db88f0d87bd79b149b689d',
  measurementId: 'G-DT36RPKZ87',
};

export const FIREBASE_CONFIG_STORAGE_KEY = 'custom_firebase_config';

export function getActiveFirebaseConfig(): FirebaseConfigFields {
  try {
    const saved = localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.apiKey && parsed.projectId) {
        return { ...DEFAULT_FIREBASE_CONFIG, ...parsed };
      }
    }
  } catch {
    // Fallback to default config if localStorage JSON is malformed
  }
  return DEFAULT_FIREBASE_CONFIG;
}

export function saveCustomFirebaseConfig(config: FirebaseConfigFields): void {
  localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export function resetFirebaseConfigToDefault(): void {
  localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY);
}

const activeConfig = getActiveFirebaseConfig();

export const firebaseApp: FirebaseApp = getApps().length
  ? getApp()
  : initializeApp(activeConfig);

export const auth: Auth = getAuth(firebaseApp);
export const db: Firestore = getFirestore(firebaseApp);

export const ALLOWED_EMAILS = ['dincil1993@gmail.com', 'bycdrs@gmail.com'];

export function isAllowedEmail(email: string): boolean {
  return ALLOWED_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * Firebase Auth enforces a 6-character minimum password on creation.
 * To support the requested default password "123" seamlessly while keeping
 * raw passwords >= 6 chars untouched, we normalize short passwords deterministically
 * for Firebase Auth while storing the exact clave_acceso in Firestore.
 */
export function toFirebaseAuthPassword(rawPassword: string): string {
  if (rawPassword.length >= 6) return rawPassword;
  return `${rawPassword}___erp`;
}
