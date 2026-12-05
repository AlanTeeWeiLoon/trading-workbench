"""Mentor's Journal (services/trader_journal.py): posts sorted by kind, merged by
caption, linked to trades; the sector nudge and the earnings habit."""
from datetime import date

from app.services import trader_journal as J
from app.services.trader_storylog import build

RECAP = ("@mentor-academy 不知不觉来到2026最后两个月，对10月股市做个整理：\n\n1. 10月我只操作了 #spcx 和 #now，"
         "如各位所知道的，虽然spacex赚了一小波，让我的浮盈终于突破170k usd，但now居然送来个业绩炸弹，让我的浮盈直接蒸发14k usd++\n\n"
         "2. 目前账户报酬率还是在22%，账面盈利660k myr")


def _story(i, kind, day, caption="", journal=None, rows=None, images=None):
    return {"id": i, "kind": kind, "story_date": day, "session": day, "read": {"caption": caption, "rows": rows or []},
            "journal": journal, "caption_key": J.caption_key(caption) if kind != "holdings" else None,
            "images": images or [f"/img/{i}"]}


def test_caption_key_ignores_username_and_spacing():
    a = J.caption_key(RECAP)
    b = J.caption_key(RECAP.replace("@mentor-academy ", "").replace("\n\n", " "))
    assert a and a == b
    assert J.caption_key("short") is None  # too little text to trust


def test_kind_of_falls_back_to_rows_for_old_reads():
    assert J.kind_of({"kind": "monthly_recap"}) == "monthly_recap"
    assert J.kind_of({"rows": [{"ticker": "NOW", "qty": 700, "cost": 138.94}]}) == "holdings"
    # a post's single card without shares or cost isn't a holdings screen
    assert J.kind_of({"rows": [{"ticker": "NOW", "pnl_pct": -11.54}]}) == "other"


def test_a_holdings_row_wins_over_the_label_and_a_closing_caption_joins_the_journal():
    read = {"kind": "other", "caption": "#now 盘中觸及$118最終防線 全數賣出止損 實虧$14,658",
            "rows": [{"ticker": "VOO", "qty": 10, "cost": 450, "price": 700.21}]}
    assert J.kind_of(read) == "holdings"
    s = _story(24, "holdings", "2026-10-30", read["caption"],
               {"summary": "Sold NOW at $118", "outcome": "loss", "pnl_usd": -14658, "tickers": ["NOW"]})
    items = J.entries([s, _story(25, "holdings", "2026-10-31", "", {"summary": "just holdings", "outcome": None})])
    assert [(e["id"], e["kind"], e["pnl_usd"]) for e in items] == [(24, "trade_review", -14658)]


def test_two_screenshots_of_one_post_are_one_entry_with_the_known_date():
    items = J.entries([
        _story(22, "monthly_recap", None, RECAP, {"summary": None, "ytd_return_pct": 22}),
        _story(23, "monthly_recap", "2026-11-02", RECAP + " more", {"summary": "October recap", "ytd_return_pct": None,
                                                                    "sectors_bullish": ["Healthcare"]}),
    ])
    assert len(items) == 1
    e = items[0]
    assert e["date"] == "2026-11-02" and e["ids"] == [23, 22]
    assert e["ytd_return_pct"] == 22 and e["summary"] == "October recap"  # fields filled from both
    assert e["images"] == ["/img/23", "/img/22"]


def test_holdings_stories_are_not_journal_entries():
    assert J.entries([_story(1, "holdings", "2026-10-30", "#now 繼續回調")]) == []


def test_trade_review_links_to_the_trade_entered_before_it():
    trades = [{"id": 44, "code": "US.NOW", "entry_date": "2026-10-08"},
              {"id": 99, "code": "US.NOW", "entry_date": "2026-12-01"},
              {"id": 7, "code": "US.PLSE", "entry_date": "2026-08-01"}]
    items = J.entries([_story(20, "trade_review", "2026-10-29", "又能分享我的失敗了，一晚上從賺50k馬幣到虧50k #now",
                              {"tickers": ["now"], "outcome": "loss", "lesson": "held through earnings"})])
    J.link_trades(items, trades)
    assert items[0]["trade_ids"] == [44]
    assert J.reflections(items)[44][0]["lesson"] == "held through earnings"


