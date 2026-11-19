import type { Session } from '@supabase/supabase-js';
import { containsArabic, timestampSeconds } from '../../../shared/utils/text';
import type { ParsedUserMessage } from '../types/chat.types';

export { containsArabic, timestampSeconds };

export function getUserAvatarUrl(session: Session | null): string | null {
  if (!session?.user) return null;
  const meta = session.user.user_metadata as Record<string, unknown> | undefined;
  if (meta) {
    for (const key of ['avatar_url', 'picture', 'image', 'photo_url']) {
      if (typeof meta[key] === 'string' && meta[key]) {
        return meta[key] as string;
      }
    }
  }
  return null;
}

export function getUserDisplayName(session: Session | null): string {
  if (!session?.user) return 'You';
  const meta = session.user.user_metadata as Record<string, unknown> | undefined;
  if (meta) {
    if (typeof meta.full_name === 'string' && meta.full_name) return meta.full_name;
    if (typeof meta.name === 'string' && meta.name) return meta.name;
  }
  if (session.user.email) {
    return session.user.email.split('@')[0] || 'You';
  }
  return 'You';
}

export function getUserInitial(session: Session | null): string {
  const name = getUserDisplayName(session);
  return name[0]?.toUpperCase() || 'U';
}

export function parseUserMessage(body: string): ParsedUserMessage {
  // Pattern 1: Selected passage:\n> [passage]\n\nQuestion: [question]
  const pattern1 = /^Selected passage:\s*\n>\s*([\s\S]*?)\n\nQuestion:\s*([\s\S]*)$/i;
  const match1 = body.match(pattern1);
  if (match1) {
    return { quote: match1[1]!.trim(), question: match1[2]!.trim() };
  }

  // Pattern 2: Selected passage:\n> [passage]\n\n[question]
  const pattern2 = /^Selected passage:\s*\n>\s*([\s\S]*?)\n\n([\s\S]*)$/i;
  const match2 = body.match(pattern2);
  if (match2) {
    return { quote: match2[1]!.trim(), question: match2[2]!.trim() };
  }

  // Pattern 3: “[passage]”\n\n[question]
  const pattern3 = /^[“"]([\s\S]*?)[”"]\n\n([\s\S]*)$/;
  const match3 = body.match(pattern3);
  if (match3) {
    return { quote: match3[1]!.trim(), question: match3[2]!.trim() };
  }

  return { question: body };
}
