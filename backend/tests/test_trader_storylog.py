"""Story Log: his moves are derived by comparing each story with the one before."""
from app.services.trader_storylog import build, stats


def row(ticker, qty, cost, price, pnl=None, blurred=False):
    return {"ticker": None if blurred else ticker, "blurred": blurred, "qty": qty, "cost": cost, "price": price, "pnl_pct": pnl}


FILL = [row(f"F{i}", 100, 10 + i, 11 + i) for i in range(4)]  # filler so a story is a full screen


def story(sid, session, rows):
    return {"id": sid, "session": session, "posted_at": None, "read": {"rows": rows}}


def kinds(s):
    return sorted((m["kind"], m["key"]) for m in s["moves"])


def test_first_story_is_a_baseline_then_moves_are_diffs():
    out = build([
        story(1, "2026-10-01", FILL + [row("NOW", 700, 138.94, 139)]),
        story(2, "2026-10-02", FILL + [row("NOW", 300, 138.94, 150, 8.0), row(None, 5000, 7.5, 7.6, 1.3, blurred=True)]),
        story(3, "2026-10-03", FILL + [row("NOW", 300, 138.94, 151), row("NOWL", 5000, 7.5, 8.6, 15.0)]),
        story(4, "2026-10-04", FILL + [row("NOWL", 5000, 7.5, 8.7)]),
    ])
    s = {x["id"]: x for x in out["stories"]}
    assert s[1]["moves"] == []
    # the blurred 7.50 row borrows NOWL from the later story that shows it
    assert kinds(s[2]) == [("opened", "NOWL"), ("trimmed", "NOW")]
    assert s[3]["moves"] == []
    assert kinds(s[4]) == [("gone", "NOW")]
    assert out["holding"] == ["F0", "F1", "F2", "F3", "NOWL"]
    st = stats(out["stories"])
    assert st["trimmed"] == {"count": 1, "avg_pnl_pct": 8.0}


def test_short_screenshot_never_counts_as_gone_and_late_uploads_slot_in():
    out = build([
        story(9, "2026-10-05", [row("NOW", 700, 138.94, 140)]),  # uploaded later but older
        story(2, "2026-10-01", FILL + [row("NOW", 700, 138.94, 139)]),
        story(5, "2026-10-08", FILL + [row("NOW", 1400, 140, 141)]),
    ])
    s = {x["id"]: x for x in out["stories"]}
    assert [x["id"] for x in out["stories"]] == [5, 9, 2]  # newest session first
    assert s[9]["moves"] == [] and not s[9]["full"]
    assert kinds(s[5]) == [("added", "NOW")]


def test_same_story_twice_is_marked_duplicate():
    a = FILL + [row("NOW", 700, 138.94, 139)]
    out = build([story(1, "2026-10-01", a), story(2, "2026-10-01", a)])
    assert [x["duplicate"] for x in out["stories"]] == [True, False]


def test_caption_sale_counts_as_gone_even_on_a_short_screenshot():
    out = build([
        story(1, "2026-10-13", [row("PLSE", 500, 25.5, 48, 90.3), row("VOO", 10, 450, 700)]),
        {"id": 2, "session": "2026-10-14", "posted_at": None,
         "read": {"caption": "#plse 觸及$47 觸發止盈全數賣出 獲利$10,750", "rows": [row("VOO", 10, 450, 701)]}},
    ])
    s = {x["id"]: x for x in out["stories"]}
    assert kinds(s[2]) == [("gone", "PLSE")]
    assert "PLSE" not in out["holding"]


def test_caption_sale_spans_lines_and_new_words():
    from app.services.trader_storylog import caption_sale
    assert caption_sale("#spcx 回調打中移動止盈位$165\n全數賣出獲利$3,959\n盤中$7.5再開倉一檔新股", "SPCX")
    assert caption_sale("槓桿etf #nowl 觸及阻力$9 率先觸發止盈單 成功出清獲利$7,475 正股 #now 再度高位回調", "NOWL")
    assert caption_sale("槓桿etf #nowl 觸及阻力$9 率先觸發止盈單 成功出清獲利$7,475 正股 #now 再度高位回調", "NOW") is None
    assert caption_sale("#now 再度向上挑戰$150關口", "NOW") is None


def test_blurred_cost_near_a_named_one_takes_its_name():
    out = build([
        story(1, "2026-10-07", [row(None, 600, 139.00, 137.8, -0.9, blurred=True), row("VOO", 10, 450, 700)]),
        story(2, "2026-10-09", [row("NOW", 700, 138.94, 139.5, 0.4), row("VOO", 10, 450, 701)]),
    ])
    s = {x["id"]: x for x in out["stories"]}
    assert kinds(s[2]) == [("added", "NOW")]
