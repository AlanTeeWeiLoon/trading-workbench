"""Firewall layer 3: startup account selection + kill-switch.

Orders are only ever sent to a SIMULATE (paper) account, so startup must pin
one — no paper account visible, an unreachable gateway, or a PAPER_ACC_ID
that is not paper terminates the process before a single request is served.

A live account may ADDITIONALLY be attached for READ-ONLY analysis. It is
optional, never receives order calls (see MoomooClient._paper_trade_call),
and the account-unlock call OpenD requires before any live order does not
exist in this codebase.
"""
from __future__ import annotations

import logging

import pandas as pd
from moomoo import TrdEnv

log = logging.getLogger("safety")


def select_accounts(
    client,
    paper_pref: int = 0,
    real_pref: int = 0,
    allow_real: bool = True,
) -> tuple[int, int | None]:
    """Return (paper_acc_id, real_acc_id | None) or terminate (SystemExit)."""
    accounts: pd.DataFrame = client.get_acc_list()

    sims = accounts[accounts["trd_env"] == TrdEnv.SIMULATE]
    lives = accounts[accounts["trd_env"] == TrdEnv.REAL]

    # --- paper account: mandatory, orders route here -----------------------
    if sims.empty:
        log.critical(
            "FIREWALL: no SIMULATE account visible via OpenD — refusing to start."
        )
        raise SystemExit(1)

    if paper_pref:
        chosen = sims[sims["acc_id"] == paper_pref]
        if chosen.empty:
            log.critical(
                "FIREWALL: PAPER_ACC_ID=%s is not a SIMULATE account — refusing to start.",
                paper_pref,
            )
            raise SystemExit(1)
        paper_id = int(chosen.iloc[0]["acc_id"])
    else:
        paper_id = int(sims.iloc[0]["acc_id"])

    # Explicit final re-check of the pinned paper row, per spec.
    pinned = accounts[accounts["acc_id"] == paper_id]
    if pinned.empty or (pinned["trd_env"] != TrdEnv.SIMULATE).any():
        log.critical(
            "FIREWALL: pinned account %s failed the SIMULATE check — refusing to start.",
            paper_id,
        )
        raise SystemExit(1)

    # --- live account: optional, read-only ---------------------------------
    real_id: int | None = None
    if allow_real:
        if real_pref:
            chosen = lives[lives["acc_id"] == real_pref]
            if chosen.empty:
                log.critical(
                    "FIREWALL: REAL_ACC_ID=%s is not a live account visible via "
                    "OpenD — refusing to start with a misconfigured pin.",
                    real_pref,
                )
                raise SystemExit(1)
            real_id = int(chosen.iloc[0]["acc_id"])
        elif not lives.empty:
            real_id = int(lives.iloc[0]["acc_id"])

    if real_id is not None and real_id == paper_id:
        log.critical("FIREWALL: paper and live pins collide (%s) — refusing to start.", real_id)
        raise SystemExit(1)

    log.warning(
        "FIREWALL: orders pinned to paper account %s (SIMULATE). %s",
        paper_id,
        (
            f"Live account {real_id} attached READ-ONLY (no unlock call exists; "
            "OpenD blocks any live order from this session)."
            if real_id is not None
            else "No live account attached."
        ),
    )
    return paper_id, real_id
