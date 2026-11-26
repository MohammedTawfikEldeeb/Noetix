import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, FileText, FolderOpen, LockKeyhole, MessageCircle, Plus, RefreshCw, Send, Settings2, Sparkles, StickyNote, WandSparkles, X } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { openSignIn } from '../../auth/services/web-app';
import { signInRequiredError } from '../../auth/guest/guest-limits';
import { streamGuestChat, streamGuestWebpageSummary } from '../../auth/guest/guest.api';
import { ChatMessageRow, ChatThinkingRow } from '../../chat/components/ChatMessage';
import { ChatStarterList, PAGE_STARTERS } from '../../chat/components/ChatStarters';
import { AskAnything } from '../../chat/components/AskAnything';
import * as chatApi from '../../chat/services/chat.api';
import type { ChatMessageItem } from '../../chat/types/chat.types';
import * as notesApi from '../../notes/services/notes.api';
import type { Note } from '../../notes/types/note.types';
import { NoteCard } from '../../notes/components/NoteCard';
import { SummaryResponseCard } from '../../summaries/components/SummaryResponse';
import { SummaryLanguageNotice } from '../../summaries/components/SummaryLanguageNotice';
import { UpgradeNotice } from '../../models/components/UpgradeNotice';
import { UpgradeDialog } from '../../models/components/UpgradeDialog';
import { ModelChip } from '../../models/components/ModelChip';
import { SourceHeader } from '../../../shared/components/SourceHeader';
import { StartState } from '../../../shared/components/StartState';
import { PageJumpContext } from '../../../shared/components/PageCitation';
import { errorMessage } from '../../../shared/utils/guards';
import { getActiveTabId } from '../../../shared/utils/tabs';
import { canonicalUrl, pdfFileName } from '../../../shared/utils/url';
import brandWordmark from '../../../../../assets/fullword_notix_withoutbackground.png';
import { hasPdfAccess, PdfAccessError, requestPdfAccess } from '../services/pdf-access';
import type { ExtractedPdf } from '../services/pdf-extract';
import { getPdf, savePdf, streamPdfSummary, type PdfContent } from '../services/pdf.api';
import { GUEST_MAX_CHARS, isSmallPdf, pagedText, urlAtPage } from '../utils/pdf-text';

type Tab = 'Summary' | 'Notes' | 'Chat';
const TABS: Tab[] = ['Summary', 'Notes', 'Chat'];
const ICON = { Summary: FileText, Notes: StickyNote, Chat: MessageCircle };
const INDEX_POLL_MS = 3_000;

type Access = 'checking' | 'needed' | 'file-setting' | 'granted';

/**
 * The side panel for a PDF tab, on the web or opened from this computer.
 *
 * The panel reads the file itself with pdf.js (Chrome's PDF viewer exposes no page text).
 * A small PDF works exactly like a webpage. A large one is also indexed on the server, so
 * chat retrieves the passages a question needs, and answers cite pages that open the
 * viewer at that page. Highlights are not offered: the viewer has no DOM to mark.
 */
