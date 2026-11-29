import { Children, useMemo, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, ChevronDown, ChevronUp, Copy, Quote } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import brandMark from '../../../../../assets/n_icon_withoutbackground.png';
import type { ChatMessageItem } from '../types/chat.types';
import { PageCitation } from '../../../shared/components/PageCitation';
import { citationPage } from '../../pdf/utils/pdf-text';
import {
  containsArabic,
  getUserAvatarUrl,
  getUserDisplayName,
  getUserInitial,
  parseUserMessage,
  timestampSeconds,
} from '../utils/chat-format';

export {
  containsArabic,
  getUserAvatarUrl,
  getUserDisplayName,
  getUserInitial,
  parseUserMessage,
};

// Timestamps and page citations are the only inline syntax Markdown does not know: the model
// writes 【12:34】 or [12:34] for a moment in the video and (p. 12) for a page in a PDF.
const SOURCE_TOKEN = /(【\d{1,3}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\]|\((?:pp?|ص)\.?\s?\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:\s?[,،]\s?\d{1,4})*\)|\u2028)/g;
/** Raw HTML is never rendered, but models put <br> inside table cells; it becomes a real break. */
const BREAK = '\u2028';

function renderSourceTokens(text: string, keyPrefix: string, onTimestamp?: (seconds: number) => void): ReactNode[] {
  return text.split(SOURCE_TOKEN).filter(Boolean).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part === BREAK) return <br key={key} />;
    const citedPage = citationPage(part);
    if (citedPage !== null) return <PageCitation key={key} label={part} page={citedPage} />;
    const timeMatch = part.match(/^[【[]((?:\d{1,3}:)?\d{1,3}:\d{2})[】\]]$/);
    if (timeMatch) {
      // The brackets are only how the time is recognised; the chip shows the time alone.
      const label = timeMatch[1]!;
      const seconds = timestampSeconds(label);
      if (seconds !== null && onTimestamp) {
        return (
          <button key={key} type="button" className="chat-timestamp" title={`Play from ${label}`} dir="ltr" onClick={() => onTimestamp(seconds)}>
            {label}
          </button>
        );
      }
      return <span key={key} className="chat-timestamp-static" dir="ltr">{label}</span>;
    }
    return part;
  });
}

/** Model output tidied so CommonMark reads it the way the model meant it. */
export function normalizeAssistantMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, BREAK)
    // "•" is not a Markdown bullet, but models use it as one.
    .replace(/^(\s*)•\s+/gm, '$1- ');
}

function markdownComponents(onTimestamp?: (seconds: number) => void): Components {
  const withTokens = (children: ReactNode, key: string): ReactNode =>
    Children.map(children, (child, index) => (typeof child === 'string' ? renderSourceTokens(child, `${key}-${index}`, onTimestamp) : child));
  const heading = ({ children }: { children?: ReactNode }) => <h4 className="chat-heading" dir="auto">{withTokens(children, 'h')}</h4>;
  return {
    h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading,
    p: ({ children }) => <p className="chat-paragraph" dir="auto">{withTokens(children, 'p')}</p>,
    ul: ({ children }) => <ul className="chat-list bullet">{children}</ul>,
    ol: ({ children, start }) => <ol className="chat-list ordered" start={start}>{children}</ol>,
    li: ({ children }) => <li className="chat-list-item" dir="auto">{withTokens(children, 'li')}</li>,
    strong: ({ children }) => <strong className="chat-strong">{withTokens(children, 'b')}</strong>,
    em: ({ children }) => <em className="chat-em">{withTokens(children, 'i')}</em>,
    del: ({ children }) => <del className="chat-del">{children}</del>,
    blockquote: ({ children }) => <blockquote className="chat-blockquote">{children}</blockquote>,
    code: ({ children, className }) => <code className={className ? `chat-code ${className}` : 'chat-code'}>{children}</code>,
    pre: ({ children }) => <pre className="chat-pre" dir="ltr">{children}</pre>,
    hr: () => <hr className="chat-rule" />,
    a: ({ children, href }) => <a className="chat-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
    table: ({ children }) => <div className="chat-table-wrap"><table className="chat-table">{children}</table></div>,
    th: ({ children, style }) => <th dir="auto" style={style}>{withTokens(children, 'th')}</th>,
    td: ({ children, style }) => <td dir="auto" style={style}>{withTokens(children, 'td')}</td>,
  };
}

const REMARK_PLUGINS = [remarkGfm];
// Images could load trackers from anywhere; the chat never needs them.
const DISALLOWED = ['img'];

export function ChatAssistantMarkdown({
  text,
  onTimestamp,
}: {
  text: string;
  onTimestamp?: (seconds: number) => void;
}) {
  const isArabic = containsArabic(text);
  const components = useMemo(() => markdownComponents(onTimestamp), [onTimestamp]);
  return (
    <div
      className={`chat-assistant-content ${isArabic ? 'is-rtl' : ''}`}
      dir={isArabic ? 'rtl' : 'ltr'}
      lang={isArabic ? 'ar' : undefined}
    >
      <Markdown remarkPlugins={REMARK_PLUGINS} components={components} disallowedElements={DISALLOWED} unwrapDisallowed skipHtml>
        {normalizeAssistantMarkdown(text)}
      </Markdown>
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
