export default defineContentScript({
  matches: ['https://www.youtube.com/watch*'],
  runAt: 'document_idle',
  main() {
    const buttonId = 'noetix-summarize-button';

    const injectButton = () => {
      const actions = document.querySelector('#top-level-buttons-computed');
      if (!actions || document.getElementById(buttonId)) return;

      const button = document.createElement('button');
      button.id = buttonId;
      button.type = 'button';
      button.textContent = '✦ Summarize';
      button.setAttribute('aria-label', 'Summarize with Noetix');
      button.style.cssText = 'border:0;border-radius:18px;padding:0 14px;height:36px;margin-left:8px;background:#4338ca;color:white;font:500 14px Roboto,Arial;cursor:pointer';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({ type: 'NOETIX_OPEN_AND_PROCESS' });
          if (!result?.ok) throw new Error(result?.error ?? 'Could not prepare Noetix.');
          window.alert('Video ready. Click the Noetix toolbar icon to open the panel and start processing.');
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Could not prepare Noetix.';
          window.alert(detail);
        } finally {
          button.disabled = false;
        }
      });
      actions.append(button);
    };

    const observer = new MutationObserver(injectButton);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    injectButton();
    window.addEventListener('yt-navigate-finish', injectButton);
  },
});
