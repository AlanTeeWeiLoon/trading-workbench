"""
Step 1 - verify connection to local moomoo OpenD and list PAPER (SIMULATE) accounts.

Read-only: get_global_state() + get_acc_list(). Never unlocks trading, never orders.
Prereq: moomoo OpenD installed, logged in, listening on 127.0.0.1:11111 (default).
Usage:  python scripts/verify_connection.py [--host 127.0.0.1] [--port 11111]
"""
from __future__ import annotations

import argparse
import socket
import sys
from importlib.metadata import version as pkg_version

from moomoo import (
    RET_OK,
    OpenQuoteContext,
    OpenSecTradeContext,
    SecurityFirm,
    SysConfig,
    TrdEnv,
    TrdMarket,
)

# moomoo Singapore account -> FUTUSG. (US=FUTUINC, AU=FUTUAU, HK=FUTUSECURITIES)
SECURITY_FIRM = SecurityFirm.FUTUSG
FILTER_MARKET = TrdMarket.US   # market whose accounts to list; HK also has paper support


def fail(msg: str) -> None:
    print(f"\nFAILED: {msg}")
    sys.exit(1)


def check_port(host: str, port: int) -> None:
    """Fail fast if OpenD's socket is unreachable — the SDK retries forever."""
    try:
        with socket.create_connection((host, port), timeout=3.0):
            return
    except OSError as exc:
        fail(
            f"Nothing is listening on {host}:{port} ({exc}).\n"
            "  -> Is moomoo OpenD installed, RUNNING and logged in?\n"
            "  -> Download it from moomoo.com -> OpenAPI (it is a separate app "
            "from the moomoo desktop client)."
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=11111)
    args = parser.parse_args()

    try:
        SysConfig.set_all_thread_daemon(True)   # SDK worker threads won't block exit
    except Exception:
        pass

    print(f"moomoo-api SDK version : {pkg_version('moomoo-api')}")
    print(f"Target OpenD gateway   : {args.host}:{args.port}\n")

    check_port(args.host, args.port)

    # 1) Is OpenD alive and logged in?
    quote_ctx = OpenQuoteContext(host=args.host, port=args.port)
    try:
        ret, state = quote_ctx.get_global_state()
        if ret != RET_OK:
            fail(f"Cannot reach OpenD: {state}\n"
                 "  -> Is moomoo OpenD installed, RUNNING and logged in?\n"
                 "  -> Download it from moomoo.com -> OpenAPI (it is a separate app "
                 "from the moomoo desktop client).")
        print("OpenD is up.")
        print(f"  OpenD version : {state.get('server_ver')}")
        print(f"  quote login   : {state.get('qot_logined')}")
        print(f"  trade login   : {state.get('trd_logined')}")
    finally:
        quote_ctx.close()

    # 2) List trading accounts; keep only SIMULATE
    trd_ctx = OpenSecTradeContext(
        filter_trdmarket=FILTER_MARKET,
        host=args.host,
        port=args.port,
        security_firm=SECURITY_FIRM,
    )
    try:
        ret, accounts = trd_ctx.get_acc_list()   # SDK name for "Trd_GetAccList"
        if ret != RET_OK:
            fail(f"get_acc_list() error: {accounts}")

        paper = accounts[accounts["trd_env"] == TrdEnv.SIMULATE]
        real = accounts[accounts["trd_env"] != TrdEnv.SIMULATE]

        print(f"\nAccounts visible : {len(accounts)}")
        print(f"  PAPER (SIMULATE): {len(paper)}   <- the ONLY accounts orders can go to")
        print(f"  REAL            : {len(real)}   <- read-only analysis only (no trade-unlock call exists in this codebase)")

        if paper.empty:
            fail("No SIMULATE accounts found. Activate Paper Trading once in the "
                 "moomoo app, then re-run.")

        cols = [c for c in ("acc_id", "trd_env", "acc_type", "sim_acc_type",
                            "security_firm", "card_num") if c in paper.columns]
        print("\n=== PAPER TRADING ACCOUNTS ===")
        print(paper[cols].to_string(index=False))
        print("\nOK: connection verified. Note the acc_id the dashboard should pin.")
    finally:
        trd_ctx.close()


if __name__ == "__main__":
    main()
