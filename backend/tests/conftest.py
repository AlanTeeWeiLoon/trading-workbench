import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# Tests never touch data/cache.db: point the app at a throwaway DB before any
# app module is imported (config reads DB_PATH once, at import).
_TEST_DB_DIR = tempfile.mkdtemp(prefix="trading-tests-")
os.environ["DB_PATH"] = str(Path(_TEST_DB_DIR) / "cache.db")

import pytest


def pytest_configure(config):
    config.addinivalue_line("markers", "real_toggle: use the saved strategy on/off switch (default: every strategy on)")
    from app.db.database import init_db

    init_db()


@pytest.fixture(autouse=True)
def _all_strategies_on(request, monkeypatch):
    """Tests written per Bounce variant run with every variant ON (and the
    strict Bounce as the chart marker, the pre-switch behaviour), so they never
    depend on the real DB's Preferences. Mark a test `real_toggle` to test the
    switch itself."""
    if request.node.get_closest_marker("real_toggle"):
        return
    from app.services import strategy_toggle as T

    monkeypatch.setattr(T, "active_bounce", lambda session=None: "bounce")
    monkeypatch.setattr(T, "is_on", lambda strategy_id, session=None, active=False: True)
    monkeypatch.setattr(T, "only_on", lambda ids, session=None: list(ids))
    monkeypatch.setattr(T, "off_ids", lambda session=None: set())
