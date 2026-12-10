import type { HighlightColor } from '../../features/highlights/types/highlight.types';
import { createTranscriptHighlighter } from '../../features/highlights/ui/transcript-highlighter';
import { VIDEO_HIGHLIGHT_MESSAGES, type VideoHighlightsState } from '../../features/video/services/video-highlight.messages';
import type { SavedVideoHighlight } from '../../features/video/services/video-highlights.api';
import { sortByTime } from '../../features/video/utils/transcript-anchor';
import { sendRuntimeMessage } from '../../infrastructure/messaging/runtime-messaging';
import { containsArabic, formatTimestamp } from '../../shared/utils/text';

/** The "Highlight transcript" screen drawn over the YouTube player. */

type Ready = Extract<VideoHighlightsState, { status: 'ready' }>;

const STYLES = `
:host{position:absolute;z-index:100;font-family:Inter,system-ui,sans-serif;color:#222326}
*{box-sizing:border-box}
.panel{width:100%;height:100%;display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid #e9e5dc;border-radius:16px;background:#faf8f3fa;box-shadow:0 20px 50px -24px rgba(34,35,38,0.45);text-align:left;overflow:hidden;resize:both}
header{flex:none;display:flex;align-items:center;justify-content:space-between;font-size:13px;font-weight:700;color:#1a1b1e;cursor:move;user-select:none}
.close{width:26px;height:26px;border:1px solid #e2ddd1;border-radius:8px;background:#ffffff;color:#55555b;font-size:16px;cursor:pointer}
.close:hover{background:#f5f2eb;color:#222326}
.search{flex:none;width:100%;height:32px;padding:0 10px;border:1px solid #e2ddd1;border-radius:999px;background:#ffffff;color:#222326;font:12px Inter,system-ui,sans-serif}
.list{flex:1;min-height:40px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.row{display:grid;grid-template-columns:48px minmax(0,1fr);gap:8px;padding:6px 6px;border-radius:10px}
.row[data-current="true"]{background:#eef3ff}
.row[hidden]{display:none}
.time{align-self:start;padding:2px 6px;border:0;border-radius:999px;background:#eef3ff;color:#1f4fd6;font:600 10.5px/1.5 ui-monospace,monospace;text-align:center;cursor:pointer}
.text{margin:0;font-size:12.5px;line-height:1.6;color:#222326;user-select:text;-webkit-user-select:text;cursor:text}
.message{margin:auto;max-width:240px;display:flex;flex-direction:column;align-items:center;gap:10px;font-size:12.5px;line-height:1.5;text-align:center;color:#55555b}
.message button{height:32px;padding:0 14px;border:0;border-radius:999px;background:#1f5ff3;color:#fff;font:600 12px Inter,system-ui,sans-serif;cursor:pointer}
.message button:hover{background:#1747c2}
.toast{position:absolute;left:50%;top:46px;transform:translateX(-50%);padding:6px 12px;border-radius:999px;background:#222326;color:#fff;font-size:11.5px;font-weight:500;pointer-events:none}
.toast:empty{display:none}
`;

