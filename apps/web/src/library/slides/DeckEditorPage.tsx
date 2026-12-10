import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, Copy, FileDown, Play, Redo2, Replace, Sparkles, Trash2, Undo2, X,
} from 'lucide-react';
import {
  BRAND_MAX, THEMES, THEME_INFO, deckFileName, deckPdfBlob, deckPptxBlob, findInDeck, isMultilineField, textFields,
  type Deck, type ThemeId,
} from '@noetix/slides';
import { ExportDeckDialog } from './ExportDeckDialog';
import { editorReducer, initialEditorState } from './deck-reducer';
import { getDeck, itemPath, rewriteSlide, sourceLink, type SavedDeck } from './decks.api';
import { SlideFrame, heightFor, useSize } from './SlideFrame';
import { SlideStage } from './SlideStage';
import { useDeckAutosave, type SaveStatus } from './useDeckAutosave';

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'All changes saved',
  unsaved: 'Unsaved changes',
  saving: 'Saving…',
  error: 'Not saved. Retrying on your next change.',
  conflict: 'Updated from another tab',
};

const LAYOUT_NAME: Record<string, string> = {
  cover: 'Cover', section: 'Section', bullets: 'Bullets', stat: 'Big number', quote: 'Quote',
  cards: 'Cards', code: 'Code', compare: 'Compare', timeline: 'Timeline', closing: 'Closing',
};

/** "bullets.1.text" → "Bullet 2"; readable names for the inspector fields. */
function fieldLabel(path: string): string {
  const parts = path.split('.');
  const named: Record<string, string> = {
    kicker: 'Kicker', title: 'Title', subtitle: 'Subtitle', number: 'Number', value: 'Value', label: 'Label',
    context: 'Context', quote: 'Quote', speaker: 'Speaker', file: 'File name', code: 'Code', terminal: 'Terminal',
    heading: 'Heading', text: 'Text',
  };
  const list: Record<string, string> = { bullets: 'Bullet', cards: 'Card', steps: 'Step', points: 'Point', takeaways: 'Takeaway' };
  if (parts.length === 1) return named[parts[0]!] ?? parts[0]!;
  if (parts[0] === 'left' || parts[0] === 'right') {
    const side = parts[0] === 'left' ? 'Left' : 'Right';
    return parts[1] === 'heading' ? `${side} heading` : `${side} point ${Number(parts[2]) + 1}`;
  }
  const base = `${list[parts[0]!] ?? parts[0]} ${Number(parts[1]) + 1}`;
  return parts[2] && parts[2] !== 'text' ? `${base} ${named[parts[2]]?.toLowerCase() ?? parts[2]}` : base;
}

