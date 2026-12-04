"""STT server: FastAPI app with /health and the /ws streaming endpoint.

`app` (what uvicorn runs: `uvicorn app.main:app`) is built lazily so importing this module never needs the secret.
Tests call `create_app(settings, engine_factory)` directly.
"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, WebSocket

from .config import Settings, load_settings
from .engines.factory import EngineBuilder, EngineFactory
from .session import SessionManager

log = logging.getLogger("stt.main")


def create_app(settings: Optional[Settings] = None, engine_factory: Optional[EngineFactory] = None) -> FastAPI:
    settings = settings or load_settings()
    builder: Optional[EngineBuilder] = None
    if engine_factory is None:
        builder = EngineBuilder(settings)
        engine_factory = builder

    def is_ready() -> bool:
        return builder.ready if builder is not None else True

    manager = SessionManager(
        settings,
        engine_factory,
        is_ready=is_ready,
        model_name=builder.model_name if builder is not None else "test",
    )

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        task: Optional[asyncio.Task] = None
        if builder is not None:
            if builder.loads_quickly:
                await builder.load()
            else:
                # Model loading can take minutes the first time: serve /health (ready=false) meanwhile.
                task = asyncio.create_task(builder.load())
                task.add_done_callback(_log_load_failure)
        yield
        if task is not None and not task.done():
            task.cancel()

    app = FastAPI(title="venxa-stt-server", lifespan=lifespan)

    @app.get("/health")
    def health() -> dict:
        # Names and counts only. Never return the token secret or anything derived from it.
        return {
            "ok": True,
            "ready": is_ready(),
            "engine": settings.engine,
            "model": builder.model_name if builder is not None else "test",
            "device": builder.device if builder is not None else "none",
            "diarize": settings.diarize_enabled,
            "sessions": manager.active,
        }

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket) -> None:
        await manager.handle(ws)

    return app


def _log_load_failure(task: asyncio.Task) -> None:
    if not task.cancelled() and task.exception() is not None:
        log.error("model load failed: %s", task.exception())


_app: Optional[FastAPI] = None


def __getattr__(name: str):
    global _app
    if name == "app":
        if _app is None:
            _app = create_app()
        return _app
    raise AttributeError(name)
