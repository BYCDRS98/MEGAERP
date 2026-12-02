import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL: string =
  (import.meta.env?.VITE_SUPABASE_URL as string | undefined)?.trim() ||
  'https://erpdedsypasgqnbbroay.supabase.co';

export const SUPABASE_ANON_KEY: string =
  (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  'sb_publishable_1xAawgXIThXbyOp92yOTUw_bLY2nb-C';

declare global {
  interface Window {
    supabase?: {
      createClient: (
        url: string,
        key: string,
        options?: Record<string, unknown>
      ) => SupabaseClient;
    };
    supabaseClient?: SupabaseClient;
    testSupabaseRealtime?: () => Promise<{
      ok: boolean;
      steps: Record<string, unknown>;
      error?: string;
    }>;
  }
}

const CLIENT_OPTIONS = {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
};

function buildSupabaseClient(): SupabaseClient {
  if (typeof window !== 'undefined' && window.supabase?.createClient) {
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, CLIENT_OPTIONS);
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, CLIENT_OPTIONS);
}

export const supabase: SupabaseClient = buildSupabaseClient();

if (typeof window !== 'undefined') {
  window.supabaseClient = supabase;
}

/**
 * Secondary non-persisting auth client used when an Admin creates a new staff user
 * so the active administrator session is never overwritten.
 */
export function createEphemeralAuthClient(): SupabaseClient {
  const opts = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `mega_erp_ephemeral_${Date.now()}`,
    },
  };
  if (typeof window !== 'undefined' && window.supabase?.createClient) {
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, opts);
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, opts);
}

export function isSupabaseMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: string; message?: string };
  return (
    errObj.code === 'PGRST205' ||
    errObj.code === '42P01' ||
    (typeof errObj.message === 'string' &&
      (errObj.message.includes('schema cache') || errObj.message.includes('does not exist')))
  );
}
