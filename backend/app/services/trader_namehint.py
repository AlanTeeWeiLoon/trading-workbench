"""The letters of a blurred name that Mentor's mosaic leaves visible.

His holdings stories blur a new stock's ticker and most of its company name,
but the end of the name line often survives: the 300 @ 121.30 pick of
2026-11-11 showed "sd..." (the screen reader keeps it as `name_hint`). Two uses:

* **Odds** (`name_lr`): a candidate whose full name contains those letters is
  far more likely than one whose name doesn't. The strength comes from how rare
  the letters are among every listed US name (`rate`): "sd" is in ~5% of them,
  so a name that has it is worth up to (1 - READ_ERR) / 0.05 = 18 : 1, and one
  that lacks it READ_ERR / 0.95 ≈ 1 : 10 (the read can be wrong). Averaged over
  a random stock the factor is 1, so the "a stock not on the list" bucket needs
  no change.
* **Sweep** (`sweep`): the stock screen never lists ETFs, and the pick may be
  one (NOWL, a 2x ServiceNow ETF, 2026-10-08). Every listed stock or ETF whose
  name has the letters and whose price is near his cost joins the pool.
  Snapshots only, no history quota.

The names come from moomoo's static basic info (`MoomooClient.us_names`), whose
persisted copy (api_cache) is read here without a client.
"""
from __future__ import annotations

import json
import re

from ..db.models import TraderPending

READ_ERR = 0.1  # chance the visible letters were misread / belong to another row
LR_CAP = 20.0
MIN_LETTERS = 2  # anywhere in the name; a cut-off hint ("l...") may be one letter
NAME_SCORE = 70  # decoder prior (0-100) for a name-swept candidate: an average pool name
SWEEP_BAND = 0.10  # price within ±10% of his cost or a story price
SWEEP_MAX = 6  # names added per refresh (each costs daily bars = history quota)

# He trades common stocks and ETFs, never these - 567 of the 2,219 names that
# fit "L..." were preferreds / notes and four of them took every sweep slot
# from UNHG (pick 2026-11-16).
_NOT_HIS = re.compile(r"%|\b(PFD|PREF|PREFERRED|NOTES?|DUE|DEB|DEBENTURES?|SER(?:IES)? [A-Z]|DEP SH|DEPOSITARY"
                      r"|CUM|PERP|PERPETUAL|WARRANTS?|WTS?|RIGHTS?|UNITS?)\b", re.I)
# Leveraged single-stock / sector ETFs: 3 of his first 5 revealed picks
# (NOWL, BIB, UNHG). The stock screen never lists ETFs, so the sweep is their
# only way into the pool - they go first.
# He puts ~$40k in and must get out: a name trading under this much a day
# (ANEL ~$170k, APHU 8 shares) ranks behind the liquid ones (UNHG ~$11M).
LIQUID_USD = 1_000_000
_LEVERAGED = re.compile(r"\b(?:[23]X|Ultra(?:Pro)?|Daily)\b", re.I)


def his_kind(name: str | None) -> bool:
    """Could he hold this? Not a preferred, note, warrant, right or unit."""
    return bool(name) and not _NOT_HIS.search(name)

# A hint followed by "..." is the text just before moomoo's cut-off: the
# letters END around this many characters into the displayed name (TEVA's row
# showed "Teva Pharmaceutical I..." - 21 characters).
TAIL_END = (12, 30)
TAIL = "…"

_HINT = re.compile(r"name shows [“\"](.+?)[”\"]")
# moomoo's basic-info names carry a currency tag the app never shows
# ("Avantis U S Small Cap Value Etf Usd")
_CCY = re.compile(r"\s+usd$", re.I)


def hint_of(p: TraderPending) -> str | None:
    """The visible letters for this pick, capitals kept, with a trailing "…"
    when the name was cut off right after them ("sd…" from 'name shows “sd...”').
    None when fewer than MIN_LETTERS letters were readable."""
    m = _HINT.search(p.note or "")
    if not m:
        return None
    raw = m.group(1).strip()
    ls = re.sub(r"[^A-Za-z0-9& ]", "", raw).strip()
    tail = bool(re.search(r"(\.\.\.|…)$", raw))
    # a single letter means little anywhere, but at the cut-off its position
    # narrows it down - the likelihood ratio sizes how much (often ~2 : 1)
    if len(ls.replace(" ", "")) < (1 if tail else MIN_LETTERS):
        return None
    return ls + TAIL if tail else ls


def better(old: str | None, new: str | None) -> bool:
    """A later story's hint replaces the saved one when it shows more letters."""
    if not new:
        return False
    return old is None or len(new.removesuffix(TAIL).replace(" ", "")) > len(old.removesuffix(TAIL).replace(" ", ""))


def note_with(note: str | None, raw_hint: str) -> str:
    """The pick's note with its 'name shows “…”' part set to this hint."""
    part = f"name shows “{raw_hint}”"
    note = note or "From a story update"
    return _HINT.sub(part, note) if _HINT.search(note) else f"{note} · {part}"


def _forms(name: str) -> list[str]:
    """The name as moomoo lists it, and issuer-first (its ETF names put the
    issuer last: "Ultra Nasdaq Biotechnology Proshares" is shown as
    "ProShares Ultra Nasdaq Biotechnology")."""
    n = _CCY.sub("", name.strip())
    words = n.split()
    return [n] + ([" ".join([words[-1], *words[:-1]])] if len(words) > 1 else [])


