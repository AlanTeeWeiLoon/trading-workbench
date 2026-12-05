import json

from app.db.models import TraderPending
from app.services import trader_namehint as NH
from app.services import trader_story as S


def _pick(note):
    return TraderPending(trader="mentor", story_date="2026-11-11", cost=121.3, qty=300, note=note)


def test_hint_from_note():
    assert NH.hint_of(_pick("From a story update · name shows “sd...”")) == "sd…"
    assert NH.hint_of(_pick("From a story update · name shows “l I…”")) == "l I…"
    assert NH.hint_of(_pick("name shows “Nasdaq”")) == "Nasdaq"  # not cut off: anywhere
    assert NH.hint_of(_pick("name shows “s”")) is None  # one letter, not at a cut-off
    assert NH.hint_of(_pick("From a story update")) is None


def test_name_lr_strength_follows_rarity():
    universe = {f"US.X{i}": {"name": "Alpha Corp"} for i in range(95)}
    universe |= {f"US.Y{i}": {"name": "Ultra Nasdaq Biotechnology"} for i in range(5)}
    r = NH.rate("sd", universe)
    assert abs(r - 0.05) < 1e-9
    hit = NH.name_lr("ProShares Ultra Nasdaq Biotechnology", "sd", r)
    miss = NH.name_lr("Incyte Corporation", "sd", r)
    assert abs(hit - 18.0) < 1e-9 and miss < 0.11
    # averaged over a random listed stock the factor is ~1 (the "other" bucket needs no change)
    assert abs(r * hit + (1 - r) * miss - 1.0) < 1e-9
    assert NH.name_lr(None, "sd", r) is None


def test_check_prefers_full_basicinfo_name():
    uni = {"US.BIB": {"name": "Ultra Nasdaq Biotechnology Proshares"}}
    c = NH.check("US.BIB", "BIB", "sd", uni, 0.05)
    assert c["ok"] is True and c["lr"] > 1
    c = NH.check("US.INCY", "Incyte", "sd", uni, 0.05)
    assert c["ok"] is False and c["lr"] < 1


def test_merge_pool_and_pool_keeps_swept_names():
    p = _pick("name shows “sd...”")
    base = {"pool": [{"code": f"US.S{i}", "name": "x", "score": 90 - i} for i in range(S.POOL_MAX + 3)]}
    p.evidence_json = NH.merge_pool(json.dumps(base), [{"code": "US.BIB", "name": "BIB", "score": NH.NAME_SCORE, "src": "name"}])
    codes = [c["code"] for c in S.pool_of(p)]
    assert "US.BIB" in codes and len(codes) == S.POOL_MAX + 1


def test_cut_off_hint_position_and_lookalikes():
    tail = NH.hint_of(_pick("name shows “l I...”"))
    assert tail == "l I…"
    # ends at character 21 ("Teva Pharmaceutical I"), where the app cuts names off
    assert NH.has("Teva Pharmaceutical Industries Ltd", tail)
    # issuer-first form of a moomoo ETF name: "Proshares Ultra Nasd..." ends at 20
    assert NH.has("Ultra Nasdaq Biotechnology Proshares", NH.hint_of(_pick("name shows “sd...”")))
    # the letters at the very start can't be the text before the cut-off
    assert not NH.has("Wisdomtree Trust High Dividend Fund", "sd…")
    # the currency tag on basic-info names isn't shown in the app
    assert not NH.has("Avantis U S Small Cap Value Etf Usd", "sd…")
    # one letter is allowed only at a cut-off, and l / I match each other
    assert NH.hint_of(_pick("name shows “I...”")) == "I…"
    assert NH.hint_of(_pick("name shows “I”")) is None
    assert NH.has("Teva Pharmaceutical Industries Ltd", "l…")


def test_later_story_hint_upgrades_note():
    assert NH.better("l…", "l i…") and not NH.better("sd…", "s…") and NH.better(None, "x…")
    assert NH.note_with("From a story update · name shows “l...”", "l I...") == "From a story update · name shows “l I...”"
    assert NH.note_with("From a story update", "sd...") == "From a story update · name shows “sd...”"


def test_capital_hint_needs_a_capital():
    """Pick 2026-11-16 showed "L..." - a capital L has a foot, unlike l / I."""
    hint = NH.hint_of(_pick("name shows “L...”"))
    assert hint == "L…"
    assert not NH.has("Shoulder Innovations", hint)  # its I is a bar, not an L
    assert not NH.has("Jefferson Capital Inc", hint)  # the l in Capital is lower case
    assert NH.has("Leverage Shares 2X Long UNH Daily ETF", hint)  # "...2X L" ends at 20
    # a lower-case l still matches the bar look-alikes
    assert NH.has("Teva Pharmaceutical Industries Ltd", "l…")


def test_sweep_skips_preferreds_and_ranks_leveraged_etfs_first():
    """Pick 2026-11-16 (2,000 @ 20.31, "L..."): UNHG lost every slot to preferreds."""

    class Client:
        def us_names(self):
            return {
                "US.TPGXL": {"name": "TPG OPERATING GROUP II LP 6.95% JR NTS 15/03/2064 USD25", "etf": False},
                "US.ATLCP": {"name": "ATLANTICUS HLDGS CORP 7.625% PERP PFD SER B", "etf": False},
                "US.BKLN": {"name": "Invesco Senior Loan ETF", "etf": True},
                "US.UNHG": {"name": "Leverage Shares 2X Long UNH Daily ETF", "etf": True},
                # closer to his price but thin: ranks behind UNHG
                "US.ANEL": {"name": "Defiance Daily Target 2x Long ANET ETF", "etf": True},
            }

        def quotes(self, codes):
            px = {"US.TPGXL": 20.4, "US.ATLCP": 20.45, "US.BKLN": 20.5, "US.UNHG": 20.89, "US.ANEL": 20.32}
            usd = {"US.UNHG": 11_000_000, "US.ANEL": 170_000}
            return {c: {"last_price": px[c], "turnover": usd.get(c, 5_000_000)} for c in codes}

    p = _pick("name shows “L...”")
    p.cost = 20.31
    got = [c["code"] for c in NH.sweep(Client(), p, [20.5])]
    assert got[0] == "US.UNHG"
    assert "US.TPGXL" not in got and "US.ATLCP" not in got
