from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, func, select, update

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import ChatMessage, ContentItem, Conversation
from app.db.session import get_user_session
from app.schemas.library import ChatMessageCreate
from app.services.content_store import transcript_for_content
from app.services.llm.base import LLMProviderError
from app.services.llm.factory import get_llm_provider

router = APIRouter(prefix="/chat", tags=["chat"])

CHAT_SYSTEM_PROMPT = """You are Noetix, a helpful assistant for learning from YouTube videos. Answer using the supplied transcript only. Say when the transcript does not contain enough information. Do not invent quotes or timestamps. Keep answers clear and grounded in the video."""


@router.get("/conversations")
async def list_conversations(
    content_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    async with get_user_session(user.id) as session:
        rows = list((await session.scalars(
            select(Conversation).where(Conversation.user_id == user.id, Conversation.content_id == content_id)
            .order_by(desc(Conversation.updated_at)).limit(50)
        )).all())
        return {"items": [{"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat()} for row in rows]}


@router.get("/conversations/{conversation_id}")
async def get_conversation(
    conversation_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    async with get_user_session(user.id) as session:
        conversation = await session.scalar(select(Conversation).where(
            Conversation.id == conversation_id, Conversation.user_id == user.id,
        ))
        if conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        messages = list((await session.scalars(
            select(ChatMessage).where(ChatMessage.conversation_id == conversation.id, ChatMessage.user_id == user.id)
            .order_by(ChatMessage.created_at)
        )).all())
        return {"id": str(conversation.id), "title": conversation.title, "messages": [
            {"id": str(message.id), "role": message.role, "body": message.body, "created_at": message.created_at.isoformat()}
            for message in messages
        ]}


@router.post("/{content_id}/messages", status_code=status.HTTP_201_CREATED)
async def create_chat_message(
    content_id: UUID,
    request: ChatMessageCreate,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    conversation_id = request.conversation_id or uuid4()
    async with get_user_session(user.id) as session:
        content = await session.scalar(select(ContentItem).where(ContentItem.id == content_id, ContentItem.user_id == user.id))
        if content is None:
            raise HTTPException(status_code=404, detail="Video is not in your library.")
        transcript, segments = await transcript_for_content(session, content_id, user.id)
        if transcript is None or not segments:
            raise HTTPException(status_code=409, detail="Load this video's transcript before starting a chat.")
        conversation = await session.scalar(select(Conversation).where(
            Conversation.id == conversation_id,
            Conversation.user_id == user.id,
            Conversation.content_id == content_id,
        )) if request.conversation_id else None
        if request.conversation_id and conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        previous_messages = list((await session.scalars(
            select(ChatMessage).where(ChatMessage.conversation_id == conversation_id, ChatMessage.user_id == user.id)
            .order_by(desc(ChatMessage.created_at)).limit(24)
        )).all()) if conversation else []
        video_title = content.title

    transcript_text = "\n".join(
        f"[{int(row.start_seconds // 60):02d}:{int(row.start_seconds % 60):02d}] {row.text}"
        for row in segments
    )
    transcript_text = transcript_text[:80_000]
    messages = [{"role": "system", "content": f"{CHAT_SYSTEM_PROMPT}\n\nVideo title: {video_title}\nTranscript:\n{transcript_text}"}]
    messages.extend({"role": row.role, "content": row.body} for row in reversed(previous_messages))
    messages.append({"role": "user", "content": request.body.strip()})
    try:
        answer: list[str] = []
        async for part in get_llm_provider().stream_chat(messages):
            answer.append(part)
        response_text = "".join(answer).strip()
    except (LLMProviderError, ValueError) as error:
        raise HTTPException(status_code=503, detail="The video assistant is temporarily unavailable.") from error
    if not response_text:
        raise HTTPException(status_code=502, detail="The assistant returned an empty response.")
    if len(response_text) > 20_000:
        response_text = response_text[:20_000]

    async with get_user_session(user.id) as session:
        content_exists = await session.scalar(select(ContentItem.id).where(ContentItem.id == content_id, ContentItem.user_id == user.id))
        if content_exists is None:
            raise HTTPException(status_code=404, detail="Video is no longer in your library.")
        conversation = await session.scalar(select(Conversation).where(
            Conversation.id == conversation_id, Conversation.user_id == user.id, Conversation.content_id == content_id,
        ))
        if conversation is None:
            conversation = Conversation(id=conversation_id, user_id=user.id, content_id=content_id, title=request.body.strip()[:255])
            session.add(conversation)
            await session.flush()
        session.add_all([
            ChatMessage(user_id=user.id, conversation_id=conversation_id, role="user", body=request.body.strip()),
            ChatMessage(user_id=user.id, conversation_id=conversation_id, role="assistant", body=response_text),
        ])
        await session.execute(update(Conversation).where(Conversation.id == conversation_id).values(updated_at=func.now()))
    return {
        "conversation_id": str(conversation_id),
        "user_message": request.body.strip(),
        "assistant_message": response_text,
    }
