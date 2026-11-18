import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Highlighter, MessageCircle, Send, StickyNote, WandSparkles, RefreshCw, Trash2, LockKeyhole, Settings2, ArrowRight, X, Quote, Sparkles } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { authenticatedFetch } from './auth';
import { readCachedVideo, writeCachedVideo, type CachedVideoSnapshot } from './videoCache';
import { AccountSettings } from './AccountSettings';
import brandWordmark from '../../../../assets/fullword_notix_withoutbackground.png';
import { SummaryResponseCard } from './SummaryResponse';
import { ChatMessageRow, ChatThinkingRow } from './ChatMessage';

type WebPage = { url: string; title: string; type: 'webpage' };
type Tab = 'Highlights' | 'Summary' | 'Notes' | 'Chat';
type Anchor = { exact: string; prefix: string; suffix: string };
type Highlight = { id: string; selected_text: string; color: 'blue' | 'yellow' | 'green' | 'pink'; anchor_data: Anchor | null };
type Note = { id: string; body: string; source_text?: string | null; created_at?: string };
type Message = { role: 'user' | 'assistant'; body: string };
type WebData = { id: string; page_id: string; url: string; title: string; extracted_text: string; text_sha256: string; summary: { id: string; text: string } | null; selection_summaries: { id: string; text: string; selected_text: string }[]; notes: Note[]; highlights: Highlight[]; conversations: { id: string; title?: string }[] };

const TABS: Tab[] = ['Summary', 'Highlights', 'Notes', 'Chat'];
const ICON = { Highlights: Highlighter, Summary: FileText, Notes: StickyNote, Chat: MessageCircle };
const webBase = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'http://localhost:5173').replace(/\/$/, '');
const summaryKey = (language: string, summaryType: string) => `${summaryType}:${language || 'auto'}`;
const guestPageKey = (pageId: string) => `noetix.webpageGuest.v1.${pageId}`;

function canonicalUrl(raw: string) {
  const url = new URL(raw);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (key.toLowerCase().startsWith('utm_') || ['fbclid', 'gclid', 'dclid', 'mc_cid', 'mc_eid', 'ref', 'source'].includes(key.toLowerCase())) url.searchParams.delete(key);
  url.hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  url.pathname = url.pathname.replace(/\/{2,}/g, '/') || '/';
  return url.toString();
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function readSse(response: Response, onDelta: (text: string) => void, onDone?: (conversationId?: string) => void) {
  return (async () => {
    if (!response.ok || !response.body) {
      const payload = await response.json().catch(() => null) as { detail?: string; error?: { message?: string } } | null;
      throw new Error(payload?.detail || payload?.error?.message || `Request failed (${response.status}).`);
    }
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''; let result = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const line = frame.split('\n').find((part) => part.startsWith('data: '));
        if (!line) continue;
        const event = JSON.parse(line.slice(6)) as { type: string; text?: string; message?: string; conversation_id?: string };
        if (event.type === 'delta' && event.text) { result += event.text; onDelta(event.text); }
        if (event.type === 'done') onDone?.(event.conversation_id);
        if (event.type === 'error') throw new Error(event.message || 'The request failed.');
      }
    }
    return result.trim();
  })();
}