def test_merge_read_keeps_the_fuller_fields():
    old = {"kind": "other", "caption": "abc", "posted_ago": None, "rows": [], "journal": {"summary": None, "tickers": ["NOW"]}}
    new = {"kind": "trade_review", "caption": "abcdef", "posted_ago": "5 days ago", "clock": "11:21",
           "rows": [{"ticker": "NOW"}], "journal": {"summary": "lost on NOW", "tickers": []}}
    m = J.merge_read(old, new)
    assert m["caption"] == "abcdef" and m["posted_ago"] == "5 days ago" and m["kind"] == "trade_review"
    assert m["journal"]["summary"] == "lost on NOW" and m["journal"]["tickers"] == ["NOW"]


def test_hot_sectors_recent_bullish_minus_later_bearish():
    items = [
        {"id": 1, "date": "2026-11-02", "sectors_bullish": ["Healthcare", "AI"], "sectors_bearish": []},
        {"id": 2, "date": "2026-11-05", "sectors_bullish": [], "sectors_bearish": ["AI"]},
        {"id": 3, "date": "2026-08-01", "sectors_bullish": ["Energy"], "sectors_bearish": []},  # too old
    ]
    hot = J.hot_sectors(items, date(2026, 11, 6))
    assert [s["sector"] for s in hot["sectors"]] == ["Healthcare"]


def test_sector_match_reads_industry_plates_in_english_and_chinese():
    assert J.sector_match([{"name": "Medical Devices", "type": "INDUSTRY"}], ["Healthcare"]) == "Healthcare"
    assert J.sector_match([{"name": "医疗保健", "type": "INDUSTRY"}], ["Healthcare"]) == "Healthcare"
    assert J.sector_match([{"name": "Software", "type": "INDUSTRY"}], ["Healthcare"]) is None


def test_earnings_habit_splits_closed_trades_by_a_report_inside_the_hold():
    trades = [
        {"id": 1, "code": "US.A", "entry_date": "2026-01-05", "exit_date": "2026-02-10", "status": "win", "result_pct": 12.0},
        {"id": 2, "code": "US.B", "entry_date": "2026-03-01", "exit_date": "2026-03-20", "status": "loss", "result_pct": -5.0},
        {"id": 3, "code": "US.C", "entry_date": "2026-03-01", "exit_date": "2026-03-20", "status": "win", "result_pct": 8.0},
        {"id": 4, "code": "US.NOW", "entry_date": "2026-10-08", "exit_date": None, "status": "open", "result_pct": None},
    ]
    dates = {"US.A": ["2026-01-28"], "US.B": ["2026-04-20"], "US.NOW": ["2026-10-28"]}
    h = J.earnings_habit(trades, dates, date(2026, 11, 3))
    assert h["held"]["n"] == 1 and h["held"]["wins"] == 1 and h["held"]["avg_pct"] == 12.0
    assert h["avoided"]["n"] == 1 and h["avoided"]["losses"] == 1
    assert h["unchecked"] == 1  # US.C has no saved dates
    assert h["open_through"] == [{"id": 4, "code": "US.NOW"}]


def test_story_log_grid_skips_posts_but_a_post_caption_can_still_mark_a_sale():
    hold = lambda i, d: {"id": i, "kind": "holdings", "story_date": d, "session": d,  # noqa: E731
                         "read": {"caption": "", "rows": [{"ticker": "PLSE", "qty": 100, "cost": 40, "price": 45}]}}
    post = {"id": 3, "kind": "trade_review", "story_date": "2026-10-03", "session": "2026-10-03",
            "read": {"caption": "#plse 觸發止盈全數賣出", "rows": [{"ticker": "NOW", "qty": 1, "cost": 1}]}}
    out = build([hold(1, "2026-10-01"), hold(2, "2026-10-02"), post])
    assert "NOW" not in out["timeline"]  # the post's card never enters the grid
    assert out["holding"] == []  # but its caption sale counts
    assert out["stories"][0]["moves"][0]["kind"] == "gone"


def test_hashtag_tickers_fix_a_shortened_read():
    from app.services.trader_journal import hashtag_tickers

    assert hashtag_tickers(["UNH", "VOO"], "#unhg 超快速跌破$20心理關口") == ["UNHG", "VOO"]
    assert hashtag_tickers(["TEVA"], "#teva 跌破 #bib 止損") == ["BIB", "TEVA"]
