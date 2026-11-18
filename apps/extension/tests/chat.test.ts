import { describe, expect, it } from 'vitest';
import {
  containsArabic,
  getUserAvatarUrl,
  getUserDisplayName,
  getUserInitial,
  parseUserMessage,
} from '../entrypoints/sidepanel/ChatMessage';
import type { Session } from '@supabase/supabase-js';

describe('ChatMessage', () => {
  it('parses user message with Selected passage header', () => {
    const raw = `Selected passage:
> What happens at that point is called compaction.

And honestly, it's one of those topics that rarely gets attention.

Question: Explain this in detail`;

    const parsed = parseUserMessage(raw);
    expect(parsed.quote).toContain('What happens at that point is called compaction.');
    expect(parsed.quote).toContain('rarely gets attention');
    expect(parsed.question).toBe('Explain this in detail');
  });

  it('parses user message with smart quotation marks', () => {
    const raw = `“What happens at that point is called compaction.”\n\nExplain this in detail`;
    const parsed = parseUserMessage(raw);
    expect(parsed.quote).toBe('What happens at that point is called compaction.');
    expect(parsed.question).toBe('Explain this in detail');
  });

  it('handles standard user questions without a quote', () => {
    const raw = 'What is compaction and how does it work?';
    const parsed = parseUserMessage(raw);
    expect(parsed.quote).toBeUndefined();
    expect(parsed.question).toBe('What is compaction and how does it work?');
  });

  it('retrieves avatar URL from Supabase session user metadata', () => {
    const sessionWithAvatar = {
      user: {
        user_metadata: {
          avatar_url: 'https://lh3.googleusercontent.com/a/photo.jpg',
        },
      },
    } as unknown as Session;

    expect(getUserAvatarUrl(sessionWithAvatar)).toBe('https://lh3.googleusercontent.com/a/photo.jpg');

    const sessionWithPicture = {
      user: {
        user_metadata: {
          picture: 'https://example.com/avatar.png',
        },
      },
    } as unknown as Session;

    expect(getUserAvatarUrl(sessionWithPicture)).toBe('https://example.com/avatar.png');

    const sessionWithoutMeta = {
      user: {},
    } as unknown as Session;

    expect(getUserAvatarUrl(sessionWithoutMeta)).toBeNull();
    expect(getUserAvatarUrl(null)).toBeNull();
  });

  it('gets user display name and initials correctly', () => {
    const sessionWithName = {
      user: {
        email: 'mohamed@example.com',
        user_metadata: { full_name: 'Mohamed Ali' },
      },
    } as unknown as Session;

    expect(getUserDisplayName(sessionWithName)).toBe('Mohamed Ali');
    expect(getUserInitial(sessionWithName)).toBe('M');

    const sessionWithEmailOnly = {
      user: {
        email: 'developer@example.com',
        user_metadata: {},
      },
    } as unknown as Session;

    expect(getUserDisplayName(sessionWithEmailOnly)).toBe('developer');
    expect(getUserInitial(sessionWithEmailOnly)).toBe('D');
  });

  it('detects Arabic text in chat', () => {
    expect(containsArabic('اشرح لي هذا بالتفصيل')).toBe(true);
    expect(containsArabic('Explain this in detail')).toBe(false);
  });
});