export function WebPagePanel({ page, session, apiBase, outputLanguage, summaryType }: { page: Pick<WebPage, 'url' | 'title'>; session: Session | null; apiBase: string; outputLanguage: string; summaryType: string }) {
  const [tab, setTab] = useState<Tab>('Summary');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [data, setData] = useState<WebData | null>(null);
  const [summary, setSummary] = useState('');
  const [selectionSummaries, setSelectionSummaries] = useState<WebData['selection_summaries']>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [selectedText, setSelectedText] = useState('');
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [chatPrompt, setChatPrompt] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [noteBody, setNoteBody] = useState('');
  const [noteComposer, setNoteComposer] = useState(false);
  const [noteSource, setNoteSource] = useState('');
  const [noteMode, setNoteMode] = useState<'ai' | 'manual'>('manual');
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteDraftBusy, setNoteDraftBusy] = useState(false);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deferredAction, setDeferredAction] = useState<{ action?: string; selectedText?: string; anchorData?: Anchor; color?: Highlight['color']; actionId?: string } | null>(null);
  const processedActionIds = useRef(new Set<string>());
  const webpageScrollRef = useRef<HTMLElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const activeUrlRef = useRef<string>('');
  const inFlightRef = useRef<Promise<void> | null>(null);

  const pageUrl = (() => { try { return canonicalUrl(page.url); } catch { return page.url; } })();

  useEffect(() => {
    webpageScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [tab]);

  useEffect(() => {
    if (tab === 'Chat') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, chatBusy, tab]);

  const activate = useCallback(async (force = false) => {
    const normalizedTarget = canonicalUrl(pageUrl);
    if (!force && activeUrlRef.current === normalizedTarget && data?.id) {
      return;
    }
    if (inFlightRef.current) {
      return inFlightRef.current;
    }

    const execute = async () => {
      setBusy(true); setStatus('Requesting access to this site…'); setPermissionDenied(false);
      try {
        const current = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const tabId = current[0]?.id;
        if (tabId === undefined) throw new Error('Could not access the current tab.');
        const parsedPage = new URL(page.url);
        const host = parsedPage.hostname.toLowerCase();
        if (host === 'localhost' || !host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || /^127\./.test(host) || host === '::1') throw new Error('Noetix supports public webpages. Local, private, and browser-internal pages are unavailable.');
        const origin = parsedPage.origin;
        const granted = await chrome.permissions.contains({ origins: [`${origin}/*`] });
        if (!granted) { setPermissionDenied(true); throw new Error('Click the Noetix toolbar button to grant access to this site.'); }
        await chrome.scripting.executeScript({ target: { tabId }, files: ['page-agent.js'] });
        const result = await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_EXTRACT_PAGE' }) as { title?: string; text?: string; url?: string; error?: string };
        if (!result?.text?.trim()) throw new Error(result?.error || 'No readable article text was found on this page.');
        setEnabled(true); setStatus('');
        const title = result.title || page.title;
        const normalized = canonicalUrl(result.url || pageUrl);
        const pageId = await sha256(normalized);
        activeUrlRef.current = normalized;

        const existing = session ? await readCachedVideo(session.user.id, pageId) : null;
        const cachedPage = existing?.snapshot.webpage;
        if (existing && cachedPage) {
          const cached = existing.snapshot;
          const cachedHighlights: Highlight[] = cached.highlights.map((row) => ({ id: row.id, selected_text: row.selected_text, color: row.color || 'yellow', anchor_data: row.anchor_data || null }));
          const cachedSummary = cached.summaries[summaryKey(outputLanguage, summaryType)]?.text || (cachedPage.summaryLanguage === outputLanguage && (cachedPage.summaryType || 'detailed') === summaryType ? cachedPage.summary : '');
          const cachedSelections = cachedPage.selectionSummariesByLanguage?.[outputLanguage] ?? (cachedPage.summaryLanguage === outputLanguage ? cachedPage.selectionSummaries : []);
          setData({ id: cached.contentId || '', page_id: pageId, url: normalized, title: cached.title || title, extracted_text: cachedPage.text, text_sha256: '', summary: cachedSummary ? { id: '', text: cachedSummary } : null, selection_summaries: cachedSelections, notes: cached.notes, highlights: cachedHighlights, conversations: cached.conversations });
          setSummary(cachedSummary); setSelectionSummaries(cachedSelections); setNotes(cached.notes); setHighlights(cachedHighlights);
          const lastConversation = cached.conversations[cached.conversations.length - 1];
          if (lastConversation) { setConversationId(lastConversation.id); setMessages(cached.chatHistories[lastConversation.id] || []); }

          await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: cachedHighlights }).catch(() => undefined);

          // If cache is fresh, render immediately with 0 network calls!
          if (!existing.stale) {
            setStatus('');
            return;
          }
          setStatus('Showing saved content while it refreshes…');
        }

        if (!session) {
          const guestData = await chrome.storage.local.get(guestPageKey(pageId));
          const guestPage = guestData[guestPageKey(pageId)] as { highlights?: Highlight[]; notes?: Note[] } | undefined;
          const guestHighlights = guestPage?.highlights || [];
          const guestNotes = guestPage?.notes || [];
          setData({ id: '', page_id: pageId, url: normalized, title, extracted_text: result.text, text_sha256: '', summary: null, selection_summaries: [], notes: guestNotes, highlights: guestHighlights, conversations: [] });
          setHighlights(guestHighlights); setNotes(guestNotes);
          await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: guestHighlights }).catch(() => undefined);
          setStatus(guestHighlights.length ? 'Highlights are saved in this extension on this device.' : 'Select text to highlight it. Sign in to sync webpage data to your account.');
          return;
        }

        // Only call backend if not already cached and fresh
        let saved: WebData;
        if (existing?.snapshot.contentId) {
          // Already registered in backend, fetch updates
          const response = await authenticatedFetch(apiBase, `/content/webpage/${pageId}`);
          if (response.ok) {
            saved = await response.json() as WebData;
          } else {
            const upsert = await authenticatedFetch(apiBase, '/content/webpage', { method: 'POST', body: JSON.stringify({ url: normalized, title, extracted_text: result.text.slice(0, 160000) }) });
            if (!upsert.ok) throw new Error((await upsert.json().catch(() => null) as { detail?: string } | null)?.detail || `Could not save this page (${upsert.status}).`);
            const stored = await upsert.json() as { page_id: string };
            const fullRes = await authenticatedFetch(apiBase, `/content/webpage/${stored.page_id}`);
            if (!fullRes.ok) throw new Error(`Could not load saved page data (${fullRes.status}).`);
            saved = await fullRes.json() as WebData;
          }
        } else {
          const upsert = await authenticatedFetch(apiBase, '/content/webpage', { method: 'POST', body: JSON.stringify({ url: normalized, title, extracted_text: result.text.slice(0, 160000) }) });
          if (!upsert.ok) throw new Error((await upsert.json().catch(() => null) as { detail?: string } | null)?.detail || `Could not save this page (${upsert.status}).`);
          const stored = await upsert.json() as { page_id: string };
          const response = await authenticatedFetch(apiBase, `/content/webpage/${stored.page_id}`);
          if (!response.ok) throw new Error(`Could not load saved page data (${response.status}).`);
          saved = await response.json() as WebData;
        }

        setData(saved); if (saved.summary?.text) setSummary(saved.summary.text); setSelectionSummaries(saved.selection_summaries); setNotes(saved.notes); setHighlights(saved.highlights);

        let chatHistories = existing?.snapshot.chatHistories || {};
        if (saved.conversations.length) {
          const last = saved.conversations[0]!;
          setConversationId(last.id);
          const existingMsgs = chatHistories[last.id];
          if (!existingMsgs || existingMsgs.length === 0) {
            const chatResponse = await authenticatedFetch(apiBase, `/chat/conversations/${last.id}`);
            if (chatResponse.ok) {
              const chat = await chatResponse.json() as { messages?: Message[] };
              const msgs = chat.messages || [];
              setMessages(msgs);
              chatHistories = { ...chatHistories, [last.id]: msgs };
            }
          } else {
            setMessages(existingMsgs);
          }
        } else { setConversationId(null); setMessages([]); }

        const snapshot: CachedVideoSnapshot = {
          videoId: saved.page_id, contentId: saved.id, title: saved.title, transcript: [],
          summaries: saved.summary ? { ...(existing?.snapshot.summaries || {}), [summaryKey(outputLanguage, summaryType)]: { text: saved.summary.text, savedAt: Date.now() } } : (existing?.snapshot.summaries || {}),
          notes: saved.notes.map((note) => ({ id: note.id, body: note.body, start_seconds: null, source_text: note.source_text, created_at: note.created_at })),
          highlights: saved.highlights.map((item) => ({ id: item.id, selected_text: item.selected_text, start_seconds: null, color: item.color, anchor_data: item.anchor_data })),
          conversations: saved.conversations, chatHistories, suggestions: {},
          webpage: { url: saved.url, pageId: saved.page_id, text: saved.extracted_text, summary: saved.summary?.text || '', summaryLanguage: outputLanguage, summaryType, selectionSummaries: saved.selection_summaries, selectionSummariesByLanguage: { ...(existing?.snapshot.webpage?.selectionSummariesByLanguage || {}), [outputLanguage]: saved.selection_summaries } },
          updatedAt: Date.now(), lastAccessedAt: Date.now(),
        };
        await writeCachedVideo(session.user.id, snapshot);
        await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: saved.highlights });
        setStatus('');
      } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not read this webpage.'); }
      finally { setBusy(false); }
    };

    const task = execute();
    inFlightRef.current = task;
    try {
      await task;
    } finally {
      inFlightRef.current = null;
    }
  }, [page.url, page.title, pageUrl, session, apiBase, outputLanguage, summaryType, data?.id]);

  const activateRef = useRef(activate);
  activateRef.current = activate;

  useEffect(() => {
    let cancelled = false;
    try {
      const originPattern = `${new URL(page.url).origin}/*`;
      void chrome.permissions.contains({ origins: [originPattern] }).then((granted) => {
        if (granted && !cancelled) void activateRef.current();
      });
    } catch { /* Invalid and browser-internal URLs stay in the unavailable state. */ }
    return () => { cancelled = true; };
  }, [page.url]);

  useEffect(() => {
    const applySelectionAction = (message: { url?: string; action?: string; selectedText?: string; anchorData?: Anchor; color?: Highlight['color']; actionId?: string }) => {
      if (message.actionId && processedActionIds.current.has(message.actionId)) return;
      if (typeof message.selectedText === 'string') {
        if (!data?.id) {
          setDeferredAction(message);
          setSelectedText(message.selectedText);
          if (message.action === 'summary') setTab('Summary');
          if (message.action === 'note') setTab('Notes');
          if (message.action === 'chat') { setTab('Chat'); setChatPrompt('Explain this in detail'); }
          return;
        }
        if (message.actionId) processedActionIds.current.add(message.actionId);
        setSelectedText(message.selectedText); setAnchor(message.anchorData || null);
        if (message.action === 'summary') { void summarizeSelection(message.selectedText); }
        else if (message.action === 'note') { setNoteSource(message.selectedText); setNoteBody(''); setNoteMode('ai'); setNoteComposer(true); setTab('Notes'); }
        else if (message.action === 'chat') { setChatPrompt(''); setTab('Chat'); }
        else if (message.action === 'highlight' && message.color) void saveHighlight(message.selectedText, message.color, message.anchorData || null);
      }
    };
    const onMessage = (message: { type?: string; action?: string; selectedText?: string; anchorData?: Anchor; color?: Highlight['color']; actionId?: string; url?: string }) => {
      if (message?.type === 'NOETIX_WEBPAGE_ACTION') applySelectionAction(message);
      if (message?.type === 'NOETIX_PAGE_ACTIVATED' && message.url && new URL(message.url).origin === new URL(pageUrl).origin) void activate();
      if (message?.type === 'NOETIX_PAGE_PERMISSION_DENIED' && message.url && new URL(message.url).origin === new URL(pageUrl).origin) { setPermissionDenied(true); setStatus('Site access was not granted. Click the Noetix toolbar button to try again.'); }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes.pendingWebSelection?.newValue) {
        const pending = changes.pendingWebSelection.newValue as Parameters<typeof applySelectionAction>[0] & { url?: string };
        if (pending.url === pageUrl) { applySelectionAction(pending); void chrome.storage.session.remove('pendingWebSelection'); }
      }
    };
    chrome.storage.onChanged.addListener(onStorageChanged);
    void chrome.storage.session.get('pendingWebSelection').then((stored) => {
      const pending = stored.pendingWebSelection as (Parameters<typeof applySelectionAction>[0] & { actionId?: string }) | undefined;
      if (pending?.url === pageUrl) { applySelectionAction(pending); void chrome.storage.session.remove('pendingWebSelection'); }
    });
    return () => { chrome.runtime.onMessage.removeListener(onMessage); chrome.storage.onChanged.removeListener(onStorageChanged); };
  }, [data, session, anchor, selectedText, conversationId, pageUrl]);

  async function refreshPage() {
    if (!session || !data) return null;
    const response = await authenticatedFetch(apiBase, `/content/webpage/${data.page_id}`);
    if (!response.ok) throw new Error('Could not refresh this page.');
    const saved = await response.json() as WebData; setData(saved); if (saved.summary?.text) setSummary(saved.summary.text); setSelectionSummaries(saved.selection_summaries); setNotes(saved.notes); setHighlights(saved.highlights);
    const cached = await readCachedVideo(session.user.id, saved.page_id);
    const snapshot = cached?.snapshot;
    if (snapshot) await writeCachedVideo(session.user.id, { ...snapshot, contentId: saved.id, title: saved.title, notes: saved.notes.map((note) => ({ id: note.id, body: note.body, start_seconds: null, source_text: note.source_text, created_at: note.created_at })), highlights: saved.highlights.map((item) => ({ id: item.id, selected_text: item.selected_text, color: item.color, start_seconds: null, anchor_data: item.anchor_data })), conversations: saved.conversations, summaries: saved.summary ? { ...snapshot.summaries, [summaryKey(outputLanguage, summaryType)]: { text: saved.summary.text, savedAt: Date.now() } } : snapshot.summaries, webpage: { url: saved.url, pageId: saved.page_id, text: saved.extracted_text, summary: saved.summary?.text || '', summaryLanguage: outputLanguage, summaryType, selectionSummaries: saved.selection_summaries, selectionSummariesByLanguage: { ...(snapshot.webpage?.selectionSummariesByLanguage || {}), [outputLanguage]: saved.selection_summaries } } });
    return saved;
  }

  async function runSummary(selection?: string, force = false) {
    if (!data?.id || !session) { setStatus('Sign in before creating a webpage summary.'); return; }
    setSummaryBusy(true);
    if (selection) setSelectionSummaries((rows) => [...rows.filter((row) => row.selected_text !== selection), { id: `pending-${Date.now()}`, selected_text: selection, text: '' }]);
    else setSummaryDraft('');
    let result = '';
    try {
      const response = await authenticatedFetch(apiBase, '/summaries/webpage/stream', { method: 'POST', body: JSON.stringify({ content_id: data.id, selection_text: selection || null, summary_type: summaryType, force_regenerate: force }) });
      result = await readSse(response, (delta) => selection ? setSelectionSummaries((rows) => rows.map((row) => row.id.startsWith('pending-') && row.selected_text === selection ? { ...row, text: row.text + delta } : row)) : setSummaryDraft((current) => current + delta));
      if (selection) setSelectionSummaries((rows) => rows.map((row) => row.id.startsWith('pending-') && row.selected_text === selection ? { ...row, id: `saved-${Date.now()}`, text: result } : row));
      else { setSummary(result); setSummaryDraft(''); }
      await refreshPage();
    } catch (error) { setSummaryDraft(''); setStatus(error instanceof Error ? error.message : 'Could not summarize this text.'); }
    finally { setSummaryBusy(false); }
  }
  const summarizeSelection = (selection: string) => { setTab('Summary'); void runSummary(selection); };
  const removeSelectionSummary = (id: string) => { setSelectionSummaries((rows) => rows.filter((item) => item.id !== id)); };

  async function saveHighlight(text: string, color: Highlight['color'], anchorData: Anchor | null) {
    if (!data) { setStatus('Open this page in Noetix before saving a highlight.'); return; }
    const existingHighlight = highlights.find((item) => item.selected_text === text && JSON.stringify(item.anchor_data || null) === JSON.stringify(anchorData));
    if (existingHighlight) {
      if (existingHighlight.color === color) { setStatus('This passage is already highlighted.'); return; }
      if (!session || !data.id) {
        const nextHighlights = highlights.map((item) => item.id === existingHighlight.id ? { ...item, color } : item);
        const stored = await chrome.storage.local.get(guestPageKey(data.page_id));
        const prior = stored[guestPageKey(data.page_id)] as { notes?: Note[] } | undefined;
        await chrome.storage.local.set({ [guestPageKey(data.page_id)]: { url: data.url, title: data.title, highlights: nextHighlights, notes: prior?.notes || notes } });
        setHighlights(nextHighlights);
        const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (activeTabs[0]?.id !== undefined) await chrome.tabs.sendMessage(activeTabs[0].id, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: nextHighlights }).catch(() => undefined);
        return;
      }
      const update = await authenticatedFetch(apiBase, `/content/${data.id}/highlights`, { method: 'POST', body: JSON.stringify({ selected_text: text, color, anchor_data: anchorData }) });
      if (!update.ok) throw new Error('Could not update this highlight color.');
      const saved = await refreshPage();
      const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (activeTabs[0]?.id !== undefined && saved) await chrome.tabs.sendMessage(activeTabs[0].id, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: saved.highlights }).catch(() => undefined);
      return;
    }
    if (!session || !data.id) {
      const guestHighlight: Highlight = { id: `local-${Date.now()}-${Math.random().toString(36).slice(2)}`, selected_text: text, color, anchor_data: anchorData };
      const nextHighlights = [...highlights, guestHighlight];
      const stored = await chrome.storage.local.get(guestPageKey(data.page_id));
      const prior = stored[guestPageKey(data.page_id)] as { notes?: Note[] } | undefined;
      await chrome.storage.local.set({ [guestPageKey(data.page_id)]: { url: data.url, title: data.title, highlights: nextHighlights, notes: prior?.notes || notes } });
      setHighlights(nextHighlights); setStatus('Highlight saved in this extension on this device.');
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs[0]?.id !== undefined) await chrome.tabs.sendMessage(tabs[0].id, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: nextHighlights }).catch(() => undefined);
      return;
    }
    try {
      const response = await authenticatedFetch(apiBase, `/content/${data.id}/highlights`, { method: 'POST', body: JSON.stringify({ selected_text: text, color, anchor_data: anchorData }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as { detail?: string } | null)?.detail || 'Could not save highlight.');
      const saved = await refreshPage();
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs[0]?.id !== undefined && saved) await chrome.tabs.sendMessage(tabs[0].id, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: saved.highlights }).catch(() => undefined);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save highlight.'); }
  }

  async function deleteHighlight(id: string) {
    if (!session && data) {
      const nextHighlights = highlights.filter((item) => item.id !== id);
      const stored = await chrome.storage.local.get(guestPageKey(data.page_id));
      const prior = stored[guestPageKey(data.page_id)] as { notes?: Note[] } | undefined;
      await chrome.storage.local.set({ [guestPageKey(data.page_id)]: { url: data.url, title: data.title, highlights: nextHighlights, notes: prior?.notes || notes } });
      setHighlights(nextHighlights);
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs[0]?.id !== undefined) await chrome.tabs.sendMessage(tabs[0].id, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights: nextHighlights }).catch(() => undefined);
      setStatus('Highlight removed.');
      return;
    }
    try { const response = await authenticatedFetch(apiBase, `/content/highlights/${id}`, { method: 'DELETE' }); if (!response.ok) throw new Error('Could not remove highlight.'); await refreshPage(); } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not remove highlight.'); }
  }

  async function saveNote() {
    if (!data || !noteBody.trim()) return;
    if (!session || !data.id) {
      const note: Note = { id: `local-${Date.now()}-${Math.random().toString(36).slice(2)}`, body: noteBody.trim(), source_text: noteSource || null, created_at: new Date().toISOString() };
      const current = await chrome.storage.local.get(guestPageKey(data.page_id));
      const guestPage = current[guestPageKey(data.page_id)] as { highlights?: Highlight[]; notes?: Note[] } | undefined;
      const nextNotes = [...(guestPage?.notes || notes), note];
      await chrome.storage.local.set({ [guestPageKey(data.page_id)]: { url: data.url, title: data.title, highlights: guestPage?.highlights || highlights, notes: nextNotes } });
      setNotes(nextNotes); setNoteBody(''); setNoteSource(''); setNoteComposer(false); setStatus('Note saved in this extension on this device.');
      return;
    }
    setBusy(true);
    try {
      const response = await authenticatedFetch(apiBase, `/content/${data.id}/notes`, { method: 'POST', body: JSON.stringify({ body: noteBody.trim(), source_text: noteSource || null }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as { detail?: string } | null)?.detail || 'Could not save note.');
      setNoteBody(''); setNoteSource(''); setNoteComposer(false); await refreshPage();
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save note.'); }
    finally { setBusy(false); }
  }

  async function draftNoteWithAi() {
    if (!session || !data?.id) { setStatus('Sign in to draft a note with AI.'); return; }
    setNoteDraftBusy(true); setStatus('');
    try {
      const response = await authenticatedFetch(apiBase, '/content/webpage-note-draft', { method: 'POST', body: JSON.stringify({ content_id: data.id, selected_text: noteSource || null, instruction: noteInstruction }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null) as { detail?: string } | null)?.detail || 'Could not draft this note.');
      const result = await response.json() as { body: string; source_text: string };
      setNoteBody(result.body); setNoteSource(result.source_text); setStatus('AI draft ready. Edit it before saving if you like.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not draft this note.'); }
    finally { setNoteDraftBusy(false); }
  }

  async function sendChat(body = chatPrompt) {
    if (!session || !data?.id || !body.trim() || chatBusy) return;
    const question = selectedText ? `Selected passage:\n> ${selectedText}\n\nQuestion: ${body.trim()}` : body.trim();
    const visibleQuestion = selectedText ? `“${selectedText}”\n\n${body.trim()}` : body.trim();
    setMessages((rows) => [...rows, { role: 'user', body: visibleQuestion }]); setChatPrompt(''); setChatBusy(true);
    let answer = ''; let resolvedId = conversationId;
    try {
      const response = await authenticatedFetch(apiBase, `/chat/${data.id}/messages`, { method: 'POST', body: JSON.stringify({ conversation_id: conversationId, body: question }) });
      answer = await readSse(response, (delta) => setMessages((rows) => rows[rows.length - 1]?.role === 'assistant' ? [...rows.slice(0, -1), { role: 'assistant', body: rows[rows.length - 1]!.body + delta }] : [...rows, { role: 'assistant', body: delta }]), (id) => { if (id) resolvedId = id; });
      setConversationId(resolvedId);
      if (session) {
        const cached = await readCachedVideo(session.user.id, data.page_id);
        const snapshot = cached?.snapshot;
        if (snapshot && resolvedId) await writeCachedVideo(session.user.id, { ...snapshot, chatHistories: { ...snapshot.chatHistories, [resolvedId]: [...(snapshot.chatHistories[resolvedId] || []), { role: 'user', body: question }, { role: 'assistant', body: answer }] }, conversations: [...snapshot.conversations.filter((item) => item.id !== resolvedId), { id: resolvedId, title: question.slice(0, 120) }] });
      }
      if (!answer) setStatus('The assistant returned an empty response.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Chat is temporarily unavailable.'); }
    finally { setChatBusy(false); setSelectedText(''); }
  }

  useEffect(() => {
    if (!data?.id || !deferredAction || !deferredAction.selectedText) return;
    const action = deferredAction;
    const text = action.selectedText;
    if (!text) return;
    setDeferredAction(null);
    if (action.actionId && processedActionIds.current.has(action.actionId)) return;
    if (action.actionId) processedActionIds.current.add(action.actionId);
    setSelectedText(text); setAnchor(action.anchorData || null);
    if (action.action === 'summary') void summarizeSelection(text);
    else if (action.action === 'note') { setNoteSource(text); setNoteBody(''); setNoteMode('ai'); setNoteComposer(true); setTab('Notes'); }
    else if (action.action === 'chat') { setChatPrompt(''); setTab('Chat'); }
    else if (action.action === 'highlight' && action.color) void saveHighlight(text, action.color, action.anchorData || null);
  }, [data?.id, deferredAction]);

  const Icon = ICON[tab];
  return <main className="shell webpage-shell">
    <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><button className="icon-button" title={session ? 'Settings' : 'Sign in'} onClick={() => { if (session) setSettingsOpen(true); else { const login = new URL('/login', `${webBase}/`); login.searchParams.set('handoff', '1'); void chrome.tabs.create({ url: login.toString() }); } }}><Settings2 size={17}/></button><button className="profile-button" title={session ? `Account: ${session.user.email || 'Noetix'}` : 'Sign in to save webpage data'} onClick={() => { if (session) setSettingsOpen(true); else { const login = new URL('/login', `${webBase}/`); login.searchParams.set('handoff', '1'); void chrome.tabs.create({ url: login.toString() }); } }}>{session?.user.email?.[0]?.toUpperCase() || <LockKeyhole size={15}/>}</button></div></header>
    <section className="webpage-heading"><span className="webpage-domain">{new URL(page.url).hostname.replace(/^www\./, '')}</span><h1>{data?.title || page.title}</h1><p>{status || 'Select text on this page to highlight it, summarize it, take a note, or ask Noetix.'}</p>{!enabled && busy && <span className="webpage-connect-state"><i className="button-spinner"/> Preparing this page…</span>}</section>
    {enabled && <nav className="tabs webpage-tabs" aria-label="Webpage workspace">{TABS.map((item) => { const ItemIcon = ICON[item]; return <button key={item} className={tab === item ? 'tab active' : 'tab'} onClick={() => setTab(item)}><ItemIcon size={14}/>{item}</button>; })}</nav>}
    {permissionDenied && <div className="status-card"><span className="status-dot"/>Grant site access in Chrome’s extension settings, then try again.</div>}
    {enabled && <section ref={webpageScrollRef} className="content-view webpage-content">
      {tab === 'Summary' && <div className="webpage-workspace">
        {!(summary || summaryDraft) && (
          <div className="summary-empty-state">
            <div className="summary-heading">
              <div>
                <div className="eyebrow">PAGE INSIGHTS</div>
                <h2>Summary</h2>
              </div>
            </div>
            <p className="summary-intro">Create an AI summary of this page when you’re ready.</p>
            <button className="primary-action" onClick={() => void runSummary(undefined, false)} disabled={!data?.id || summaryBusy}>
              {summaryBusy ? <><span className="button-spinner"/>Summarizing…</> : <><WandSparkles size={14}/>Summarize page</>}
            </button>
          </div>
        )}

        {(summary || summaryDraft) && (
          <SummaryResponseCard
            type="page"
            text={summary || summaryDraft}
            isStreaming={summaryBusy && !selectionSummaries.some((row) => row.id.startsWith('pending-'))}
            onRegenerate={() => void runSummary(undefined, true)}
          />
        )}

        {selectionSummaries.map((item) => (
          <SummaryResponseCard
            key={item.id}
            type="selection"
            selectedText={item.selected_text}
            text={item.text}
            isStreaming={item.id.startsWith('pending-') || (!item.text && summaryBusy)}
            onDelete={() => removeSelectionSummary(item.id)}
          />
        ))}
      </div>}
      {tab === 'Highlights' && <div className="webpage-workspace"><div className="summary-heading"><div><div className="eyebrow">SAVED PASSAGES</div><h2>Highlights <small>{highlights.length}</small></h2></div></div>{highlights.length ? highlights.map((item) => <article className={`webpage-card highlight-card ${item.color}`} key={item.id}><span className="webpage-highlight-quote">“{item.selected_text}”</span><button title="Remove highlight" onClick={() => void deleteHighlight(item.id)}><Trash2 size={14}/></button></article>) : <div className="empty"><Highlighter size={22}/><h2>No highlights yet</h2><p>Select a passage on the webpage and choose a highlight color.</p></div>}</div>}
      {tab === 'Notes' && <div className="webpage-workspace"><div className="summary-heading"><div><div className="eyebrow">YOUR THOUGHTS</div><h2>Notes</h2></div><button className="note-secondary-action" onClick={() => { setNoteSource(''); setNoteBody(''); setNoteInstruction(''); setNoteMode('manual'); setNoteComposer(true); }}><StickyNote size={13}/>New note</button></div>{noteComposer && <section className="webpage-card note-composer"><div className="note-mode-switch"><button type="button" className={noteMode === 'ai' ? 'active' : ''} onClick={() => setNoteMode('ai')}><WandSparkles size={13}/>Draft with AI</button><button type="button" className={noteMode === 'manual' ? 'active' : ''} onClick={() => setNoteMode('manual')}>Write manually</button></div>{noteMode === 'ai' && <label>Optional instruction<textarea className="note-instruction" value={noteInstruction} onChange={(event) => setNoteInstruction(event.target.value)} placeholder="What should the note focus on?" maxLength={2000}/></label>}{noteSource && <blockquote>“{noteSource}”</blockquote>}<label>Your note<textarea value={noteBody} onChange={(event) => setNoteBody(event.target.value)} placeholder={noteMode === 'ai' ? 'Draft a note or edit it here…' : 'Write a note about this passage…'} autoFocus/></label><div><button className="note-secondary-action" onClick={() => setNoteComposer(false)}>Cancel</button>{noteMode === 'ai' && <button className="note-secondary-action" onClick={() => void draftNoteWithAi()} disabled={noteDraftBusy || !session || !data?.id}>{noteDraftBusy ? 'Drafting…' : 'Draft with AI'}</button>}<button className="primary-action" onClick={() => void saveNote()} disabled={!noteBody.trim() || busy}>{busy ? 'Saving…' : 'Save note'}</button></div></section>}{notes.length ? [...notes].reverse().map((note) => <article className="webpage-card" key={note.id}><p>{note.body}</p>{note.source_text && <blockquote>{note.source_text}</blockquote>}</article>) : !noteComposer && <div className="empty"><StickyNote size={22}/><h2>No notes yet</h2><p>Select text to attach it to a note or create a note here.</p></div>}</div>}
      {tab === 'Chat' && <div className="webpage-workspace webpage-chat webpage-chat-workspace">
        <div className="chat-history-scroll">
          {!messages.length && <div className="chat-welcome">
            <div className="chat-welcome-icon"><MessageCircle size={22}/></div>
            <span className="chat-kicker">ASK ABOUT THIS PAGE</span>
            <h2>What would you like to understand?</h2>
            <p>Selected text will be included as context with your question.</p>
            {selectedText && <blockquote>{selectedText}</blockquote>}
          </div>}
          {messages.map((message, index) => (
            <ChatMessageRow
              key={`${index}-${message.role}`}
              message={message}
              session={session}
            />
          ))}
          {chatBusy && messages[messages.length - 1]?.role !== 'assistant' && (
            <ChatThinkingRow />
          )}
          <div ref={chatBottomRef} />
        </div>

        {selectedText && (
          <div className="chat-attached-context">
            <div className="chat-attached-label">
              <Quote size={10} />
              <span>CONTEXT</span>
            </div>
            <span className="chat-attached-text" title={selectedText}>“{selectedText}”</span>
            <button
              type="button"
              className="chat-attached-clear"
              title="Remove context"
              onClick={() => setSelectedText('')}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {selectedText && (
          <button
            type="button"
            className="webpage-quick-prompt"
            onClick={() => void sendChat('Explain this in detail')}
            disabled={chatBusy || !data?.id}
          >
            <span className="webpage-quick-prompt-icon"><WandSparkles size={14}/></span>
            <span><strong>Explain this in detail</strong><small>Ask Noetix about the selected passage</small></span>
            <ArrowRight size={14}/>
          </button>
        )}

        <form
          className="webpage-chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            void sendChat();
          }}
        >
          <span className="chat-input-sparkle"><Sparkles size={14}/></span>
          <input
            aria-label="Ask about this webpage"
            placeholder={selectedText ? 'Ask about the selected passage…' : 'Ask a question about this page…'}
            value={chatPrompt}
            onChange={(event) => setChatPrompt(event.target.value)}
            disabled={chatBusy || !data?.id}
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={chatBusy || !chatPrompt.trim()}
          >
            <Send size={13}/>
          </button>
        </form>
        <p className="chat-helper">Answers are grounded in this page’s content.</p>
      </div>}
    </section>}
    {enabled && <footer className="footer webpage-footer"><span>{session ? 'Private to your account' : 'Sign in to save webpage data'}</span><span>{data?.extracted_text ? `${data.extracted_text.length.toLocaleString()} characters` : ''}</span></footer>}
    {settingsOpen && session && <AccountSettings apiBase={apiBase} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => { if (data) void refreshPage(); }}/ >}
  </main>;
}
