"""Application settings.

THE SAFETY CONSTANT LIVES HERE:

    TRD_ENV = "SIMULATE"

It is a frozen module-level constant, deliberately NOT read from the
environment or .env — no configuration can flip this app to live trading.
`app.moomoo_client` cross-checks it against the SDK's TrdEnv.SIMULATE at
import time and refuses to load on any mismatch.

This module does not import `moomoo`; only moomoo_client.py and safety.py
are allowed to (enforced by tests/test_firewall_source_scan.py).
"""
from __future__ import annotations

from pathlib import Path
from typing import Final, Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

# Hardcoded paper-trading environment. Must equal moomoo TrdEnv.SIMULATE.
TRD_ENV: Final[str] = "SIMULATE"

BACKEND_DIR: Final[Path] = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    # Demo mode: no OpenD, no broker account. Synthetic market data from
    # app/demo_client.py, orders disabled. For trying the app out.
    demo_mode: bool = False

    opend_host: str = "127.0.0.1"
    opend_port: int = 11111
    security_firm: Literal["FUTUSG", "FUTUINC", "FUTUAU", "FUTUSECURITIES"] = "FUTUSG"
    # HK removed by request — re-add to this Literal (and moomoo_client
    # _MARKETS) if HK trading is ever needed.
    trd_market: Literal["US"] = "US"
    paper_acc_id: int = 0  # 0 = auto-pick the first SIMULATE account
    # Live margin account, READ-ONLY (analysis only; orders can never route
    # here — see moomoo_client._paper_trade_call). 0 = auto-pick first live acc.
    real_acc_id: int = 0
    enable_real_readonly: bool = True
    ledger_lookback_days: int = 365
    db_path: str = "data/cache.db"  # relative to backend/
    # Display conversion for P&L figures (US trades settle in USD).
    usd_sgd_rate: float = 1.30
    # Capital base (USD) for the account yield % line — your net deposits
    # (real) / starting virtual cash (paper). 0 disables the yield line.
    base_capital_paper: float = 0.0
    base_capital_real: float = 0.0
    # Folder a sync client (OneDrive, Google Drive) already watches — Notes
    # export writes Markdown + images here. Empty disables the feature.
    note_export_dir: str = ""

    # Outbound email (used by the Learn page's "Email PDF to me" button, and any
    # future email export). Gmail: host=smtp.gmail.com, port=465, user=<you>,
    # pass=<a 16-char App Password, NOT your login password>. Empty host/user/pass
    # disables every email button. smtp_to defaults to smtp_user.
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_to: str = ""

    @property
    def email_ready(self) -> bool:
        return bool(self.smtp_host and self.smtp_user and self.smtp_pass)

    @property
    def email_to(self) -> str:
        return self.smtp_to or self.smtp_user


settings = Settings()
DB_FILE: Final[Path] = (BACKEND_DIR / settings.db_path).resolve()
