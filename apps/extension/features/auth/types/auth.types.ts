import type { Session } from '@supabase/supabase-js';

export type AuthMode = 'signin' | 'signup';

export interface AuthErrorShape {
  detail?: string;
  message?: string;
}

export interface OAuthOptions {
  link?: boolean;
}

export type { Session };
