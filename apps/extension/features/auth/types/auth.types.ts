import type { Session } from '@supabase/supabase-js';

export type AuthMode = 'signin' | 'signup';

export interface AuthErrorShape {
  detail?: string;
  message?: string;
}

export type { Session };
