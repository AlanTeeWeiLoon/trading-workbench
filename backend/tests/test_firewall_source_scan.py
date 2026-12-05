"""Firewall layer 5: static guarantees about the backend source.

Model: reads may target paper or the live account (read-only); ORDER calls
may only ever target the paper account. If any of these fail, the firewall
has been weakened — do not run the app until they pass again.
"""
import re
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
APP_DIR = BACKEND_DIR / "app"

# The SDK's account-unlock call is mandatory before any LIVE order and
# unnecessary for paper — its absence means OpenD rejects live orders.
# It must never appear anywhere in backend source.
UNLOCK_TOKEN = "unlock_trade"

# Only the choke point + firewall may import the SDK or name the live env.
ALLOWED_MOOMOO_IMPORTERS = {"moomoo_client.py", "safety.py"}
LIVE_ENV_TOKENS = ("TrdEnv.REAL", "'REAL'", '"REAL"')

# Order-mutating SDK attributes: choke point only, and every use must be
# wrapped in _paper_trade_call (which re-verifies paper env + paper acc_id).
ORDER_ATTRS = ("_trd_ctx.place_order", "_trd_ctx.modify_order")

IMPORT_RE = re.compile(r"^\s*(?:from|import)\s+moomoo\b", re.MULTILINE)


def _sources(root: Path):
    files = sorted(root.rglob("*.py"))
    assert files, f"no sources found under {root}"
    return [(p, p.read_text(encoding="utf-8")) for p in files]


def test_no_unlock_call_anywhere():
    for root in (APP_DIR, BACKEND_DIR / "scripts"):
        for path, text in _sources(root):
            assert UNLOCK_TOKEN not in text, f"forbidden token in {path}"


def test_moomoo_imports_confined_to_choke_point():
    for path, text in _sources(APP_DIR):
        if IMPORT_RE.search(text):
            assert path.name in ALLOWED_MOOMOO_IMPORTERS, (
                f"{path} imports moomoo; only {sorted(ALLOWED_MOOMOO_IMPORTERS)} may"
            )


def test_live_env_tokens_confined_to_choke_point():
    for path, text in _sources(APP_DIR):
        if path.name in ALLOWED_MOOMOO_IMPORTERS:
            continue
        for token in LIVE_ENV_TOKENS:
            assert token not in text, f"live-env token {token!r} found in {path}"


def test_order_calls_only_in_choke_point_and_gated():
    for path, text in _sources(APP_DIR):
        for attr in ORDER_ATTRS:
            if path.name != "moomoo_client.py":
                assert attr not in text, f"order-mutating SDK call in {path}"
                continue
            for m in re.finditer(re.escape(attr), text):
                preceding = text[max(0, m.start() - 80) : m.start()]
                assert "_paper_trade_call(" in preceding, (
                    f"{attr} in moomoo_client.py is not wrapped in _paper_trade_call"
                )


def test_env_files_cannot_configure_trd_env():
    for env_file in (BACKEND_DIR / ".env.example", BACKEND_DIR / ".env"):
        if env_file.exists():
            content = env_file.read_text(encoding="utf-8")
            assert "TRD_ENV" not in content, f"{env_file} must not define TRD_ENV"
