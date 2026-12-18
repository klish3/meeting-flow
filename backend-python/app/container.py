"""Wires repositories, CRM adapter, audit log and extractor together for one app instance."""

from __future__ import annotations

import threading
from typing import Optional

from app.audit import AuditLog
from app.config import Settings, SharedData, load_shared
from app.crm.mock_crm import MockCrm
from app.extraction.base import Extractor
from app.logging import set_sensitive_fields
from app.repo.memory import Repos


def make_extractor(kind: str) -> Extractor:
    if kind == "claude":
        from app.extraction.claude import ClaudeExtractor

        return ClaudeExtractor()
    if kind != "mock":
        raise ValueError(f"Unknown EXTRACTOR {kind!r} (expected mock or claude)")
    from app.extraction.mock import MockExtractor

    return MockExtractor()


class Container:
    def __init__(self, settings: Settings, extractor: Optional[Extractor] = None):
        self.settings = settings
        self.shared: SharedData = load_shared(settings.shared_dir)
        set_sensitive_fields(self.shared.sensitive_keys)
        self.repos = Repos()
        self.crm = MockCrm(self.shared.seed["crm_records"], self.shared.fields_by_key)
        self.audit = AuditLog(self.repos.audit, self.shared.sensitive_keys)
        self.extractor: Extractor = extractor or make_extractor(settings.extractor)
        # Serialises state-changing use cases (in-memory POC; a DB would use transactions).
        self.lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        with self.lock:
            self.repos.load_seed(self.shared.seed)
            self.crm.reset()
