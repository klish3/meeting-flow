"""Configuration from environment variables, and loaders for the shared data files.

Env:
  APP_ENV         development (default) | production. Dev endpoints are disabled in production.
  EXTRACTOR       mock (default) | claude
  PORT            8000 (used by `python -m app`; uvicorn's --port wins otherwise)
  CORS_ORIGINS    comma-separated, default http://localhost:5173
  SHARED_DIR      path to the shared/ folder, default ../shared relative to this package
  SYNC_BACKOFF_MS backoff between CRM retries, default 50
  SYNC_MAX_ATTEMPTS default 3
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

DEFAULT_SHARED_DIR = Path(__file__).resolve().parent.parent.parent / "shared"


@dataclass(frozen=True)
class Settings:
    app_env: str = "development"
    extractor: str = "mock"
    port: int = 8000
    cors_origins: tuple[str, ...] = ("http://localhost:5173",)
    shared_dir: Path = DEFAULT_SHARED_DIR
    sync_backoff_ms: int = 50
    sync_max_attempts: int = 3

    @property
    def dev_endpoints_enabled(self) -> bool:
        return self.app_env != "production"

    @classmethod
    def from_env(cls) -> "Settings":
        origins = os.environ.get("CORS_ORIGINS", "http://localhost:5173")
        return cls(
            app_env=os.environ.get("APP_ENV", "development"),
            extractor=os.environ.get("EXTRACTOR", "mock"),
            port=int(os.environ.get("PORT", "8000")),
            cors_origins=tuple(o.strip() for o in origins.split(",") if o.strip()),
            shared_dir=Path(os.environ.get("SHARED_DIR", str(DEFAULT_SHARED_DIR))),
            sync_backoff_ms=int(os.environ.get("SYNC_BACKOFF_MS", "50")),
            sync_max_attempts=int(os.environ.get("SYNC_MAX_ATTEMPTS", "3")),
        )


@dataclass(frozen=True)
class SharedData:
    fields: list[dict[str, Any]]
    seed: dict[str, Any]
    fields_by_key: dict[str, dict[str, Any]] = field(default_factory=dict)

    @property
    def sensitive_keys(self) -> frozenset[str]:
        return frozenset(f["key"] for f in self.fields if f.get("sensitive"))


def load_shared(shared_dir: Path) -> SharedData:
    catalog = json.loads((shared_dir / "field-catalog.json").read_text(encoding="utf-8"))
    seed = json.loads((shared_dir / "seed.json").read_text(encoding="utf-8"))
    fields = catalog["fields"]
    return SharedData(fields=fields, seed=seed, fields_by_key={f["key"]: f for f in fields})
