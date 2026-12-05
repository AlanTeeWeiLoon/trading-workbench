"""Ticker sanity checks run by `insight.py post` before a video note is published.

Two problems slip past the price-level check (`_far_levels`), because they live in
the summary prose rather than a level card:

1. **Hedged tickers.** Speech-to-text mishears a symbol and the writer publishes
   the guess with a caveat ("代码识别为 AMT", "转录写作 AMT，名称存疑", "`AMT`（口播代码，
   待核实）"). 2026-11-20: four notes showed Anthropic as AMT (American Tower)
   that way. A note must name a ticker it is sure of, or name the company
   without a chip.
2. **Name / ticker mismatch.** A company the note names sits right next to a
   chip for a different symbol (Anthropic beside `AMT`, 甲骨文 beside `CRWV`).
   COMPANY_CODES holds the names (English, Chinese and known STT homophones);
   add an entry every time a wrong ticker is corrected.

Pure text checks: no DB, no moomoo.
"""
from __future__ import annotations

import re

# code (no market prefix) -> names that mean that company. Chinese names match as
# substrings; Latin names match case-insensitively on word boundaries.
COMPANY_CODES: dict[str, tuple[str, ...]] = {
    "ANT": ("Anthropic",),
    "ORCL": ("Oracle", "甲骨文", "假股文", "加顾文", "甲古文"),
    "NVDA": ("Nvidia", "英伟达", "英尾达"),
    "CRWV": ("CoreWeave", "CoreWave"),
    "AVGO": ("Broadcom", "博通", "博彤"),
    "MU": ("Micron", "美光"),
    "SNDK": ("SanDisk", "闪迪"),
    "SOFI": ("SoFi", "搜费"),
    "AMT": ("American Tower", "美国铁塔"),
    "TSM": ("TSMC", "台积电"),
    "MSFT": ("Microsoft", "微软"),
    "AMZN": ("Amazon", "亚马逊"),
    "TSLA": ("Tesla", "特斯拉"),
    "PLTR": ("Palantir",),
    "INTC": ("Intel", "英特尔"),
    "NFLX": ("Netflix", "奈飞", "网飞"),
    "COST": ("Costco", "好市多", "开市客"),
    "ISRG": ("Intuitive Surgical", "直觉外科"),
    "GOOGL": ("Alphabet", "谷歌"),
}
# A company with several listed share classes: any of these chips is right.
_SAME_COMPANY: dict[str, set[str]] = {
    "GOOGL": {"GOOGL", "GOOG"},
}

# Upper-case words that are not tickers (so "疑为STT误识" is not a guessed symbol).
_NOT_TICKER = r"(?:STT|AI|IPO|ETF|CEO|CFO|EPS|GDP|CPI|PPI|PCE|FOMC|PE|RSI|MACD|EMA|SMA|MA|ATR|US|ARR|GPU|CPU)"
_TICKERISH = r"(?:`[A-Z][A-Z0-9.]{0,6}`|\b(?!" + _NOT_TICKER + r"\b)[A-Z]{2,5}\b)"
# "写作 AMT" / "识别为 AMT" / "疑似 DELL": a guessed symbol right after the hedge.
_GUESS = re.compile(
    r"(?:写作|写成|转写为|转录为|识别为|识别成|听成|疑似|疑为)\s*[\"“「`]?(?!" + _NOT_TICKER + r"\b)[A-Z]{2,5}\b(?![a-z])"
)
# An uncertainty word with a ticker beside it: "`AMT`（口播代码，待核实）".
_DOUBT = re.compile(r"待核实|未核实|待确认|未确认|未能确认|存疑|不确定(?!性)|unverified|uncertain|misheard", re.I)
# A chip and a name count as "the same item" only when they touch: whitespace,
# bold markers and an opening/closing bracket between them, nothing else.
_GLUE = r"[\s*（()）:：·]{0,4}"


def _alias_pattern(name: str) -> str:
    if re.search(r"[A-Za-z]", name):
        return r"(?i:\b" + re.escape(name) + r"\b)"
    return re.escape(name)


_NAME_RES = {
    code: re.compile("|".join(_alias_pattern(n) for n in names))
    for code, names in COMPANY_CODES.items()
}


def _ok_codes(code: str) -> set[str]:
    return _SAME_COMPANY.get(code, {code})


def _bare(code: str) -> str:
    code = (code or "").strip().upper()
    return code.split(".", 1)[1] if re.match(r"^(US|HK|SH|SZ|SG)\.", code) else code


def hedged(text: str) -> list[str]:
    """Snippets where the text hedges on which ticker it means."""
    out = []
    for line in (text or "").splitlines():
        hit = _GUESS.search(line)
        if not hit:
            for m in _DOUBT.finditer(line):
                # the ticker must sit in the same aside: up to 25 chars before
                # (stopping at a sentence break) or 12 after the doubt word
                before = re.split(r"[。；;\n]", line[max(0, m.start() - 25): m.start()])[-1]
                after = re.split(r"[。；;，,\n]", line[m.end(): m.end() + 12])[0]
                if re.search(_TICKERISH, before) or re.search(_TICKERISH, after):
                    hit = m
                    break
        if hit:
            a, b = max(0, hit.start() - 25), min(len(line), hit.end() + 15)
            out.append(line[a:b].strip())
    return out


def mismatched(text: str) -> list[str]:
    """`name beside wrong chip` problems, e.g. 'Anthropic is shown as AMT (expected ANT)'."""
    out = []
    for line in (text or "").splitlines():
        for code, rx in _NAME_RES.items():
            for m in rx.finditer(line):
                before = re.search(r"`([A-Z][A-Z0-9.]{0,6})`" + _GLUE + r"$", line[: m.start()])
                after = re.match(_GLUE + r"`([A-Z][A-Z0-9.]{0,6})`", line[m.end():])
                for hit in (before, after):
                    chip = hit.group(1) if hit else ""
                    # "`ORCL` 微软不续签…" is Oracle news about Microsoft: fine when
                    # the chip's own company is named on the line too
                    own = _NAME_RES.get(chip)
                    if hit and chip not in _ok_codes(code) and not (own and own.search(line)):
                        out.append(f"{m.group(0)} is shown as `{hit.group(1)}` (expected `{code}`)")
    return out


def check_note(summary: str, plans: list) -> list[str]:
    """Every ticker problem in a note, as human-readable lines (empty = fine)."""
    problems = [f"uncertain ticker: …{s}…" for s in hedged(summary)]
    problems += [f"wrong ticker: {s}" for s in mismatched(summary)]
    for p in plans or []:
        if not isinstance(p, dict):
            continue
        code = _bare(p.get("code") or "")
        name = str(p.get("name") or "")
        for s in hedged(f"{name} {p.get('note') or ''}"):
            problems.append(f"uncertain ticker in card {p.get('code')}: …{s}…")
        for want, rx in _NAME_RES.items():
            if code and rx.search(name) and code not in _ok_codes(want):
                problems.append(f"wrong ticker: card {p.get('code')} is named {name!r} (expected US.{want})")
    return list(dict.fromkeys(problems))
