import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Quote, Sparkles } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import brandMark from '../../../../assets/n_icon_withoutbackground.png';

export type ChatMessageItem = {
  role: 'user' | 'assistant';
  body: string;
};

export function containsArabic(text: string): boolean {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/.test(text);
}

function timestampSeconds(value: string): number | null {
  const parts = value.split(':').map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0) || parts[parts.length - 1]! >= 60) return null;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3 && parts[1]! < 60) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return null;
}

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

export function parseUserMessage(body: string): { quote?: string; question: string } {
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

function renderInline(text: string, keyPrefix: string, onTimestamp?: (seconds: number) => void): ReactNode[] {
  const pattern = /(\*\*[^*]+?\*\*|__[^_]+?__|`[^`]+?`|\*[^*\n]+?\*|【\d{1,3}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\])/g;
  const parts = text.split(pattern).filter(Boolean);

  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
      const inner = part.slice(2, -2);
      return <strong key={key} className="chat-strong">{renderInline(inner, `${key}-inner`, onTimestamp)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={key} className="chat-code">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={key} className="chat-em">{part.slice(1, -1)}</em>;
    }
    const timeMatch = part.match(/^[【\[]((?:\d{1,3}:)?\d{1,3}:\d{2})[】\]]$/);
    if (timeMatch) {
      const label = `【${timeMatch[1]}】`;
      const seconds = timestampSeconds(timeMatch[1]!);
      if (seconds !== null && onTimestamp) {
        return (
          <button
            key={key}
            type="button"
            className="chat-timestamp"
            title={`Jump to ${label}`}
            onClick={() => onTimestamp(seconds)}
          >
            {label}
          </button>
        );
      }
      return <span key={key} className="chat-timestamp-static">{part}</span>;
    }
    return part;
  });
}

export function ChatAssistantMarkdown({
  text,
  onTimestamp,
}: {
  text: string;
  onTimestamp?: (seconds: number) => void;
}) {
  const isArabic = containsArabic(text);
  const rawLines = text.replace(/\r/g, '').split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown Heading: ## Heading or ### Heading
    const mdHeading = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (mdHeading) {
      nodes.push(
        <h4 key={`h-${i}`} className="chat-heading">
          {renderInline(mdHeading[1]!.replace(/^\*\*|\*\*$/g, ''), `h-${i}`, onTimestamp)}
        </h4>,
      );
      i += 1;
      continue;
    }

    // Bold Heading on its own line: **Heading** or **Heading:**
    const boldHeading = trimmed.match(/^\*{2}([^*]+?)\*{2}:?$/);
    if (boldHeading) {
      nodes.push(
        <h4 key={`bh-${i}`} className="chat-heading">
          {renderInline(boldHeading[1]!, `bh-${i}`, onTimestamp)}
        </h4>,
      );
      i += 1;
      continue;
    }

    // Bullet List
    const isBullet = (l: string) => /^\s*[-*•]\s+/.test(l);
    const isNumber = (l: string) => /^\s*\d+[.)]\s+/.test(l);

    if (isBullet(trimmed)) {
      const items: string[] = [];
      while (i < rawLines.length && isBullet(rawLines[i] ?? '')) {
        const itemLine = (rawLines[i] ?? '').trim().replace(/^[-*•]\s+/, '');
        items.push(itemLine);
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${i}`} className="chat-list bullet">
          {items.map((item, itemIdx) => (
            <li key={itemIdx} className="chat-list-item">
              {renderInline(item, `li-${i}-${itemIdx}`, onTimestamp)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (isNumber(trimmed)) {
      const items: string[] = [];
      while (i < rawLines.length && isNumber(rawLines[i] ?? '')) {
        const itemLine = (rawLines[i] ?? '').trim().replace(/^\d+[.)]\s+/, '');
        items.push(itemLine);
        i += 1;
      }
      nodes.push(
        <ol key={`ol-${i}`} className="chat-list ordered">
          {items.map((item, itemIdx) => (
            <li key={itemIdx} className="chat-list-item">
              {renderInline(item, `oli-${i}-${itemIdx}`, onTimestamp)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      nodes.push(
        <blockquote key={`bq-${i}`} className="chat-blockquote">
          {renderInline(trimmed.replace(/^>\s?/, ''), `bq-${i}`, onTimestamp)}
        </blockquote>,
      );
      i += 1;
      continue;
    }

    // Regular paragraph
    nodes.push(
      <p key={`p-${i}`} className="chat-paragraph">
        {renderInline(trimmed, `p-${i}`, onTimestamp)}
      </p>,
    );
    i += 1;
  }

  return (
    <div
      className={`chat-assistant-content ${isArabic ? 'is-rtl' : ''}`}
      dir={isArabic ? 'rtl' : 'ltr'}
      lang={isArabic ? 'ar' : undefined}
    >
      {nodes}
    </div>
  );
}

export function UserAvatarFrame({ session }: { session: Session | null }) {
  const [imgError, setImgError] = useState(false);
  const avatarUrl = getUserAvatarUrl(session);
  const initial = getUserInitial(session);

  return (
    <div className="chat-avatar-frame user" title={getUserDisplayName(session)}>
      {avatarUrl && !imgError ? (
        <img
          src={avatarUrl}
          alt="You"
          onError={() => setImgError(true)}
          className="chat-avatar-photo"
        />
      ) : (
        <span className="chat-avatar-initial">{initial}</span>
      )}
    </div>
  );
}

export function BrandAvatarFrame() {
  return (
    <div className="chat-avatar-frame assistant" title="Noetix">
      <img src={brandMark} alt="Noetix" className="chat-avatar-brand" />
    </div>
  );
}

export function ChatMessageRow({
  message,
  session,
  onTimestamp,
}: {
  message: ChatMessageItem;
  session: Session | null;
  onTimestamp?: (seconds: number) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [isQuoteExpanded, setIsQuoteExpanded] = useState(false);
  const isUser = message.role === 'user';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.body);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  if (isUser) {
    const { quote, question } = parseUserMessage(message.body);

    return (
      <div className="chat-row user">
        <UserAvatarFrame session={session} />
        <div className="chat-bubble-wrap">
          <div className="chat-meta">
            <span className="chat-sender-name">You</span>
          </div>
          <div className="chat-bubble user">
            {quote && (
              <div className="chat-user-quote-chip">
                <div
                  className="chat-user-quote-header"
                  onClick={() => setIsQuoteExpanded((p) => !p)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setIsQuoteExpanded((p) => !p);
                    }
                  }}
                >
                  <div className="quote-tag">
                    <Quote size={10} />
                    <span>QUOTED PASSAGE</span>
                  </div>
                  {quote.length > 120 && (
                    <button
                      type="button"
                      className="quote-toggle-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsQuoteExpanded((p) => !p);
                      }}
                    >
                      {isQuoteExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                    </button>
                  )}
                </div>
                <div className={`chat-user-quote-text ${isQuoteExpanded ? 'is-expanded' : ''}`}>
                  “{quote}”
                </div>
              </div>
            )}
            <div className="chat-user-query">{question}</div>
          </div>
        </div>
      </div>
    );
  }

  // Assistant Message
  return (
    <div className="chat-row assistant">
      <BrandAvatarFrame />
      <div className="chat-bubble-wrap">
        <div className="chat-meta">
          <span className="chat-sender-name">Noetix</span>
        </div>
        <div className="chat-bubble assistant">
          <ChatAssistantMarkdown text={message.body} onTimestamp={onTimestamp} />
          <button
            type="button"
            className={`chat-copy-btn ${copied ? 'is-copied' : ''}`}
            title="Copy message"
            onClick={handleCopy}
          >
            {copied ? (
              <>
                <Check size={11} />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy size={11} />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChatThinkingRow() {
  return (
    <div className="chat-row assistant">
      <BrandAvatarFrame />
      <div className="chat-bubble-wrap">
        <div className="chat-meta">
          <span className="chat-sender-name">Noetix</span>
        </div>
        <div className="chat-typing-bubble" title="Thinking…">
          <span className="chat-typing-dot" />
          <span className="chat-typing-dot" />
          <span className="chat-typing-dot" />
        </div>
      </div>
    </div>
  );
}