export function PdfPanel({ page, session, apiBase, outputLanguage, summaryType }: {
  page: { url: string; title: string };
  session: Session | null;
  apiBase: string;
  outputLanguage: string;
  summaryType: string;
}) {
  const [tab, setTab] = useState<Tab>('Summary');
  const [access, setAccess] = useState<Access>('checking');
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [status, setStatus] = useState('');
  const [aiError, setAiError] = useState<unknown>(null);
  const [local, setLocal] = useState<ExtractedPdf | null>(null);
  const [data, setData] = useState<PdfContent | null>(null);
  const [summary, setSummary] = useState('');
  const [summaryLanguage, setSummaryLanguage] = useState(outputLanguage);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [summaryStage, setSummaryStage] = useState('');
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [noteComposer, setNoteComposer] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [noteInstruction, setNoteInstruction] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatPrompt, setChatPrompt] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const loadedConversationId = useRef<string | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);

  const isLocalFile = page.url.startsWith('file:');
  const viewerUrl = (() => { try { const url = new URL(page.url); url.hash = ''; return url.toString(); } catch { return page.url; } })();
  const title = data?.title || local?.title || page.title || pdfFileName(page.url);
  const pageCount = data?.page_count || local?.pages.length || 0;
  const small = data ? data.size_class === 'small' : local ? isSmallPdf(local.pages) : true;
  const ready = Boolean(local) && (session ? Boolean(data?.id) : true);
  const guestTooLarge = !session && Boolean(local) && !small;

  function applySaved(saved: PdfContent) {
    setData(saved);
    if (saved.summary?.text) {
      setSummary(saved.summary.text);
      setSummaryLanguage(saved.summary.output_language ?? 'auto');
    }
    setNotes(saved.notes);
    const latest = saved.conversations[0];
    setConversationId(latest?.id ?? null);
    if (!latest) setMessages([]);
  }

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setStatus(''); setAiError(null); setReading({ done: 0, total: 0 });
    try {
      // pdf.js is large: it loads only when a PDF is actually opened.
      const { extractPdf } = await import('../services/pdf-extract');
      const extracted = await extractPdf(page.url, (done, total) => setReading({ done, total }));
      setLocal(extracted);
      setReading(null);
      if (!session) return;
      setStatus('Saving to your library…');
      // Same bytes mean the same text, so a PDF already in the library is never re-uploaded.
      const saved = await getPdf(apiBase, extracted.fileSha256) ?? await savePdf(apiBase, {
        url: isLocalFile ? null : viewerUrl,
        fileName: pdfFileName(page.url),
        title: extracted.title || page.title || pdfFileName(page.url),
        fileSha256: extracted.fileSha256,
        pages: extracted.pages,
        outline: extracted.outline,
      });
      applySaved(saved);
      setStatus('');
    } catch (error) {
      setReading(null);
      if (error instanceof PdfAccessError) setAccess(error.kind === 'file' ? 'file-setting' : 'needed');
      setStatus(errorMessage(error, 'Could not read this PDF.'));
    } finally {
      loadingRef.current = false;
    }
  }, [page.url, page.title, session?.user.id, apiBase, isLocalFile, viewerUrl]);

  // Access first: site permission for a web PDF, file access for a local one.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (isLocalFile && !(await chrome.extension.isAllowedFileSchemeAccess())) {
        if (!cancelled) setAccess('file-setting');
        return;
      }
      const granted = await hasPdfAccess(page.url).catch(() => false);
      if (cancelled) return;
      setAccess(granted ? 'granted' : 'needed');
      if (granted) void load();
    })();
    return () => { cancelled = true; };
  }, [page.url, session?.user.id]);

  // The toolbar button can grant access too; the background reports it.
  useEffect(() => {
    const onMessage = (message: { type?: string; url?: string }) => {
      if (message?.type !== 'NOETIX_PAGE_ACTIVATED' || !message.url) return;
      try { if (canonicalUrl(message.url) !== canonicalUrl(page.url)) return; } catch { return; }
      setAccess('granted');
      void load();
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [page.url, load]);

  // While the server embeds a large PDF, check back until it is ready for deep Q&A.
  useEffect(() => {
    if (!session || !data?.pdf_id || data.index_status !== 'indexing') return;
    const pdfId = data.pdf_id;
    const timer = setInterval(() => {
      void getPdf(apiBase, pdfId).then((fresh) => {
        if (fresh) setData((current) => (current && current.pdf_id === pdfId ? { ...current, index_status: fresh.index_status } : current));
      }).catch(() => undefined);
    }, INDEX_POLL_MS);
    return () => clearInterval(timer);
  }, [session?.user.id, data?.pdf_id, data?.index_status, apiBase]);

  useEffect(() => {
    if (tab !== 'Chat' || !session || !conversationId || chatBusy || loadedConversationId.current === conversationId) return;
    const requestedId = conversationId;
    loadedConversationId.current = requestedId;
    void chatApi.getConversationMessages(apiBase, requestedId).then((history) => {
      if (loadedConversationId.current === requestedId) setMessages(history);
    }).catch((error: unknown) => {
      if (loadedConversationId.current === requestedId) loadedConversationId.current = null;
      setStatus(errorMessage(error, 'Could not load this conversation.'));
    });
  }, [tab, conversationId, chatBusy, session?.user.id, apiBase]);

  useEffect(() => {
    if (tab === 'Chat') chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, chatBusy, tab]);

  async function grantAccess() {
    const granted = await requestPdfAccess(page.url).catch(() => false);
    if (!granted) { setStatus('Access was not granted.'); return; }
    if (isLocalFile && !(await chrome.extension.isAllowedFileSchemeAccess())) { setAccess('file-setting'); return; }
    setAccess('granted');
    void load();
  }

  const jumpToPage = useCallback((pageNumber: number) => {
    void getActiveTabId().then((tabId) => {
      if (tabId !== undefined) void chrome.tabs.update(tabId, { url: urlAtPage(viewerUrl, pageNumber) });
    });
  }, [viewerUrl]);

  async function runSummary(force = false) {
    if (!local) return;
    setAiError(null); setSummaryStage(''); setSummaryDraft('');
    if (!session) {
      if (force) { setAiError(signInRequiredError('Sign in to regenerate summaries; it’s free.')); return; }
      if (!small) { setAiError(signInRequiredError('Sign in to summarize long PDFs; it’s free.')); return; }
    }
    setSummaryBusy(true);
    try {
      const onDelta = (delta: string) => { setSummaryStage(''); setSummaryDraft((current) => current + delta); };
      const result = session && data
        ? await streamPdfSummary(apiBase, { contentId: data.id, summaryType, forceRegenerate: force, userId: session.user.id }, { onDelta, onStage: setSummaryStage })
        : await streamGuestWebpageSummary(apiBase, { title, url: viewerUrl, text: pagedText(local.pages).slice(0, GUEST_MAX_CHARS), summaryType }, onDelta);
      setSummary(result); setSummaryLanguage(outputLanguage);
      if (data) setData({ ...data, summary: { id: data.summary?.id ?? `saved-${Date.now()}`, text: result, output_language: outputLanguage === 'auto' ? null : outputLanguage } });
    } catch (error) {
      setStatus(errorMessage(error, 'Could not summarize this PDF.')); setAiError(error);
    } finally {
      setSummaryBusy(false); setSummaryDraft(''); setSummaryStage('');
    }
  }

  async function sendChat(body = chatPrompt) {
    const question = body.trim();
    if (!local || !question || chatBusy || (session && !data?.id)) return;
    if (guestTooLarge) { setAiError(signInRequiredError('Sign in to chat with long PDFs; it’s free.')); return; }
    setMessages((rows) => [...rows, { role: 'user', body: question }]); setChatPrompt(''); setChatBusy(true); setAiError(null);
    const appendDelta = (delta: string) => setMessages((rows) => rows[rows.length - 1]?.role === 'assistant'
      ? [...rows.slice(0, -1), { role: 'assistant', body: rows[rows.length - 1]!.body + delta }]
      : [...rows, { role: 'assistant', body: delta }]);
    try {
      if (session && data) {
        const { conversationId: resolvedId } = await chatApi.sendChatMessage(apiBase, { contentId: data.id, conversationId, body: question, userId: session.user.id }, appendDelta);
        if (resolvedId) loadedConversationId.current = resolvedId;
        setConversationId(resolvedId);
      } else {
        await streamGuestChat(apiBase, { body: question, title, history: messages, pageText: pagedText(local.pages) }, appendDelta);
      }
    } catch (error) {
      setStatus(errorMessage(error, 'Chat is temporarily unavailable.')); setAiError(error);
    } finally { setChatBusy(false); }
  }

  function closeNoteComposer() { setNoteComposer(false); setEditingNoteId(null); setNoteBody(''); setNoteInstruction(''); }

  async function saveNote(bodyOverride?: string) {
    const body = (bodyOverride ?? noteBody).trim();
    if (!data?.id || !body) return;
    setNoteBusy(true);
    try {
      if (editingNoteId) {
        const updated = await notesApi.updateNote(apiBase, editingNoteId, body);
        setNotes((rows) => rows.map((note) => (note.id === editingNoteId ? { ...note, ...updated } : note)));
      } else {
        const created = await notesApi.createNote(apiBase, data.id, { body, source_text: null });
        setNotes((rows) => [...rows, { created_at: new Date().toISOString(), ...created }]);
      }
      closeNoteComposer();
    } catch (error) { setStatus(errorMessage(error, 'Could not save note.')); setAiError(error); }
    finally { setNoteBusy(false); }
  }

  async function draftNote() {
    if (!data?.id) return;
    setNoteBusy(true); setAiError(null);
    try {
      const draft = await notesApi.draftWebpageNote(apiBase, { contentId: data.id, instruction: noteInstruction.trim() });
      setNoteBusy(false);
      await saveNote(draft.body);
    } catch (error) { setStatus(errorMessage(error, 'Could not draft this note.')); setAiError(error); }
    finally { setNoteBusy(false); }
  }

  async function deleteNote(noteId: string) {
    const previous = notes;
    setNotes(notes.filter((note) => note.id !== noteId));
    try { await notesApi.deleteNote(apiBase, noteId); }
    catch (error) { setNotes(previous); setStatus(errorMessage(error, 'Could not delete note.')); }
  }

  const origin = isLocalFile ? 'PDF · this computer' : (() => { try { return `PDF · ${new URL(page.url).hostname.replace(/^www\./, '')}`; } catch { return 'PDF'; } })();
  const indexStatus = data && data.size_class === 'large' ? data.index_status : null;
  const statusLine = status
    || (reading ? (reading.total ? `Reading page ${reading.done} of ${reading.total}…` : 'Opening the PDF…') : '')
    || (pageCount ? `${pageCount.toLocaleString()} ${pageCount === 1 ? 'page' : 'pages'}` : '');

  return <PageJumpContext.Provider value={jumpToPage}>
    <main className="shell webpage-shell pdf-shell">
      <header className="topbar"><div className="brand-line"><span className="brand-wordmark"><img src={brandWordmark} alt="Noetix"/></span></div><div className="topbar-tools"><button className="icon-button" title={session ? 'Settings' : 'Sign in'} onClick={() => { if (session) setSettingsOpen(true); else void openSignIn(); }}><Settings2 size={17}/></button><button className="profile-button" title={session ? `Account: ${session.user.email || 'Noetix'}` : 'Sign in to save PDFs'} onClick={() => { if (session) setSettingsOpen(true); else void openSignIn(); }}>{session?.user.email?.[0]?.toUpperCase() || <LockKeyhole size={15}/>}</button></div></header>
      <SourceHeader origin={origin} title={title}>
        <p>{statusLine}</p>
        {indexStatus === 'indexing' && <span className="pdf-index-pill indexing"><i className="button-spinner"/>Indexing for deep Q&amp;A…</span>}
        {indexStatus === 'ready' && <span className="pdf-index-pill ready"><Check size={11}/>Ready for deep Q&amp;A</span>}
        {indexStatus === 'failed' && <span className="pdf-index-pill failed">Search index unavailable; chat uses keyword search</span>}
        <UpgradeNotice error={aiError} signedIn={Boolean(session)}/>
      </SourceHeader>

      {access === 'needed' && <section className="content-view webpage-content"><StartState title={<>Let Noetix <mark>read</mark> this PDF</>} action={<button type="button" className="primary-action" onClick={() => void grantAccess()}><Check size={13}/>Allow access</button>}>
        Noetix reads the PDF’s text to summarize it and answer questions about it.
      </StartState></section>}

      {access === 'file-setting' && <section className="content-view webpage-content"><StartState title={<>Open <mark>local PDFs</mark></>} action={<button type="button" className="primary-action" onClick={() => void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })}><FolderOpen size={13}/>Open extension settings</button>}>
        Chrome keeps files on this computer private by default. Turn on <strong>Allow access to file URLs</strong> for Noetix, then come back to this tab.
      </StartState></section>}

      {access === 'granted' && <>
        <nav className="tabs webpage-tabs" aria-label="PDF workspace">{TABS.map((item) => { const ItemIcon = ICON[item]; return <button key={item} className={tab === item ? 'tab active' : 'tab'} onClick={() => setTab(item)}><ItemIcon size={14}/>{item}</button>; })}</nav>
        <section className="content-view webpage-content">
          {tab === 'Summary' && <div className="webpage-workspace">
            {!local && !reading && status && <StartState title={<>We couldn’t <mark>read</mark> this PDF</>} action={<button type="button" className="primary-action" onClick={() => void load()}><RefreshCw size={13}/>Try again</button>}>{status}</StartState>}
            {local && !(summary || summaryDraft) && <StartState busy={summaryBusy} title={<>Get the <mark>point</mark> of this PDF</>} action={
              <button type="button" className="primary-action summary-empty-cta" onClick={() => void runSummary(false)} disabled={summaryBusy || !ready}>
                {summaryBusy ? <><span className="button-spinner"/>{summaryStage || 'Summarizing…'}</> : <><WandSparkles size={14}/>Summarize PDF</>}
              </button>}>
              {guestTooLarge ? 'Long PDFs need a free account.' : small ? 'An overview and the takeaways, from the document’s own text.' : 'Long documents are read section by section, with page references you can click.'}
            </StartState>}
            {summary && !summaryBusy && <SummaryLanguageNotice summaryLanguage={summaryLanguage} language={outputLanguage} onSummarize={() => void runSummary(false)}/>}
            {summaryBusy && summaryStage && summary && <p className="summary-language-stage" role="status">{summaryStage}</p>}
            {(summary || summaryDraft) && <SummaryResponseCard type="page" text={(summaryBusy && summaryDraft) || summary || summaryDraft} isStreaming={summaryBusy} onRegenerate={() => void runSummary(true)}/>}
            {!summaryBusy && Boolean(summary) && <AskAnything language={outputLanguage} sample={summary} onOpen={() => setTab('Chat')}/>}
          </div>}

          {tab === 'Notes' && <div className="webpage-workspace webpage-notes-workspace">
            {!session ? <StartState title={<>Keep notes on your <mark>PDFs</mark></>} action={<button type="button" className="primary-action" onClick={() => void openSignIn()}><LockKeyhole size={13}/>Sign in</button>}>Notes on PDFs are saved to your account.</StartState> : <>
              <div className="summary-heading"><h2>Notes {notes.length > 0 && <small>{notes.length}</small>}</h2>
                {!noteComposer && <button className="note-secondary-action" onClick={() => { closeNoteComposer(); setNoteComposer(true); }} disabled={!data?.id}><Plus size={13}/><span>New note</span></button>}
              </div>
              {noteComposer && <section className="note-composer note-composer-compact">
                <div className="note-composer-heading"><div><h2>{editingNoteId ? 'Edit note' : 'New note'}</h2></div><button type="button" className="note-icon-btn" onClick={closeNoteComposer} title="Close" aria-label="Close"><X size={13}/></button></div>
                {!editingNoteId && <div className="note-ai-row">
                  <input className="note-input" value={noteInstruction} onChange={(event) => setNoteInstruction(event.target.value)} placeholder="Optional: what should the note focus on?" maxLength={1000}/>
                  <button type="button" className="note-ai-button" onClick={() => void draftNote()} disabled={noteBusy}>{noteBusy ? <><span className="button-spinner"/>Drafting…</> : <><WandSparkles size={14}/>Draft with AI</>}</button>
                </div>}
                <label className="note-body-field"><span>Your note</span><textarea className="note-input" dir="auto" rows={3} value={noteBody} onChange={(event) => setNoteBody(event.target.value)} placeholder="Write your own note, or draft one with AI…" autoFocus/></label>
                <div className="note-save-row"><span>Press save when you’re done.</span><button type="button" className="primary-action" onClick={() => void saveNote()} disabled={!noteBody.trim() || noteBusy}><Check size={13}/>{editingNoteId ? 'Update note' : 'Save note'}</button></div>
              </section>}
              {notes.length > 0 ? <div className="notes-list">{[...notes].reverse().map((note, index) => <NoteCard key={note.id} note={note} quote={note.source_text} index={index} onEdit={() => { setEditingNoteId(note.id); setNoteBody(note.body); setNoteComposer(true); }} onDelete={() => void deleteNote(note.id)}/>)}</div>
                : !noteComposer && <StartState title={<>Write it in <mark>your words</mark></>}>Start a note, or let Noetix draft one from the document.</StartState>}
            </>}
          </div>}

          {tab === 'Chat' && <div className="webpage-workspace webpage-chat webpage-chat-workspace">
            <div className="chat-history-scroll">
              {!messages.length && <div className="chat-start">
                <h2>Don’t just read it.<br/>Question it.</h2>
                <ChatStarterList items={PAGE_STARTERS} disabled={chatBusy || !ready || guestTooLarge} onSelect={(prompt) => void sendChat(prompt)}/>
                <p className="chat-start-tip">{guestTooLarge ? 'Sign in to chat with long PDFs; it’s free.' : 'Answers cite pages; click one to jump there.'}</p>
              </div>}
              {messages.map((message, index) => <ChatMessageRow key={`${index}-${message.role}`} message={message} session={session}/>)}
              {chatBusy && messages[messages.length - 1]?.role !== 'assistant' && <ChatThinkingRow/>}
              <div ref={chatBottomRef}/>
            </div>
            <form className="webpage-chat-form" onSubmit={(event) => { event.preventDefault(); void sendChat(); }}>
              <span className="chat-input-sparkle"><Sparkles size={14}/></span>
              <input aria-label="Ask about this PDF" placeholder="Ask a question about this PDF…" value={chatPrompt} onChange={(event) => setChatPrompt(event.target.value)} disabled={chatBusy || !ready}/>
              <button type="submit" aria-label="Send message" disabled={chatBusy || !chatPrompt.trim()}><Send size={13}/></button>
            </form>
          </div>}
        </section>
      </>}
      <UpgradeDialog error={aiError}/>
      <ModelChip apiBase={apiBase} userId={session?.user.id}/>
      {settingsOpen && session && <AccountSettings apiBase={apiBase} userId={session.user.id} initialOutputLanguage={outputLanguage} onClose={() => setSettingsOpen(false)} onOutputLanguageChange={() => { if (data) void getPdf(apiBase, data.pdf_id).then((fresh) => { if (fresh) { setSummary(fresh.summary?.text ?? ''); applySaved(fresh); } }); }}/>}
    </main>
  </PageJumpContext.Provider>;
}