def has(name: str | None, hint: str) -> bool:
    """Whether this name could have shown the hint: the letters anywhere, or for
    a cut-off hint, ending where the app cuts names off (TAIL_END)."""
    if not name:
        return False
    tail = hint.endswith(TAIL)
    pat = _pattern(hint.removesuffix(TAIL))
    for f in _forms(name):
        for m in pat.finditer(f):
            if not tail or TAIL_END[0] <= m.end(1) <= TAIL_END[1]:
                return True
    return False


def _letter(ch: str) -> str:
    """One visible character as a pattern over the name as moomoo stores it.
    - Lower-case l and capital I are the same bar in his app's font: either
      matches either (any case - basic-info names don't always keep it).
    - Any other CAPITAL must be a capital in the name, or a word's first
      letter: a capital L has a foot, so "L..." is never the l in "Capital"
      (pick 2026-11-16 decoded Shoulder Innovations / Jefferson Capital that way).
    - Lower case is case-blind (all-caps basic-info names, "Proshares")."""
    if ch in "lIi":
        return "[ilIL]" if ch == "i" else "[ilI]"
    if ch.isupper():
        return f"(?:{ch}|(?<![A-Za-z]){ch.lower()})"
    if ch.isalpha():
        return f"[{ch}{ch.upper()}]"
    return re.escape(ch)


def _pattern(letters: str) -> re.Pattern:
    """Overlapping matches (lookahead) so every position counts."""
    body = "".join(_letter(ch) for ch in letters)
    return re.compile(f"(?=({body}))")


def names() -> dict[str, dict]:
    """{code: {name, etf}} from the persisted basic-info copy ({} until the
    first sweep has fetched it)."""
    from . import api_cache

    stored = api_cache.load("us_names")
    return stored[0] if stored else {}


def rate(letters: str, universe: dict[str, dict]) -> float:
    """Share of listed names containing the letters (floored so a unique hit
    can't explode the ratio)."""
    if not universe:
        return 0.2
    n = sum(1 for v in universe.values() if has(v.get("name"), letters))
    return max(n / len(universe), 0.005)


def name_lr(name: str | None, letters: str, r: float) -> float | None:
    """Likelihood ratio for one candidate's full name; None = name unknown."""
    if not name:
        return None
    if has(name, letters):
        return min(LR_CAP, (1 - READ_ERR) / r)
    return READ_ERR / (1 - r)


def check(code: str, fallback_name: str | None, letters: str, universe: dict[str, dict], r: float) -> dict | None:
    """The evidence row for one candidate, or None when its name is unknown."""
    full = (universe.get(code) or {}).get("name") or fallback_name
    lr = name_lr(full, letters, r)
    if lr is None:
        return None
    ok = lr > 1
    detail = (f"name “{full}” fits the visible “{letters}”" if ok
              else f"name “{full}” doesn't fit the visible “{letters}”")
    return {"ok": ok, "detail": detail, "date": None, "price": None, "timed": False, "name_hint": True, "lr": lr}


def sweep(client, p: TraderPending, prices: list[float]) -> list[dict]:
    """Listed stocks / ETFs whose name has the visible letters and whose price
    sits near his cost or a story price - closest first, at most SWEEP_MAX."""
    letters = hint_of(p)
    if not letters:
        return []
    universe = client.us_names()
    hits = [c for c, v in universe.items() if his_kind(v.get("name")) and has(v.get("name"), letters)]
    if not hits:
        return []
    targets = [x for x in [p.cost, *prices] if x]
    quotes = client.quotes(hits)
    out = []
    for code, q in quotes.items():
        px = [q.get(k) for k in ("last_price", "prev_close_price", "high_price", "low_price")]
        px = [x for x in px if x]
        if not px:
            continue
        off = min(abs(x / t - 1) for x in px for t in targets)
        if off <= SWEEP_BAND:
            v = universe.get(code) or {}
            turnover = q.get("turnover") or (q.get("volume") or 0) * px[0]
            out.append({"code": code, "name": v.get("name") or q.get("name"), "score": NAME_SCORE,
                        "src": "name", "off": off, "liquid": turnover >= LIQUID_USD})

    def rank(c):
        """His kind first (leveraged ETF, ETF, stock), liquid before thin,
        then the closest price."""
        nm, etf = c.get("name") or "", (universe.get(c["code"]) or {}).get("etf")
        return (0 if etf and _LEVERAGED.search(nm) else 1 if etf else 2, not c["liquid"], c["off"])

    out.sort(key=rank)
    return [{k: v for k, v in c.items() if k not in ("off", "liquid")} for c in out[:SWEEP_MAX]]


def merge_pool(evidence_json: str | None, extra: list[dict]) -> str:
    """The pick's saved evidence with these names added to its pool."""
    try:
        ev = json.loads(evidence_json) if evidence_json else {}
    except ValueError:
        ev = {}
    pool = {c["code"]: c for c in ev.get("pool") or []}
    for c in extra:
        pool.setdefault(c["code"], c)
    ev["pool"] = list(pool.values())
    return json.dumps(ev, separators=(",", ":"))
