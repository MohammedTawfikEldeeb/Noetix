from collections.abc import AsyncIterator
import json

from app.schemas.summaries import CreateSummaryRequest
from app.services.llm.factory import get_llm_provider

SYSTEM_PROMPT = """You are Noetix, an accurate video learning assistant. Create an extensive, useful study summary using only claims supported by the supplied transcript. Never invent facts, examples, chapter titles, or timestamps. Write in the transcript's language.

Use these Markdown sections, in this order:
## Overview
Write one clear paragraph of 2–4 sentences (about 50–80 words) that explains the topic, central idea, and why it matters. Do not restate the whole video or repeat the conclusion.
## Key takeaways
Give 4–6 specific, actionable or memorable points. Start every bullet with a short bold label, followed by one concise sentence explaining it. Avoid repeating the overview or evidence section.
## Evidence and examples
Give 3–6 concise bullets with the strongest names, numbers, anecdotes, demonstrations, and concrete examples. Preserve qualifications and uncertainty. Omit unsupported categories and details already explained in the takeaways.
## Nuance and conclusion
In one short paragraph, capture the most important caveat or counterpoint and the overall conclusion. Omit this section only when the transcript contains no useful nuance.
## Chapters
End the summary with a Markdown table with columns Timestamp, Chapter, and What is covered. Include 5–10 meaningful chapters for a long video, fewer for a short one. Use timestamps that exist in the transcript, concise names, and brief coverage descriptions. Do not emit the table separator as visible prose.

Make the result skimmable and useful to reread. Prefer short paragraphs and concrete language. For a long video, aim for roughly 450–700 words across all sections; use less for a short video. Keep the chapters last. Do not mention that you are an AI or that you were given a transcript."""


async def stream_video_summary(request: CreateSummaryRequest) -> AsyncIterator[str]:
    transcript_text = "\n".join(
        f"[{int(segment.start_seconds // 60):02d}:{int(segment.start_seconds % 60):02d}] {segment.text}"
        for segment in request.transcript
    )
    if len(transcript_text) > 120_000:
        raise ValueError("This transcript is too long to summarize in one request.")

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": f"Video title: {request.video_title}\nVideo URL: {request.source_url}\n\nTranscript:\n{transcript_text}"},
    ]
    async for text in get_llm_provider().stream_chat(messages):
        yield text


async def suggest_video_questions(video_title: str, transcript: list[dict[str, object]]) -> list[dict[str, str]]:
    transcript_text = "\n".join(str(segment.get("text", "")).strip() for segment in transcript if segment.get("text"))
    if len(transcript_text) > 120_000:
        raise ValueError("This transcript is too long to create question suggestions.")

    messages = [
        {
            "role": "system",
            "content": (
                "Write simple, specific questions a learner can ask about this video. "
                "Use only names, topics, claims, or examples that actually appear in the transcript. "
                "Each question must be one short direct sentence of at most 12 words, in the transcript's dominant language. "
                "Ask three different questions about concrete video content. Avoid generic prompts, compound questions, "
                "and copying a full transcript sentence. Add a very short topic cue (2–6 words) for each. "
                "Good forms include ‘Who is …?’, ‘Why did …?’, and ‘What caused …?’; fill them with actual video details. "
                'Return only valid JSON in this shape: {"questions":[{"question":"... ?","context":"..."}]}.'
            ),
        },
        {
            "role": "user",
            "content": f"Video title: {video_title}\n\nTranscript:\n{transcript_text}",
        },
    ]
    response_parts: list[str] = []
    async for part in get_llm_provider().stream_chat(messages):
        response_parts.append(part)
    response_text = "".join(response_parts).strip()
    if not response_text:
        raise ValueError("The model returned no question suggestions.")
    if response_text.startswith("```"):
        response_text = response_text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    start, end = response_text.find("{"), response_text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("The model returned invalid question suggestions.")
    payload = json.loads(response_text[start : end + 1])
    raw_questions = payload.get("questions") if isinstance(payload, dict) else None
    if not isinstance(raw_questions, list):
        raise ValueError("The model returned invalid question suggestions.")

    questions: list[dict[str, str]] = []
    for item in raw_questions:
        if not isinstance(item, dict):
            continue
        question = str(item.get("question", "")).strip()
        context = str(item.get("context", "")).strip()
        if question.endswith(("?", "؟", "？")) and len(question.split()) <= 12 and len(question) <= 180 and context and len(context.split()) <= 6:
            questions.append({"question": question, "context": context})
        if len(questions) == 3:
            break
    if len(questions) != 3:
        raise ValueError("The model did not return three usable questions.")
    return questions
