"""One row per company on market-wide stock lists.

Some companies trade as two share classes (Alphabet GOOGL + GOOG): same
business, same earnings, same fair value, each quoted at the whole company's
market value. On a list of "the market" they take two rows and two slots. The owner
asked (2026-11-17) to show only the main class - GOOGL - everywhere.

`fold` drops the second class when its main class is on the same list. It is
used on market-wide lists only (Fair Value, Rankings, Screener, Themes, Compare
peers, Earnings week, QMI scanner, Watchlist Ideas). The user's OWN lists -
watchlists, positions, orders, alerts - are never folded, and a row the caller
marks as kept (held / watched) always stays.
"""
from __future__ import annotations

from typing import Callable, Iterable, TypeVar

T = TypeVar("T")

# second class -> main class (the one shown)
SECOND_CLASS = {
    "US.GOOG": "US.GOOGL", "US.FOX": "US.FOXA", "US.NWS": "US.NWSA", "US.BRK.A": "US.BRK.B",
    "US.UA": "US.UAA", "US.LEN.B": "US.LEN", "US.HEI.A": "US.HEI", "US.BF.A": "US.BF.B",
    "US.ZG": "US.Z", "US.LBRDA": "US.LBRDK", "US.FWONA": "US.FWONK", "US.MOG.B": "US.MOG.A",
}
_PAIR = {**SECOND_CLASS, **{v: k for k, v in SECOND_CLASS.items()}}


def sibling(code: str | None) -> str | None:
    """The same company's other share class, if it has one."""
    return _PAIR.get(code or "")


def _code(x) -> str:
    if isinstance(x, str):
        return x
    if isinstance(x, dict):
        return x.get("code") or ""
    return getattr(x, "code", "") or ""


def fold(items: Iterable[T], keep: Callable[[T], bool] | None = None, subject: str | None = None) -> list[T]:
    """`items` without second classes whose main class is also listed.

    keep: rows to leave alone whatever their class (held / watched).
    subject: the stock a peer list is FOR - it always stays, and its own other
    class is no peer of it (GOOG is not GOOGL's peer)."""
    items = list(items)
    have = {_code(x) for x in items}
    twin = sibling(subject)
    out = []
    for x in items:
        c = _code(x)
        if c == subject:
            out.append(x)
            continue
        if twin and c == twin:
            continue
        if keep is not None and keep(x):
            out.append(x)
            continue
        if SECOND_CLASS.get(c) in have:
            continue
        out.append(x)
    return out
