from __future__ import annotations

import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.config.settings import settings
from app.db.models import IntegrationConnection, OAuthState
from app.db.session import get_system_session, get_user_session
from app.services.integrations.notion_oauth import build_authorize_url, exchange_code
from app.services.integrations.token_crypto import encrypt_token

router = APIRouter(prefix="/integrations/notion", tags=["integrations"])


def _state_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


@router.post("/connect")
async def connect_notion(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, str]:
    state = secrets.token_urlsafe(32)
    await db.execute(delete(OAuthState).where(OAuthState.expires_at <= datetime.now(UTC)))
    db.add(OAuthState(
        user_id=user.id,
        provider="notion",
        state_hash=_state_hash(state),
        expires_at=datetime.now(UTC) + timedelta(minutes=10),
    ))
    await db.flush()
    return {"authorize_url": build_authorize_url(state)}


@router.get("/callback", response_class=HTMLResponse)
async def notion_callback(code: str | None = None, state: str | None = None, error: str | None = None) -> HTMLResponse:
    web_base = settings.web_app_base_url.rstrip("/")
    cancel_url_js = json.dumps(f"{web_base}/account/preferences?notion_error=cancelled&handoff=1#integrations")
    success_url_js = json.dumps(f"{web_base}/account/preferences?notion_connected=1&handoff=1#integrations")

    if error or not code or not state or len(state) > 256 or len(code) > 4096:
        return HTMLResponse(
            f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Notion Connection</title></head><body>
<p>Notion connection was cancelled or could not be completed. Return to Noetix and try again.</p>
<script>if (!window.opener) {{ window.location.replace({cancel_url_js}); }}</script>
</body></html>""",
            status_code=400,
        )
    async with get_system_session() as session:
        oauth_state = await session.scalar(select(OAuthState).where(
            OAuthState.provider == "notion",
            OAuthState.state_hash == _state_hash(state),
            OAuthState.consumed_at.is_(None),
            OAuthState.expires_at > datetime.now(UTC),
        ).with_for_update())
        if oauth_state is None:
            return HTMLResponse(
                f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Notion Connection</title></head><body>
<p>This Notion connection link has expired or was already used. Return to Noetix and try again.</p>
<script>if (!window.opener) {{ window.location.replace({cancel_url_js}); }}</script>
</body></html>""",
                status_code=400,
            )
        oauth_state.consumed_at = datetime.now(UTC)
        user_id = oauth_state.user_id

    result = await exchange_code(code)
    access_token = str(result["access_token"])
    workspace_id = str(result["workspace_id"])
    expires_in = result.get("expires_in")
    token_expires_at = datetime.now(UTC) + timedelta(seconds=int(expires_in)) if expires_in else None
    values = {
        "user_id": user_id,
        "provider": "notion",
        "provider_account_id": workspace_id,
        "workspace_name": str(result.get("workspace_name") or "Notion workspace")[:255],
        "encrypted_access_token": encrypt_token(access_token),
        "encrypted_refresh_token": encrypt_token(str(result["refresh_token"])) if result.get("refresh_token") else None,
        "token_expires_at": token_expires_at,
        "scopes": result.get("scope", "").split() if isinstance(result.get("scope"), str) else [],
        "status": "active",
        "connected_at": datetime.now(UTC),
    }
    statement = insert(IntegrationConnection).values(**values).on_conflict_do_update(
        constraint="uq_integration_connections_user_provider",
        set_={key: value for key, value in values.items() if key not in {"user_id", "provider"}},
    )
    async with get_user_session(user_id) as session:
        await session.execute(statement)
    html_content = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Notion Connected</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #fcf9f4; color: #1c1c19; }}
    .card {{ text-align: center; padding: 36px 44px; background: #ffffff; border-radius: 16px; border: 1px solid #e5e2dd; box-shadow: 0 8px 30px rgba(0,0,0,0.06); max-width: 440px; }}
    h2 {{ margin: 0 0 10px; color: #006c46; font-size: 22px; font-weight: 600; }}
    p {{ margin: 0 0 16px; color: #434655; font-size: 14px; line-height: 1.5; }}
    .badge {{ display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 99px; background: #dcfce7; color: #15803d; font-size: 12px; font-weight: 600; }}
  </style>
</head>
<body>
  <div class="card">
    <div style="font-size: 36px; margin-bottom: 12px;">✓</div>
    <h2>Notion Connected!</h2>
    <p>Your workspace is now securely linked to Noetix. Returning to Noetix...</p>
    <div class="badge">Connection Active</div>
  </div>
  <script>
    if (!window.opener) {{
      window.location.replace({success_url_js});
    }} else {{
      try {{
        window.opener.postMessage({{ type: 'NOETIX_NOTION_CONNECTED' }}, '*');
      }} catch(e) {{}}
      try {{
        localStorage.setItem('noetix_notion_connected_at', String(Date.now()));
      }} catch(e) {{}}
      try {{
        const bc = new BroadcastChannel('noetix_integrations');
        bc.postMessage({{ type: 'NOETIX_NOTION_CONNECTED' }});
        bc.close();
      }} catch(e) {{}}
      setTimeout(() => {{
        try {{ window.close(); }} catch(e) {{}}
      }}, 1200);
    }}
  </script>
</body>
</html>"""
    return HTMLResponse(html_content)


@router.get("")
async def get_notion_connection(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    connection = await db.scalar(select(IntegrationConnection).where(
        IntegrationConnection.user_id == user.id,
        IntegrationConnection.provider == "notion",
        IntegrationConnection.status == "active",
    ))
    if connection is None:
        return {"connected": False}
    return {"connected": True, "workspace_name": connection.workspace_name}


# GET /pages and PUT /target were removed, along with the target page in this
# response: exports build their own Noetix/<section>/<name>/ chain and ignore
# target_page_id, so the destination picker only ever set a value nothing read.


@router.delete("")
async def disconnect_notion(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, str]:
    connection = await db.scalar(select(IntegrationConnection).where(
        IntegrationConnection.user_id == user.id,
        IntegrationConnection.provider == "notion",
    ))
    if connection is not None:
        await db.delete(connection)
    return {"status": "disconnected"}
