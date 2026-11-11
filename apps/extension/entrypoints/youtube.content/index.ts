export default defineContentScript({
  matches: ['https://www.youtube.com/watch*'],
  runAt: 'document_idle',
  main() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type !== 'NOETIX_READ_VIDEO_CONTEXT') return;
      const transcript = [...document.querySelectorAll('ytd-transcript-segment-renderer')].flatMap((row) => {
        const text = row.querySelector('.segment-text')?.textContent?.trim();
        const timestamp = row.querySelector('.segment-timestamp')?.textContent?.trim() ?? '0:00';
        if (!text) return [];
        const start_seconds = timestamp.split(':').reduce((total, part) => total * 60 + Number(part), 0);
        return [{ text, start_seconds, duration_seconds: null }];
      });
      sendResponse({ title: document.querySelector('h1 yt-formatted-string')?.textContent?.trim() ?? document.title, author: document.querySelector('#channel-name a')?.textContent?.trim() ?? null, transcript });
    });
  },
});