/** The full slide editor in the Library: edit text in place, reorder, find and replace, AI rewrite. */
export function DeckEditorPage({ token, sourceType, sourceId, deckId }: { token: string; sourceType: string; sourceId: string; deckId: string }) {
  const [saved, setSaved] = useState<SavedDeck | null>(null);
  const [loadError, setLoadError] = useState('');
  const [state, dispatch] = useReducer(editorReducer, null, () => initialEditorState({ v: 1, title: '', language: 'en', dir: 'ltr', theme: 'aurora', source: '', labels: { part: 'Part', vs: 'vs' }, slides: [] }));
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [rewriting, setRewriting] = useState(false);
  const [rewritesLeft, setRewritesLeft] = useState(0);
  const [notice, setNotice] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState('');
  const [stageRef, stage] = useSize();
  const ready = saved !== null && state.deck.slides.length > 0;

  useEffect(() => {
    let cancelled = false;
    getDeck(token, deckId).then((loaded) => {
      if (cancelled) return;
      setSaved(loaded);
      setRewritesLeft(loaded.rewritesLeft);
      dispatch({ type: 'load', deck: loaded.deck });
    }).catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Could not open these slides.'); });
    return () => { cancelled = true; };
    // The token refreshes in place; the deck is loaded once per id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId]);

  const onConflict = useCallback((current: SavedDeck) => {
    setSaved(current);
    dispatch({ type: 'load', deck: current.deck });
    setNotice('These slides were changed in another tab or window. The latest version is loaded.');
  }, []);
  const { status } = useDeckAutosave(token, saved, ready ? state.deck : null, onConflict);

  const deck = state.deck;
  const index = state.selected;
  const slide = deck.slides[index];
  const matches = useMemo(() => findInDeck(deck, query, { matchCase, wholeWord }), [deck, query, matchCase, wholeWord]);
  const linkFor = useMemo(() => sourceLink(sourceType, sourceId), [sourceType, sourceId]);

  useEffect(() => {
    if (deck.title) document.title = `${deck.title} · Slides · Noetix`;
  }, [deck.title]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]'));
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'f' && ready) { event.preventDefault(); setFindOpen(true); return; }
      if (typing) return;
      if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); dispatch({ type: event.shiftKey ? 'redo' : 'undo' }); return; }
      if (mod && event.key.toLowerCase() === 'y') { event.preventDefault(); dispatch({ type: 'redo' }); return; }
      if (event.key === 'ArrowDown' || event.key === 'PageDown') { event.preventDefault(); dispatch({ type: 'select', index: index + 1 }); }
      if (event.key === 'ArrowUp' || event.key === 'PageUp') { event.preventDefault(); dispatch({ type: 'select', index: index - 1 }); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [index, ready]);

  async function runRewrite() {
    if (!saved || !slide || rewriting) return;
    setRewriting(true);
    setNotice('');
    try {
      const result = await rewriteSlide(token, saved.id, slide, instruction);
      dispatch({ type: 'replace-slide', index, slide: result.slide });
      setRewritesLeft(result.rewritesLeft);
      setInstruction('');
      setNotice('Slide rewritten. Press Ctrl+Z to undo.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not rewrite this slide.');
    } finally {
      setRewriting(false);
    }
  }

  async function downloadFile(current: Deck, format: 'pdf' | 'pptx') {
    setExportOpen(false);
    setPdfBusy('…');
    try {
      const blob = await (format === 'pptx' ? deckPptxBlob : deckPdfBlob)(current, { linkFor, onProgress: (done, total) => setPdfBusy(`${done}/${total}`) });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = deckFileName(current, format);
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : format === 'pptx' ? 'Could not make the PowerPoint.' : 'Could not make the PDF.');
    } finally {
      setPdfBusy('');
    }
  }

  const itemHref = itemPath(sourceType, sourceId);
  const presentHref = `${itemHref}/slides/${encodeURIComponent(deckId)}/present`;

  if (loadError) {
    return (
      <main className="deck-editor deck-editor-state">
        <a className="lib-back" href={itemHref}><ArrowLeft size={15}/><span>Back to the video</span></a>
        <div className="inline-error" role="alert">{loadError}</div>
      </main>
    );
  }
  if (!ready) return <main className="deck-editor deck-editor-state"><div className="deck-loading">Loading slides…</div></main>;

  // The stage's padding (24px a side) and the hint line under the slide take part of its box.
  const stageWidth = Math.max(240, Math.min(stage.width - 56, Math.floor(((stage.height || 640) - 90) * 16 / 9)));

  return (
    <main className="deck-editor">
      <header className="deck-bar">
        <a className="deck-icon-button" href={itemHref} aria-label="Back to the video" title="Back to the video"><ArrowLeft size={16}/></a>
        <input
          key={deck.title}
          className="deck-title-input"
          defaultValue={deck.title}
          dir="auto"
          aria-label="Deck title"
          maxLength={300}
          onBlur={(event) => dispatch({ type: 'rename', title: event.currentTarget.value })}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        />
        <span className={`deck-status is-${status}`} role="status">{STATUS_TEXT[status]}</span>
        <div className="deck-bar-tools">
          <button type="button" className="deck-icon-button" onClick={() => dispatch({ type: 'undo' })} disabled={!state.past.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={16}/></button>
          <button type="button" className="deck-icon-button" onClick={() => dispatch({ type: 'redo' })} disabled={!state.future.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={16}/></button>
          <button type="button" className={`deck-icon-button${findOpen ? ' is-on' : ''}`} onClick={() => setFindOpen((open) => !open)} aria-label="Find and replace" title="Find and replace (Ctrl+F)"><Replace size={16}/></button>
          <label className="deck-theme-select">
            <span className="sr-only">Style</span>
            <select value={deck.theme} onChange={(event) => dispatch({ type: 'theme', theme: event.target.value as ThemeId })}>
              {THEMES.map((id) => <option key={id} value={id}>{THEME_INFO[id].name}</option>)}
            </select>
          </label>
          <button type="button" className="deck-btn" onClick={() => setExportOpen(true)} disabled={Boolean(pdfBusy)}><FileDown size={14}/>{pdfBusy ? `Exporting ${pdfBusy}` : 'Export'}</button>
          <a className="deck-btn is-primary" href={presentHref}><Play size={14}/>Present</a>
        </div>
      </header>

      {findOpen && (
        <div className="deck-find" role="search">
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find" aria-label="Find" dir="auto"/>
          <input value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder="Replace with" aria-label="Replace with" dir="auto"/>
          <label><input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)}/>Match case</label>
          <label><input type="checkbox" checked={wholeWord} onChange={(event) => setWholeWord(event.target.checked)}/>Whole word</label>
          <span className="deck-find-count">{query ? `${matches.count} in ${matches.slides.length} slide${matches.slides.length === 1 ? '' : 's'}` : ''}</span>
          <button type="button" className="deck-btn is-primary" disabled={!matches.count}
            onClick={() => { dispatch({ type: 'replace-all', query, replacement, options: { matchCase, wholeWord } }); setNotice(`Replaced ${matches.count}. Press Ctrl+Z to undo.`); }}>
            Replace all
          </button>
          <button type="button" className="deck-icon-button" onClick={() => setFindOpen(false)} aria-label="Close find"><X size={15}/></button>
        </div>
      )}

      <div className="deck-body">
        <ol className="deck-rail" aria-label="Slides">
          {deck.slides.map((item, at) => (
            <li key={item.id} className={`deck-rail-item${at === index ? ' is-current' : ''}${query && matches.slides.includes(at) ? ' is-match' : ''}`}>
              <button type="button" className="deck-rail-open" onClick={() => dispatch({ type: 'select', index: at })} aria-label={`Slide ${at + 1}`} aria-current={at === index}>
                <span className="deck-rail-number">{at + 1}</span>
                <SlideFrame deck={deck} index={at} width={160} className="deck-thumb"/>
              </button>
              {at === index && (
                <div className="deck-rail-tools">
                  <button type="button" onClick={() => dispatch({ type: 'move', index: at, to: at - 1 })} disabled={at === 0} aria-label="Move up"><ArrowUp size={13}/></button>
                  <button type="button" onClick={() => dispatch({ type: 'move', index: at, to: at + 1 })} disabled={at === deck.slides.length - 1} aria-label="Move down"><ArrowDown size={13}/></button>
                  <button type="button" onClick={() => dispatch({ type: 'duplicate', index: at })} disabled={deck.slides.length >= 30} aria-label="Duplicate"><Copy size={13}/></button>
                  <button type="button" onClick={() => dispatch({ type: 'delete', index: at })} disabled={deck.slides.length <= 1} aria-label="Delete slide"><Trash2 size={13}/></button>
                </div>
              )}
            </li>
          ))}
        </ol>

        <section className="deck-stage" ref={stageRef} aria-label="Slide editor">
          {stage.width > 0 && (
            <div className="deck-stage-inner" style={{ height: heightFor(stageWidth) }}>
              <SlideStage deck={deck} index={index} width={stageWidth} onCommit={(path, value) => dispatch({ type: 'field', index, path, value })}/>
            </div>
          )}
          <p className="deck-stage-hint">Click any text on the slide to edit it. Wrap a word in *asterisks* to highlight it.</p>
        </section>

        <aside className="deck-inspector" aria-label="Slide details">
          {slide && <>
            <div className="deck-inspector-head">
              <span className="deck-kicker">SLIDE {index + 1} · {LAYOUT_NAME[slide.layout] ?? slide.layout}</span>
            </div>
            <div className="deck-ai">
              <label htmlFor="deck-ai-instruction"><Sparkles size={13}/>Rewrite with AI</label>
              <textarea id="deck-ai-instruction" rows={2} value={instruction} maxLength={300} dir="auto"
                placeholder="e.g. shorter, simpler words, more concrete" onChange={(event) => setInstruction(event.target.value)}/>
              <div className="deck-ai-row">
                <small>{rewritesLeft} rewrite{rewritesLeft === 1 ? '' : 's'} left for this deck</small>
                <button type="button" className="deck-btn is-primary" onClick={() => void runRewrite()} disabled={rewriting || rewritesLeft <= 0}>
                  {rewriting ? 'Rewriting…' : 'Rewrite'}
                </button>
              </div>
            </div>
            <div className="deck-fields">
              {textFields(slide).map((field) => (
                <label key={`${slide.id}:${field.path}:${field.value}`} className="deck-field">
                  <span>{fieldLabel(field.path)}</span>
                  <textarea
                    defaultValue={field.value}
                    dir="auto"
                    rows={isMultilineField(field.path) ? Math.min(12, Math.max(3, field.value.split('\n').length)) : Math.min(4, Math.max(1, Math.ceil(field.value.length / 34)))}
                    className={isMultilineField(field.path) ? 'is-code' : undefined}
                    spellCheck={!isMultilineField(field.path)}
                    onBlur={(event) => dispatch({ type: 'field', index, path: field.path, value: event.currentTarget.value })}
                  />
                </label>
              ))}
            </div>
          </>}
          <div className="deck-brand">
            <label htmlFor="deck-brand-input">Name tag in the footer</label>
            <div className="deck-brand-row">
              <input
                id="deck-brand-input"
                key={deck.labels.brand ?? 'default'}
                type="text"
                maxLength={BRAND_MAX}
                dir="auto"
                placeholder={deck.labels.brand === '' ? 'Hidden. Type a name to show it' : 'Noetix'}
                defaultValue={deck.labels.brand ?? 'Noetix'}
                onBlur={(event) => {
                  const value = event.currentTarget.value;
                  dispatch({ type: 'brand', brand: value.trim() === 'Noetix' ? undefined : value });
                }}
                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              />
              {deck.labels.brand === '' ? (
                <button type="button" className="deck-btn" onClick={() => dispatch({ type: 'brand', brand: undefined })}>Show</button>
              ) : (
                <button type="button" className="deck-btn" onClick={() => dispatch({ type: 'brand', brand: '' })}>Hide</button>
              )}
            </div>
          </div>
          {notice && <p className="deck-notice" role="status">{notice}</p>}
        </aside>
      </div>
      {exportOpen && <ExportDeckDialog onPick={(format) => void downloadFile(deck, format)} onClose={() => setExportOpen(false)}/>}
    </main>
  );
}
