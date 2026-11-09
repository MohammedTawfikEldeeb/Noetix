# Phase 0 — Audit and setup

## Repository audit

The repository started with product planning, agent guidance, a README, and eight Stitch-exported HTML screens with PNG previews. No application code, dependency manifests, or existing API implementation was present. The Stitch workspace is ignored by Git as generated design material; retain source exports locally as the visual reference.

## Screen inventory

| Screen | Intended role |
| --- | --- |
| `extension_home_synapse_ai` | Main side panel / home |
| `webpage_intelligence_synapse_ai` | Webpage insights |
| `video_summary_ai_knowledge_assistant` | Video summary |
| `video_ai_chat_synapse_ai` | Contextual video chat |
| `synchronized_transcript_chrome_extension` | Timestamped transcript |
| `timestamped_notes_chrome_extension` | Timestamped notes |
| `floating_text_selection_toolbar_synapse_ai` | Selected-text actions |
| `error_and_empty_states_synapse_ai` | Empty, loading, and error states |

These are screen references, not a component library. Reusable components and exact interactions should be confirmed while implementing the extension. Preserve their structure and translate styling to the approved Noetix identity.

## Initial API contract

The first processing interface is documented in [`api/openapi.yaml`](api/openapi.yaml). It defines `POST /api/v1/content/process` for YouTube and webpage sources, synchronous results, normalized source metadata, transcript segments, and a stable error envelope. This provides one contract for both extension and backend. Generate or validate client types from this file when implementation begins.

## Provider decisions

- LLM routing: use LiteLLM as the model routing/management layer, with Groq and OpenRouter as candidate providers. Keep provider, model, and routing policy configurable. Select defaults after evaluating quality, cost, latency, language, and context needs.
- YouTube transcripts: FreeTranscriptAPI is the initial REST provider. Anonymous use is documented as 20 requests/hour/IP; signup keys include credits. Keep an optional provider key on the backend and handle quota/rate-limit errors.
- Web extraction: `trafilatura` as specified in the product plan.

These are architecture preferences, not claims that providers have been provisioned or tested. LiteLLM should sit behind the backend provider interface; secrets belong only in backend environment variables. Reference: [LiteLLM documentation](https://docs.litellm.ai/).

## Environment setup

See `.env.example` and `apps/backend/.env.example`. They contain placeholders only. Never copy real credentials into tracked files.

## Next phase

Phase 1 can create the WXT extension and FastAPI skeleton around the agreed contract. Keep extension and backend dependency/build workflows independently manageable.
