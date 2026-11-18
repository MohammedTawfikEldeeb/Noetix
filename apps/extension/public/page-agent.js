(() => {
  if (window.__noetixPageAgent) return;
  window.__noetixPageAgent = true;
  const colors = ['blue', 'yellow', 'green', 'pink'];
  const style = document.createElement('style');
  style.textContent = `::highlight(noetix-blue){background:#9ec5ff;color:inherit}::highlight(noetix-yellow){background:#ffe58d;color:inherit}::highlight(noetix-green){background:#a9e7c0;color:inherit}::highlight(noetix-pink){background:#ffc0d3;color:inherit}`;
  (document.head || document.documentElement).appendChild(style);
  const host = document.createElement('div'); host.id = 'noetix-selection-ui';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>:host{all:initial;position:fixed;z-index:2147483647;display:none;font:13px/1.3 Arial,sans-serif;color:#263246}*{box-sizing:border-box}.bar{display:flex;align-items:center;gap:3px;padding:5px;border:1px solid #e6e7ec;border-radius:11px;background:#fffdf9;box-shadow:0 7px 24px #10182830;white-space:nowrap}.btn{height:30px;display:flex;align-items:center;gap:5px;padding:0 9px;border:0;border-radius:7px;background:transparent;color:#30394a;font:500 11px Arial,sans-serif;cursor:pointer}.btn:hover{background:#eef2ff;color:#2458cf}.palette{display:none;align-items:center;gap:4px;padding-left:5px;border-left:1px solid #e8e8ec}.palette.open{display:flex}.swatch{width:20px;height:20px;border:1px solid #ffffff;border-radius:50%;box-shadow:0 0 0 1px #d5d8df;cursor:pointer}.blue{background:#7cb3ff}.yellow{background:#ffdc69}.green{background:#71d09a}.pink{background:#f39ab8}.label{font-size:11px}</style><div class="bar"><button class="btn" data-action="highlight"><span>✦</span><span class="label">Highlight</span></button><div class="palette">${colors.map((c) => `<button class="swatch ${c}" data-color="${c}" title="${c} highlight" aria-label="${c} highlight"></button>`).join('')}</div><button class="btn" data-action="summary">✧ <span class="label">Summarize</span></button><button class="btn" data-action="note">▤ <span class="label">Note</span></button><button class="btn" data-action="chat">◌ <span class="label">Ask</span></button></div>`;
  document.documentElement.appendChild(host);
  const palette = shadow.querySelector('.palette');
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
    if (action === 'highlight' && color && activeRange) applyImmediateHighlight(activeRange, color);
    chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', action, selectedText: activeSelection, anchorData: anchorFor(activeSelection), color });
    hide();
  }
  function hide() { host.style.display = 'none'; palette.classList.remove('open'); }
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
  document.addEventListener('scroll', () => { if (host.style.display !== 'none') place(); }, true);
  shadow.addEventListener('pointerdown', (event) => { if (event.target.closest('button')) event.preventDefault(); });
  shadow.addEventListener('click', (event) => {
    const button = event.target.closest('button'); if (!button) return;
    const action = button.dataset.action;
    if (action === 'highlight') { palette.classList.toggle('open'); return; }
    if (button.dataset.color) { emit('highlight', button.dataset.color); return; }
    if (action) emit(action);
  });

  function allTextNodes() {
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
  const colorHex = { blue: '#9ec5ff', yellow: '#ffe58d', green: '#a9e7c0', pink: '#ffc0d3' };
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
  function restore(highlights) {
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
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'NOETIX_EXTRACT_PAGE') {
      const article = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
      const text = (article.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 160000);
      sendResponse({ url: location.href, title: document.querySelector('meta[property="og:title"]')?.content || document.title, text, error: text.length < 80 ? 'This page does not contain enough readable text for Noetix.' : undefined });
      return;
    }
    if (message?.type === 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS') { restore(message.highlights); sendResponse({ ok: true }); }
  });
  let lastLocation = location.href;
  const reportNavigation = () => {
    if (lastLocation === location.href) return;
    lastLocation = location.href;
    chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_NAVIGATED', url: location.href, title: document.title });
  };
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function (...args) { const result = original.apply(this, args); queueMicrotask(reportNavigation); return result; };
  }
  window.addEventListener('popstate', reportNavigation);
  new MutationObserver(reportNavigation).observe(document.documentElement, { childList: true, subtree: true });
})();
