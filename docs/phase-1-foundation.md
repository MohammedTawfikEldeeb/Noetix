# Phase 1 — Extension foundation

## Implemented

- WXT, React, TypeScript, and Manifest V3 app boundary in `apps/extension`.
- Side panel with active source detection, processing/loading/error states, and configurable API base URL.
- Toolbar icon opens the panel using Chrome's action-click behavior.
- YouTube watch-page Summarize action relays the current source to the background worker, requests panel opening, and queues automatic processing.
- API request uses the Phase 0 `POST /api/v1/content/process` contract.
- FastAPI health endpoint and explicit Phase 2 placeholder for content processing.
- Separate backend and extension dependency/build configuration.

## Browser behavior

Chrome's Side Panel API is available on Chrome 114+; `sidePanel.open()` is available on Chrome 116+ and requires a user action. The injected action relays the click to the extension service worker. If the browser rejects the open request, the extension reports that the user can use the toolbar action. See [Chrome Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) and [Chrome extension messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging).

The API URL defaults to local development (`http://127.0.0.1:8000/api/v1`). HTTPS origins are requested as optional host permissions when configured. Production API deployment and permissions should be finalized before release.

## Not included yet

Phase 2 implements content extraction, URL validation, SSRF protections, YouTube metadata/caption retrieval, and the working content-processing endpoint. The current API placeholder intentionally reports that extraction is not implemented.
