import brandMark from '../../../../assets/n_icon_withoutbackground.png';
import { VIDEO_HIGHLIGHTS_CHANGED } from '../../features/video/services/video-highlight.messages';
import { youtubeVideoId } from '../../shared/utils/url';
import { openHighlightOverlay } from './highlight-overlay';

export default defineContentScript({
  // All of YouTube, not just /watch: YouTube changes pages without loading them again, so a
  // script limited to /watch never runs for someone who started on the home page.
  matches: ['https://www.youtube.com/*'],
  runAt: 'document_idle',
  main(ctx) {
    const actions = [
      { id: 'Summary', label: 'Summary', icon: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/>' },
      { id: 'Transcript', label: 'Transcript', icon: '<path d="M6 5h12M6 9h12M6 13h8M6 17h6"/><path d="M4 2h16a2 2 0 0 1 2 2v16l-4-3H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"/>' },
      { id: 'Highlight', label: 'Highlight', icon: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>' },
      { id: 'Slides', label: 'Make slides', icon: '<path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/>' },
      { id: 'Chat', label: 'Chat', icon: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5 8 8 0 0 1-3.6-.9L4 20l1.6-4.3a7.5 7.5 0 1 1 14.4-4.2Z"/>' },
      { id: 'Notes', label: 'Create note', icon: '<path d="M7 3h8l5 5v12a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M15 3v5h5M9 13h6M9 17h6"/>' },
    ];
    let statusTimer = 0;
    let hoverCollapseTimer = 0;

    let toolbarHost: HTMLElement | null = null;
    let overlay: ReturnType<typeof openHighlightOverlay> | null = null;

    const openHighlighter = (player: HTMLElement) => {
      const videoId = youtubeVideoId(location.href);
      if (!videoId || overlay) return;
      // A copy left behind by an update can't reach the extension any more.
      player.querySelectorAll(':scope > [data-noetix-highlighter]').forEach((stale) => stale.remove());
      if (toolbarHost) toolbarHost.style.display = 'none';
      overlay = openHighlightOverlay({
        player,
        videoId,
        video: () => getMainVideo(player),
        openPanel: () => { void chrome.runtime.sendMessage({ type: 'NOETIX_OPEN_PAGE_ACTION', action: 'Transcript' }); },
        onClose: () => {
          overlay = null;
          if (toolbarHost) toolbarHost.style.display = '';
        },
      });
    };

    const attachToolbar = () => {
      // A copy left behind by an update or reload can't reach the extension any more.
      if (ctx.isInvalid) return;
      // The transcript on screen belongs to one video.
      if (overlay && overlay.videoId !== youtubeVideoId(location.href)) overlay.close();
      // Buttons belong to watch pages only; the player element can outlive the page it was on.
      if (location.pathname !== '/watch') {
        document.querySelectorAll('[data-noetix-toolbar]').forEach((existing) => existing.remove());
        return;
      }
      const player = document.querySelector<HTMLElement>('#movie_player');
      if (!player) return;
      const existing = player.querySelector(':scope > [data-noetix-toolbar]');
      if (existing && existing === toolbarHost) return;
      // Replace a toolbar an earlier copy of this script drew; its buttons are dead.
      existing?.remove();
      const host = document.createElement('div');
      host.dataset.noetixToolbar = 'true';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          :host{position:absolute;z-index:90;top:50%;right:0;transform:translateY(-50%);font-family:Inter,system-ui,sans-serif;color:#222326;pointer-events:none}
          *{box-sizing:border-box}
          .toolbar{position:absolute;z-index:2;top:50%;right:43px;width:168px;padding:10px;border:1px solid #e9e5dc;border-radius:16px;background:#faf8f3f5;box-shadow:0 14px 30px -12px rgba(34,35,38,0.28);backdrop-filter:blur(14px);opacity:0;visibility:hidden;transform:translate(18px,-50%);transition:opacity .22s ease,transform .32s cubic-bezier(.2,.75,.25,1),visibility 0s linear .32s;pointer-events:none}
          :host([data-expanded="true"]) .toolbar{opacity:1;visibility:visible;transform:translate(0,-50%);transition-delay:0s;pointer-events:auto}
          .brand{height:24px;display:flex;align-items:center;gap:6px;margin-bottom:7px;padding:0 2px;color:#222326;font-size:10px;font-weight:700;letter-spacing:.08em}
          .mark{width:17px;height:17px;object-fit:contain}
          .actions{display:grid;grid-template-columns:1fr;gap:3px}
          button{height:36px;min-width:0;display:flex;align-items:center;justify-content:flex-start;gap:9px;padding:0 10px;border:1px solid transparent;border-radius:10px;background:transparent;color:#3a3a40;font:500 11.5px Inter,system-ui,sans-serif;cursor:pointer;transition:background .15s,border-color .15s,color .15s}
          button:hover{border-color:#bfd0fa;background:#eef3ff;color:#1f4fd6}
          button:focus-visible{outline:2px solid #1f5ff3;outline-offset:1px}
          button svg{flex:none;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
          .collapse{width:24px;height:24px;justify-content:center;margin-left:auto;padding:0;border:1px solid #e2ddd1;border-radius:8px;background:#ffffff;color:#55555b;font-size:15px}
          .launcher{position:absolute;z-index:1;top:50%;right:0;width:39px;height:43px;justify-content:center;transform:translateY(-50%);padding:0;border:1px solid #e9e5dc;border-radius:14px 0 0 14px;background:#faf8f3f5;box-shadow:0 8px 22px rgba(34,35,38,0.2);backdrop-filter:blur(12px);pointer-events:auto}
          .launcher img{width:20px;height:20px;object-fit:contain}
          .status{min-height:12px;margin-top:5px;color:#6b6b70;font-size:9px;line-height:1.35;text-align:center}
          .toolbar[data-busy="true"] button{opacity:.58;pointer-events:none}
          @media(max-width:520px){.toolbar{width:144px;padding:7px;right:38px}.actions{gap:2px}button{height:34px;font-size:10px}.launcher{width:34px;height:40px}}
          .note-flow{position:absolute;z-index:3;top:50%;right:calc(100% + 9px);width:278px;transform:translateY(-50%);padding:12px;border:1px solid #e9e5dc;border-radius:16px;background:#faf8f3fa;box-shadow:0 14px 30px -12px rgba(34,35,38,0.3);backdrop-filter:blur(14px);pointer-events:auto}
          .note-flow[hidden]{display:none}
          .note-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;color:#222326;font-size:12.5px;font-weight:600}
          .note-head small{color:#6b6b70;font-size:10.5px;font-weight:400}
          .close{width:24px;height:24px;border:1px solid #e2ddd1;border-radius:7px;background:#ffffff;color:#55555b;font-size:16px;cursor:pointer}
          .mode-list{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:9px}
          .mode{height:34px;border:1px solid #e2ddd1;border-radius:10px;background:#ffffff;color:#3a3a40;font:500 11px Inter,system-ui,sans-serif;cursor:pointer}
          .mode[aria-pressed="true"]{border-color:#bfd0fa;background:#eef3ff;color:#1f4fd6}
          .note-field{display:block;margin:0 0 9px;color:#55555b;font-size:10.5px;line-height:1.4}
          .note-field[hidden]{display:none}
          .note-field textarea{width:100%;min-height:49px;margin-top:4px;padding:8px;border:1px solid #e2ddd1;border-radius:10px;background:#ffffff;color:#222326;font:11.5px/1.45 Inter,system-ui,sans-serif;resize:vertical}
          .note-submit{width:100%;height:34px;border:0;border-radius:999px;background:#1f5ff3;color:#fff;font:600 11.5px Inter,system-ui,sans-serif;cursor:pointer}
          .note-submit:hover{background:#1747c2}
          .note-submit:disabled{opacity:.5;cursor:not-allowed}
          .note-hint{margin:6px 0 0;color:#6b6b70;font-size:10px;text-align:center}
          @media(max-width:520px){.note-flow{width:min(278px,calc(100vw - 176px));min-width:200px}}
          @media(prefers-reduced-motion:reduce){.toolbar,button{transition:none}}
        </style>
        <section class="toolbar" aria-label="Noetix video actions">
          <div class="brand"><img class="mark" src="${brandMark}" alt=""/><span>NOETIX</span><button type="button" class="collapse" aria-label="Collapse Noetix actions" title="Collapse">›</button></div>
          <div class="actions">${actions.map(({ id, label, icon }) => `<button type="button" data-action="${id}" aria-label="Open ${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${label}</span></button>`).join('')}</div>
          <div class="status" aria-live="polite"></div>
        </section>
        <button class="launcher" type="button" aria-label="Show Noetix actions" title="Noetix actions"><img src="${brandMark}" alt=""/></button>`;
      const toolbar = shadow.querySelector<HTMLElement>('.toolbar')!;
      const status = shadow.querySelector<HTMLElement>('.status')!;
      const launcher = shadow.querySelector<HTMLButtonElement>('.launcher')!;
      const noteFlow = document.createElement('section');
      noteFlow.className = 'note-flow';
      noteFlow.hidden = true;
      noteFlow.setAttribute('aria-label', 'Create a timestamped note');
      noteFlow.innerHTML = `
        <div class="note-head"><span>Create note <small class="note-time"></small></span><button class="close" type="button" aria-label="Close note options">×</button></div>
        <div class="mode-list"><button class="mode" type="button" data-mode="ai" aria-pressed="true">Draft with AI</button><button class="mode" type="button" data-mode="manual" aria-pressed="false">Write myself</button></div>
        <label class="note-field instruction-field">Optional AI instruction<textarea class="instruction" placeholder="What should the note focus on?" maxlength="500"></textarea></label>
        <label class="note-field manual-field" hidden>Your note<textarea class="body" placeholder="Write a note about this moment…" maxlength="4000"></textarea></label>
        <button class="note-submit" type="button">Continue to notes</button>
        <p class="note-hint">Saved with the video timestamp</p>`;
      toolbar.appendChild(noteFlow);
      const expand = () => {
        window.clearTimeout(hoverCollapseTimer);
        host.dataset.expanded = 'true';
      };
      const collapse = () => {
        window.clearTimeout(hoverCollapseTimer);
        host.dataset.expanded = 'false';
      };
      const collapseAfterPointerMoves = () => {
        window.clearTimeout(hoverCollapseTimer);
        hoverCollapseTimer = window.setTimeout(collapse, 420);
      };
      for (const target of [launcher, toolbar]) {
        target.addEventListener('pointerenter', expand);
        target.addEventListener('pointerleave', collapseAfterPointerMoves);
        target.addEventListener('focusin', expand);
        target.addEventListener('focusout', collapseAfterPointerMoves);
      }
      launcher.addEventListener('click', expand);
      toolbar.querySelector<HTMLButtonElement>('.collapse')!.addEventListener('click', () => {
        noteFlow.hidden = true;
        collapse();
      });
      let noteMode: 'ai' | 'manual' = 'ai';
      let clickedSeconds = 0;
      const modeButtons = [...noteFlow.querySelectorAll<HTMLButtonElement>('button[data-mode]')];
      const instructionField = noteFlow.querySelector<HTMLElement>('.instruction-field')!;
      const manualField = noteFlow.querySelector<HTMLElement>('.manual-field')!;
      const noteBody = noteFlow.querySelector<HTMLTextAreaElement>('textarea.body')!;
      const noteInstruction = noteFlow.querySelector<HTMLTextAreaElement>('textarea.instruction')!;
      const submitNote = noteFlow.querySelector<HTMLButtonElement>('.note-submit')!;
      const updateNoteMode = (mode: 'ai' | 'manual') => {
        noteMode = mode;
        for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
        instructionField.hidden = mode !== 'ai';
        manualField.hidden = mode !== 'manual';
        submitNote.textContent = mode === 'ai' ? 'Draft with AI and open notes' : 'Open notes with my note';
        submitNote.disabled = mode === 'manual' && !noteBody.value.trim();
      };
      for (const button of modeButtons) button.addEventListener('click', () => updateNoteMode(button.dataset.mode === 'manual' ? 'manual' : 'ai'));
      noteFlow.querySelector<HTMLButtonElement>('.close')!.addEventListener('click', () => { noteFlow.hidden = true; });
      noteBody.addEventListener('input', () => { submitNote.disabled = noteMode === 'manual' && !noteBody.value.trim(); });
      submitNote.addEventListener('click', () => {
        const video = getMainVideo(player);
        const seconds = Number.isFinite(clickedSeconds) ? clickedSeconds : Number(video?.currentTime) || 0;
        toolbar.dataset.busy = 'true';
        status.textContent = 'Opening your note…';
        chrome.runtime.sendMessage({
          type: 'NOETIX_OPEN_PAGE_ACTION',
          action: 'Notes',
          seconds,
          noteMode,
          instruction: noteMode === 'ai' ? noteInstruction.value.trim() : '',
          body: noteMode === 'manual' ? noteBody.value.trim() : '',
        }, (response?: { ok?: boolean; error?: string }) => {
          const runtimeError = chrome.runtime.lastError;
          toolbar.dataset.busy = 'false';
          if (runtimeError?.message || !response?.ok) {
            status.textContent = response?.error || 'Could not open Noetix. Try again.';
            return;
          }
          noteFlow.hidden = true;
          status.textContent = noteMode === 'ai' ? 'AI note is opening at this timestamp.' : 'Your note is opening at this timestamp.';
          window.clearTimeout(statusTimer);
          statusTimer = window.setTimeout(() => { status.textContent = ''; }, 2600);
        });
      });
      shadow.addEventListener('click', (event) => {
        const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-action]');
        const action = button?.dataset.action;
        if (action === 'Highlight') {
          noteFlow.hidden = true;
          collapse();
          openHighlighter(player);
          return;
        }
        if (!action || !['Summary', 'Transcript', 'Chat', 'Notes', 'Slides'].includes(action)) return;
        const video = getMainVideo(player);
        if (action === 'Notes') {
          clickedSeconds = Number.isFinite(video?.currentTime) ? Number(video?.currentTime) : 0;
          const wholeSeconds = Math.floor(clickedSeconds);
          const hours = Math.floor(wholeSeconds / 3_600);
          const minutes = Math.floor((wholeSeconds % 3_600) / 60);
          const seconds = wholeSeconds % 60;
          const formattedTime = hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${minutes}:${String(seconds).padStart(2, '0')}`;
          noteFlow.querySelector<HTMLElement>('.note-time')!.textContent = `· ${formattedTime}`;
          noteFlow.hidden = false;
          status.textContent = '';
          updateNoteMode(noteMode);
          return;
        }
        toolbar.dataset.busy = 'true';
        status.textContent = `Opening ${action}…`;
        chrome.runtime.sendMessage({
          type: 'NOETIX_OPEN_PAGE_ACTION',
          action,
          seconds: action === 'Notes' && Number.isFinite(video?.currentTime) ? video?.currentTime : null,
        }, (response?: { ok?: boolean; error?: string }) => {
          const runtimeError = chrome.runtime.lastError;
          toolbar.dataset.busy = 'false';
          status.textContent = runtimeError?.message || !response?.ok
            ? (response?.error || 'Could not open Noetix. Use the extension button to continue.')
            : action === 'Notes' ? 'Opening a note at this timestamp.' : `${action} is ready in Noetix.`;
          window.clearTimeout(statusTimer);
          statusTimer = window.setTimeout(() => { status.textContent = ''; }, 2600);
        });
      });
      player.appendChild(host);
      toolbarHost = host;
    };

    // A "Make slides" button in the player's own control bar, next to settings and full screen.
    const attachPlayerButton = () => {
      if (ctx.isInvalid) return;
      const controls = document.querySelector<HTMLElement>('#movie_player .ytp-right-controls');
      document.querySelectorAll('.noetix-ytp-slides').forEach((existing) => {
        // Keep one live button; a copy from an earlier version of this script is dead.
        if (location.pathname !== '/watch' || existing.parentElement !== controls || (existing as HTMLElement).dataset.noetixVersion !== 'live') existing.remove();
      });
      if (location.pathname !== '/watch' || !controls || controls.querySelector('.noetix-ytp-slides')) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ytp-button noetix-ytp-slides';
      button.dataset.noetixVersion = 'live';
      button.setAttribute('aria-label', 'Make slides with Noetix');
      button.setAttribute('data-tooltip-title', 'Make slides with Noetix');
      button.title = 'Make slides with Noetix';
      button.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;cursor:pointer;opacity:.92';
      button.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/><path d="m10 8.5 4 1.5-4 1.5z" fill="#fff"/></svg>';
      button.addEventListener('mouseenter', () => { button.style.opacity = '1'; });
      button.addEventListener('mouseleave', () => { button.style.opacity = '.92'; });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        void chrome.runtime.sendMessage({ type: 'NOETIX_OPEN_PAGE_ACTION', action: 'Slides' });
      });
      controls.insertBefore(button, controls.firstChild);
    };

    const attachAll = () => { attachToolbar(); attachPlayerButton(); };
    attachAll();
    window.setTimeout(attachAll, 500);
    window.setTimeout(attachAll, 2000);
    document.addEventListener('yt-navigate-finish', () => {
      attachAll();
      // The player may still be building right after an in-page navigation.
      window.setTimeout(attachAll, 500);
      window.setTimeout(attachAll, 2000);
    });

    const getMainVideo = (root: ParentNode = document): HTMLVideoElement | null =>
      root.querySelector<HTMLVideoElement>('ytd-watch-flexy #movie_player video.html5-main-video')
      ?? root.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video')
      ?? root.querySelector<HTMLVideoElement>('video.html5-main-video')
      ?? root.querySelector<HTMLVideoElement>('video');

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === VIDEO_HIGHLIGHTS_CHANGED) {
        // Changed in the side panel.
        if (overlay && overlay.videoId === message.videoId) void overlay.reload();
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === 'NOETIX_GET_VIDEO_TIME') {
        const player = getMainVideo();
        sendResponse({ currentTime: Number.isFinite(player?.currentTime) ? player?.currentTime : null });
        return;
      }
      if (message?.type === 'NOETIX_SEEK_VIDEO' && Number.isFinite(message.seconds)) {
        const player = getMainVideo();
        if (!player) {
          sendResponse({ ok: false });
          return;
        }
        player.currentTime = Math.max(0, Number(message.seconds));
        sendResponse({ ok: true, currentTime: player.currentTime });
        return;
      }
    });
  },
});
