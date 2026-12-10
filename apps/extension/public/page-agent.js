(() => {
  if (document.documentElement?.hasAttribute('data-noetix-web-app')) {
    document.getElementById('noetix-selection-ui')?.remove();
    return;
  }
  if (window.__noetixPageAgent) return;
  window.__noetixPageAgent = true;
  // A toolbar already in the page was left by the agent from before an extension reload. It can no
  // longer reach the panel, so replace it instead of deferring to it.
  document.getElementById('noetix-selection-ui')?.remove();
  const colors = ['blue', 'yellow', 'green', 'pink', 'purple', 'orange', 'red'];
  const style = document.createElement('style');
  style.textContent = `::highlight(noetix-blue){background:#9ec5ff;color:inherit}::highlight(noetix-yellow){background:#ffe58d;color:inherit}::highlight(noetix-green){background:#a9e7c0;color:inherit}::highlight(noetix-pink){background:#ffc0d3;color:inherit}::highlight(noetix-purple){background:#d8b4fe;color:inherit}::highlight(noetix-orange){background:#fed7aa;color:inherit}::highlight(noetix-red){background:#fecaca;color:inherit}`;
  (document.head || document.documentElement).appendChild(style);
  const host = document.createElement('div'); host.id = 'noetix-selection-ui';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        z-index: 2147483647;
        display: none;
        font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        color: #222326;
        -webkit-font-smoothing: antialiased;
        pointer-events: auto;
      }
      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
      }
      .bar {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 4px 6px;
        background: rgba(255, 255, 255, 0.98);
        border: 1px solid #e9e5dc;
        border-radius: 999px;
        box-shadow: 0 14px 30px -12px rgba(34, 35, 38, 0.3), 0 4px 10px -2px rgba(34, 35, 38, 0.08);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        white-space: nowrap;
        user-select: none;
        animation: noetixPop 0.16s cubic-bezier(0.16, 1, 0.3, 1);
      }
      @keyframes noetixPop {
        from { opacity: 0; transform: translateY(4px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .btn {
        height: 29px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 0 10px;
        border: 1px solid transparent;
        border-radius: 999px;
        background: transparent;
        color: #3a3a40;
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        letter-spacing: -0.01em;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
      }
      .btn:hover {
        background: #f5f2eb;
        color: #1a1b1e;
      }
      .btn:active {
        transform: scale(0.97);
      }
      .btn.active {
        background: #eef3ff;
        color: #1f4fd6;
        border-color: #bfd0fa;
        font-weight: 600;
      }
      .btn svg {
        flex-shrink: 0;
        width: 13px;
        height: 13px;
        stroke: currentColor;
        stroke-width: 2;
        fill: none;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .btn.active svg {
        stroke-width: 2.2;
      }
      .palette {
        display: none;
        align-items: center;
        gap: 5px;
        padding-left: 6px;
        margin-left: 2px;
        border-left: 1px solid #e9e5dc;
        animation: noetixPop 0.14s ease;
      }
      .palette.open {
        display: inline-flex;
      }
      .swatch {
        width: 17px;
        height: 17px;
        border-radius: 50%;
        border: 1.5px solid #ffffff;
        box-shadow: 0 0 0 1px rgba(34, 35, 38, 0.14);
        cursor: pointer;
        transition: transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.16s ease;
        padding: 0;
      }
      .swatch:hover {
        transform: scale(1.22);
      }
      @media (prefers-reduced-motion: reduce) {
        .bar, .palette { animation: none; }
        .btn, .swatch { transition: none; }
      }
      .swatch.blue { background: #60a5fa; }
      .swatch.blue:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(59, 130, 246, 0.45); }
      .swatch.yellow { background: #fbbf24; }
      .swatch.yellow:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(245, 158, 11, 0.45); }
      .swatch.green { background: #34d399; }
      .swatch.green:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(16, 185, 129, 0.45); }
      .swatch.pink { background: #f472b6; }
      .swatch.pink:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(236, 72, 153, 0.45); }
      .swatch.purple { background: #a855f7; }
      .swatch.purple:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(168, 85, 247, 0.45); }
      .swatch.orange { background: #fb923c; }
      .swatch.orange:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(249, 115, 22, 0.45); }
      .swatch.red { background: #f87171; }
      .swatch.red:hover { box-shadow: 0 0 0 1.5px #fff, 0 2px 7px rgba(239, 68, 68, 0.45); }
      .label {
        font-size: 11.5px;
        line-height: 1;
      }
    </style>
    <div class="bar">
      <button class="btn" data-action="highlight" aria-label="Highlight text">
        <svg viewBox="0 0 24 24"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>
        <span class="label">Highlight</span>
      </button>
      <div class="palette">
        ${colors.map((c) => `<button class="swatch ${c}" data-color="${c}" title="${c} highlight" aria-label="${c} highlight"></button>`).join('')}
      </div>
      <button class="btn" data-action="summary" aria-label="Summarize selection">
        <svg viewBox="0 0 24 24"><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/></svg>
        <span class="label">Summarize</span>
      </button>
      <button class="btn" data-action="note" aria-label="Create note">
        <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        <span class="label">Note</span>
      </button>
      <button class="btn" data-action="chat" aria-label="Ask about selection">
        <svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
        <span class="label">Ask</span>
      </button>
    </div>`;
  document.documentElement.appendChild(host);
  const palette = shadow.querySelector('.palette');
  const highlightBtn = shadow.querySelector('[data-action="highlight"]');
  let activeRange = null;
  let activeSelection = '';
  let hideTimer = 0;

  function anchorFor(text) {
    const value = text.trim();
    const full = allTextNodes().text;
    const at = full.indexOf(value);
    return { exact: value, prefix: at >= 0 ? full.slice(Math.max(0, at - 48), at) : '', suffix: at >= 0 ? full.slice(at + value.length, at + value.length + 48) : '' };
  }
  function emit(action, color) {
    if (!activeSelection) return;
    const text = activeSelection;
    const range = activeRange;
    activeSelection = '';
    activeRange = null;
    hide();
    if (action === 'highlight' && color && range) applyImmediateHighlight(range, color);
    chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', action, selectedText: text, anchorData: anchorFor(text), color });
  }
  function hide() {
    host.style.display = 'none';
    palette.classList.remove('open');
    highlightBtn?.classList.remove('active');
  }
  function place() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.toString().trim() || !selection.rangeCount) { hide(); return; }
    activeRange = selection.getRangeAt(0).cloneRange(); activeSelection = selection.toString().trim().slice(0, 20000);
    const rect = activeRange.getBoundingClientRect();
    if (!rect.width && !rect.height) return hide();
    host.style.display = 'block'; host.style.left = `${Math.max(8, Math.min(innerWidth - 340, rect.left + rect.width / 2 - 150))}px`;
    const top = rect.top > 70 ? rect.top - 48 : Math.min(innerHeight - 48, rect.bottom + 10);
    host.style.top = `${Math.max(8, top)}px`;
  }
  document.addEventListener('selectionchange', () => { clearTimeout(hideTimer); hideTimer = setTimeout(place, 80); });
  const currentSelection = () => (window.getSelection()?.toString() || '').trim().slice(0, 20000);
  // Tells an open panel what was just selected, so a note being written can pick it up.
  const reportSelection = () => setTimeout(() => {
    const text = currentSelection();
    if (!text) return;
    try { chrome.runtime.sendMessage({ type: 'NOETIX_SELECTION_CHANGED', url: location.href, text }, () => void chrome.runtime.lastError); }
    catch { /* The extension was reloaded; the new agent reports instead. */ }
  }, 0);
  document.addEventListener('pointerup', reportSelection);
  document.addEventListener('keyup', (event) => { if (event.shiftKey || event.key === 'Shift') reportSelection(); });
  document.addEventListener('scroll', () => { if (host.style.display !== 'none') place(); }, true);
  shadow.addEventListener('pointerdown', (event) => { if (event.target.closest('button')) event.preventDefault(); });
  shadow.addEventListener('click', (event) => {
    const button = event.target.closest('button'); if (!button) return;
    const action = button.dataset.action;
    if (action === 'highlight') {
      const isOpen = palette.classList.toggle('open');
      highlightBtn?.classList.toggle('active', isOpen);
      return;
    }
    if (button.dataset.color) { emit('highlight', button.dataset.color); return; }
    if (action) emit(action);
  });

  function allTextNodes() {
    if (!document.body) return { rows: [], text: '' };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || host.contains(parent) || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT|SELECT)$/.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
      return node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    } });
    const rows = []; let node; let offset = 0;
    while ((node = walker.nextNode())) { const text = node.nodeValue || ''; rows.push({ node, start: offset, end: offset + text.length }); offset += text.length; }
    return { rows, text: rows.map((row) => row.node.nodeValue).join('') };
  }
  function findRange(highlight, combined) {
    const anchor = highlight.anchor_data || {}; const exact = anchor.exact || highlight.selected_text;
    if (!exact) return null;
    let at = -1; let searchFrom = 0;
    while (searchFrom < combined.text.length) {
      const candidate = combined.text.indexOf(exact, searchFrom); if (candidate < 0) break;
      const before = combined.text.slice(Math.max(0, candidate - (anchor.prefix || '').length), candidate);
      const after = combined.text.slice(candidate + exact.length, candidate + exact.length + (anchor.suffix || '').length);
      if ((!anchor.prefix || before.endsWith(anchor.prefix)) && (!anchor.suffix || after.startsWith(anchor.suffix))) { at = candidate; break; }
      searchFrom = candidate + exact.length;
    }
    if (at < 0) return null;
    const end = at + exact.length;
    const startRow = combined.rows.find((row) => at >= row.start && at < row.end);
    const endRow = [...combined.rows].reverse().find((row) => end > row.start && end <= row.end);
    if (!startRow || !endRow) return null;
    const range = document.createRange(); range.setStart(startRow.node, at - startRow.start); range.setEnd(endRow.node, end - endRow.start); return range;
  }
  const colorHex = { blue: '#9ec5ff', yellow: '#ffe58d', green: '#a9e7c0', pink: '#ffc0d3', purple: '#d8b4fe', orange: '#fed7aa', red: '#fecaca' };
  function wrapRange(range, color) {
    const nodes = allTextNodes().rows.map((row) => row.node).filter((node) => { try { return range.intersectsNode(node); } catch { return false; } });
    for (const original of nodes) {
      let selected = original;
      const start = range.startContainer === original ? range.startOffset : 0;
      const end = range.endContainer === original ? range.endOffset : (original.nodeValue || '').length;
      if (end < (selected.nodeValue || '').length) selected.splitText(end);
      if (start > 0) selected = selected.splitText(start);
      if (!selected.nodeValue) continue;
      const mark = document.createElement('mark'); mark.dataset.noetixHighlight = color; mark.style.cssText = `background:${colorHex[color]};color:inherit;border-radius:2px`;
      selected.parentNode?.replaceChild(mark, selected); mark.appendChild(selected);
    }
  }
  function applyImmediateHighlight(range, color) {
    if (window.CSS?.highlights && typeof Highlight !== 'undefined') {
      const current = CSS.highlights.get(`noetix-${color}`) || new Highlight(); current.add(range.cloneRange()); CSS.highlights.set(`noetix-${color}`, current);
    } else wrapRange(range, color);
  }
  let pendingHighlights = null;
  function restore(highlights) {
    pendingHighlights = Array.isArray(highlights) && highlights.length ? highlights : null;
    for (const color of colors) window.CSS?.highlights?.delete(`noetix-${color}`);
    for (const mark of document.querySelectorAll('mark[data-noetix-highlight]')) { const parent = mark.parentNode; if (!parent) continue; while (mark.firstChild) parent.insertBefore(mark.firstChild, mark); mark.remove(); }
    const ranges = Object.fromEntries(colors.map((color) => [color, []]));
    const combined = allTextNodes();
    for (const item of highlights || []) { if (!colors.includes(item.color)) continue; const range = findRange(item, combined); if (range) ranges[item.color].push(range); }
    for (const color of colors) if (ranges[color].length) {
      if (window.CSS?.highlights && typeof Highlight !== 'undefined') CSS.highlights.set(`noetix-${color}`, new Highlight(...ranges[color]));
      else for (const range of ranges[color]) wrapRange(range, color);
    }
  }

  function fetchAndRestoreHighlights(retryCount = 0) {
    chrome.runtime.sendMessage({ type: 'NOETIX_GET_PAGE_HIGHLIGHTS', url: location.href }, (response) => {
      if (chrome.runtime.lastError) return;
      const list = response?.highlights;
      if (!Array.isArray(list) || !list.length) return;
      pendingHighlights = list;
      const combined = allTextNodes();
      const hasMatches = list.some((item) => findRange(item, combined));
      if (hasMatches) {
        restore(list);
      } else if (retryCount < 4) {
        setTimeout(() => fetchAndRestoreHighlights(retryCount + 1), 350 * (retryCount + 1));
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => fetchAndRestoreHighlights(0), { once: true });
  } else {
    fetchAndRestoreHighlights(0);
  }
  window.addEventListener('load', () => fetchAndRestoreHighlights(0), { once: true });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'NOETIX_EXTRACT_PAGE') {
      const article = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
      const text = (article.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 160000);
      sendResponse({ url: location.href, title: document.querySelector('meta[property="og:title"]')?.content || document.title, text, error: text.length < 80 ? 'This page does not contain enough readable text for Noetix.' : undefined });
      return;
    }
    if (message?.type === 'NOETIX_GET_SELECTION') { sendResponse({ text: currentSelection() }); return; }
    if (message?.type === 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS') { restore(message.highlights); sendResponse({ ok: true }); }
  });
  let lastLocation = location.href;
  const reportNavigation = () => {
    if (lastLocation === location.href) return;
    lastLocation = location.href;
    pendingHighlights = null;
    chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_NAVIGATED', url: location.href, title: document.title });
    fetchAndRestoreHighlights(0);
  };
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function (...args) { const result = original.apply(this, args); queueMicrotask(reportNavigation); return result; };
  }
  window.addEventListener('popstate', reportNavigation);

  let restoreDebounce = 0;
  const onDomMutation = () => {
    reportNavigation();
    if (pendingHighlights && pendingHighlights.length) {
      clearTimeout(restoreDebounce);
      restoreDebounce = setTimeout(() => {
        const combined = allTextNodes();
        if (pendingHighlights.some((item) => findRange(item, combined))) {
          restore(pendingHighlights);
        }
      }, 200);
    }
  };
  new MutationObserver(onDomMutation).observe(document.documentElement, { childList: true, subtree: true });
})();