export function openHighlightOverlay(options: {
  player: HTMLElement;
  videoId: string;
  video: () => HTMLVideoElement | null;
  openPanel: () => void;
  onClose: () => void;
}) {
  const { player, videoId } = options;
  const host = document.createElement('div');
  host.dataset.noetixHighlighter = 'true';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${STYLES}</style>
    <section class="panel" aria-label="Highlight transcript">
      <header><span>Highlight transcript</span><button class="close" type="button" aria-label="Close">×</button></header>
      <input class="search" type="search" placeholder="Search transcript" aria-label="Search transcript"/>
      <div class="list"></div>
      <div class="toast" role="status"></div>
    </section>`;
  const panel = shadow.querySelector<HTMLElement>('.panel')!;
  const list = shadow.querySelector<HTMLElement>('.list')!;
  const search = shadow.querySelector<HTMLInputElement>('.search')!;
  const toast = shadow.querySelector<HTMLElement>('.toast')!;

  // At the right of the player until the user drags or resizes it.
  let moved = false;
  const place = () => {
    const room = { width: player.clientWidth - 16, height: player.clientHeight - 16 };
    if (room.width <= 0 || room.height <= 0) return;
    const width = Math.min(moved ? host.offsetWidth : 390, room.width);
    const height = Math.min(moved ? host.offsetHeight : Math.max(280, player.clientHeight - 68), room.height);
    const left = moved ? Math.min(host.offsetLeft, room.width + 8 - width) : room.width + 8 - width;
    const top = moved ? Math.min(host.offsetTop, room.height + 8 - height) : 8;
    host.style.cssText = `top:${Math.max(0, top)}px;left:${Math.max(0, left)}px;width:${width}px;height:${height}px`;
  };
  place();
  panel.style.cssText = 'min-width:min(260px,100%);min-height:min(260px,100%)';

  let state: Ready | null = null;
  let color: HighlightColor = 'yellow';
  let closed = false;
  let scrolledAt = 0;
  let currentIndex = -1;
  let toastTimer = 0;
  let retryTimer = 0;

  const announce = (message: string) => {
    toast.textContent = message;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.textContent = ''; }, 1800);
  };

  const highlighter = createTranscriptHighlighter(document, {
    data: () => state ?? { segments: [], highlights: [], notes: [] },
    list: () => (state ? list : null),
    // Chrome keeps a selection made inside a shadow root on the root itself.
    selection: () => (shadow as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.() ?? window.getSelection(),
    lastColor: () => color,
    save: async (request) => {
      if (!state) return;
      const saved = await sendRuntimeMessage<SavedVideoHighlight>({ type: VIDEO_HIGHLIGHT_MESSAGES.save, payload: { videoId, contentId: state.contentId, request } });
      const isNew = !state.highlights.some((item) => item.id === saved.highlight.id);
      color = saved.highlight.color;
      state.highlights = sortByTime([...state.highlights.filter((item) => item.id !== saved.highlight.id), saved.highlight]);
      const replaced = saved.note?.id ?? saved.removedNoteId;
      state.notes = [...state.notes.filter((note) => note.id !== replaced), ...(saved.note ? [saved.note] : [])];
      announce(isNew ? 'Highlight added' : 'Highlight saved');
    },
    remove: async (highlightId) => {
      await sendRuntimeMessage({ type: VIDEO_HIGHLIGHT_MESSAGES.remove, payload: { videoId, highlightId } });
      if (state) state.highlights = state.highlights.filter((item) => item.id !== highlightId);
      announce('Highlight removed');
    },
  });
  panel.insertBefore(highlighter.element, toast);

  const showMessage = (text: string, action?: string) => {
    list.replaceChildren();
    const box = document.createElement('div');
    box.className = 'message';
    box.textContent = text;
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action;
      button.addEventListener('click', options.openPanel);
      box.appendChild(button);
    }
    list.appendChild(box);
  };

  const filter = () => {
    const term = search.value.trim().toLowerCase();
    for (const row of list.querySelectorAll<HTMLElement>('.row')) {
      row.hidden = Boolean(term) && !row.textContent!.toLowerCase().includes(term);
    }
  };

  const render = () => {
    list.replaceChildren(...state!.segments.map((segment, index) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.segmentIndex = String(index);
      const time = document.createElement('button');
      time.type = 'button';
      time.className = 'time';
      time.textContent = formatTimestamp(segment.start_seconds);
      time.addEventListener('click', () => {
        const video = options.video();
        if (video) video.currentTime = segment.start_seconds;
      });
      const text = document.createElement('p');
      text.className = 'text';
      text.dataset.segmentText = '';
      text.dir = containsArabic(segment.text) ? 'rtl' : 'ltr';
      text.textContent = segment.text;
      row.append(time, text);
      return row;
    }));
    currentIndex = -1;
    filter();
    highlighter.paint();
    follow();
  };

  /**
   * Marks the line being played, and keeps it in view unless the user is reading elsewhere.
   * After a jump in the video (`jumped`) the list always goes to the new place.
   */
  const follow = (jumped = false) => {
    const video = options.video();
    if (!state || !video) return;
    const index = state.segments.findLastIndex((segment) => segment.start_seconds <= video.currentTime + 0.25);
    if (index === currentIndex && !jumped) return;
    list.querySelector('[data-current]')?.removeAttribute('data-current');
    currentIndex = index;
    const row = list.querySelector<HTMLElement>(`[data-segment-index="${index}"]`);
    if (!row) return;
    row.dataset.current = 'true';
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    // A line already comfortably on screen (like the timestamp just clicked) stays where it is.
    const wanted = jumped
      ? offset < 0 || offset > list.clientHeight * 0.6
      : !highlighter.open && !search.value && Date.now() - scrolledAt > 8000;
    if (wanted && !row.hidden) list.scrollTop += offset - list.clientHeight / 4;
  };
  const onSeeked = () => follow(true);

  const load = async (quiet = false) => {
    window.clearTimeout(retryTimer);
    if (!state && !quiet) showMessage('Reading the transcript…');
    try {
      const next = await sendRuntimeMessage<VideoHighlightsState>({ type: VIDEO_HIGHLIGHT_MESSAGES.load, payload: { videoId } });
      if (closed) return;
      if (next.status === 'ready') {
        const first = !state;
        state = next;
        if (first) { color = next.color; render(); }
        else highlighter.paint();
        return;
      }
      state = null;
      highlighter.close();
      if (next.status === 'signed_out') {
        showMessage('Sign in to highlight this video.', 'Sign in');
        // Signing in happens elsewhere; carry on as soon as it is done.
        retryTimer = window.setTimeout(() => void load(true), 2000);
      }
      else if (next.status === 'limit') showMessage(next.message, 'Upgrade');
      else showMessage('This video has no transcript, so there is nothing to highlight.');
    } catch (error) {
      if (!closed && !state) showMessage(error instanceof Error ? error.message : 'Could not load this transcript.');
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    window.clearInterval(timer);
    player.removeEventListener('seeked', onSeeked, true);
    window.clearTimeout(toastTimer);
    window.clearTimeout(retryTimer);
    playerSize.disconnect();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mouseup', onRelease, true);
    highlighter.close();
    host.remove();
    options.onClose();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (highlighter.open) highlighter.close();
    else close();
  };
  let pressedInList = false;
  const onRelease = () => {
    if (!pressedInList) return;
    pressedInList = false;
    // The selection settles after the event.
    window.setTimeout(() => { if (!closed) highlighter.handleRelease(); });
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('mouseup', onRelease, true);
  list.addEventListener('mousedown', (event) => {
    pressedInList = !(event.target as Element).closest('button');
    scrolledAt = Date.now();
  });
  list.addEventListener('wheel', () => { scrolledAt = Date.now(); }, { passive: true });
  search.addEventListener('input', () => { filter(); highlighter.paint(); });
  shadow.querySelector('.close')!.addEventListener('click', close);

  // Drag by the header.
  shadow.querySelector('header')!.addEventListener('pointerdown', (event) => {
    const down = event as PointerEvent;
    if ((down.target as Element).closest('button')) return;
    const header = down.currentTarget as HTMLElement;
    const start = { x: down.clientX - host.offsetLeft, y: down.clientY - host.offsetTop };
    const move = (next: Event) => {
      const { clientX, clientY } = next as PointerEvent;
      host.style.left = `${Math.min(Math.max(0, clientX - start.x), Math.max(0, player.clientWidth - 60))}px`;
      host.style.top = `${Math.min(Math.max(0, clientY - start.y), Math.max(0, player.clientHeight - 40))}px`;
    };
    moved = true;
    header.setPointerCapture(down.pointerId);
    header.addEventListener('pointermove', move);
    header.addEventListener('lostpointercapture', () => header.removeEventListener('pointermove', move), { once: true });
  });
  // The resize handle changes the panel; the host follows it.
  new ResizeObserver(() => {
    if (!panel.style.width) return;
    moved = true;
    host.style.width = panel.style.width;
    host.style.height = panel.style.height;
    panel.style.width = '';
    panel.style.height = '';
  }).observe(panel);

  // The player would otherwise pause, seek or open its menu on anything done in here.
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'keydown', 'keyup', 'keypress', 'contextmenu', 'wheel']) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }

  // The player shrinks when the side panel opens, and changes size in theater mode and
  // full screen: the screen must stay inside it, or it is clipped out of sight.
  const playerSize = new ResizeObserver(place);

  const timer = window.setInterval(() => follow(), 500);
  // Media events do not bubble, so the player hears its video's on the way down.
  player.addEventListener('seeked', onSeeked, true);
  player.appendChild(host);
  playerSize.observe(player);
  void load();

  return { videoId, close, reload: () => load() };
}
