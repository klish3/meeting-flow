from __future__ import annotations

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.config import DEFAULT_SHARED_DIR, Settings, load_shared
from app.container import Container
from app.main import create_app

SHARED = DEFAULT_SHARED_DIR
TRANSCRIPTS = SHARED / "transcripts"


def transcript(name: str) -> str:
    return (TRANSCRIPTS / name).read_text(encoding="utf-8")


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def settings() -> Settings:
    return replace(Settings(), sync_backoff_ms=0)


@pytest.fixture
def shared():
    return load_shared(SHARED)


@pytest.fixture
def ctx(settings) -> Container:
    return Container(settings)


@pytest.fixture
def client(settings) -> TestClient:
    return TestClient(create_app(settings))


@pytest.fixture
def T():
    return transcript


@pytest.fixture
def H():
    return auth
