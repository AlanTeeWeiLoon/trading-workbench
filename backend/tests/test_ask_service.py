import json
import subprocess

from app.services import ask_service as a


FACTS = {
    "price": {"id": "price", "label": "Last price", "value": "242.19", "lens": "technicals"},
    "fv_gap": {"id": "fv_gap", "label": "Price vs fair value", "value": "26.5% below fair value", "lens": "fundamentals"},
    "rev_q": {"id": "rev_q", "label": "Revenue", "value": "$96.22B (+56.0% YoY)", "lens": "fundamentals"},
    "eps_beats": {"id": "eps_beats", "label": "EPS beats", "value": "11 of last 12 reports", "lens": "fundamentals"},
}


def test_child_env_strips_every_billing_route(monkeypatch):
    for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK",
              "CLAUDE_CODE_USE_VERTEX", "AWS_BEARER_TOKEN_BEDROCK", "GOOGLE_APPLICATION_CREDENTIALS", "CLAUDECODE"):
        monkeypatch.setenv(k, "x")
    monkeypatch.setenv("PATH_KEEP_ME", "1")
    env = a._child_env()
    assert "PATH_KEEP_ME" in env
    assert not [k for k in env if k.startswith(("ANTHROPIC", "CLAUDE_CODE_USE_", "AWS_", "GOOGLE_")) or k == "CLAUDECODE"]


def _fake_status(monkeypatch, payload):
    monkeypatch.setattr(a, "_exe", lambda: "claude.exe")

    def run(*args, **kw):
        return subprocess.CompletedProcess(args, 0, stdout=json.dumps(payload), stderr="")

    monkeypatch.setattr(a.subprocess, "run", run)


def test_preflight_accepts_only_a_subscription_login(monkeypatch):
    _fake_status(monkeypatch, {"loggedIn": True, "authMethod": "claude.ai", "apiProvider": "firstParty",
                               "subscriptionType": "pro", "email": "me@x.com"})
    pf = a.preflight()
    assert pf["ok"] and pf["plan"] == "pro" and "me@x.com" in pf["redact"]

    for bad in ({"loggedIn": True, "authMethod": "api_key", "apiProvider": "firstParty"},
                {"loggedIn": True, "authMethod": "claude.ai", "apiProvider": "bedrock"},
                {"loggedIn": False}):
        _fake_status(monkeypatch, bad)
        assert not a.preflight()["ok"]


def test_exe_never_a_cmd_wrapper(monkeypatch):
    monkeypatch.delenv("APPDATA", raising=False)
    monkeypatch.setattr(a.shutil, "which", lambda n: r"C:\npm\claude.cmd")
    assert a._exe() is None


def test_numbers_must_come_from_the_data():
    raw = {
        "stance": "Leaning Bullish",
        "answer": "Revenue reached $96.22B. It trades 26.5% below fair value. Analysts see 40% upside.",
        "lenses": [{"key": "fundamentals", "score": 80, "label": "Strong", "reason": "Beat 11 of 12.", "facts": ["eps_beats", "nope"]}],
        "tiles": [{"fact": "rev_q", "caption": "Latest quarter"}, {"fact": "made_up", "caption": "x"}],
        "points": ["Price is 242.19.", "Target is $300."],
        "risks": [],
        "confidence": "High",
    }
    out, removed = a.check(raw, FACTS, "why is it up?", [])
    assert "40%" not in out["answer"] and "96.22B" in out["answer"] and "26.5%" in out["answer"]
    assert out["points"] == ["Price is 242.19."]
    assert removed == 2
    # tiles carry the BACKEND's value, unknown ids dropped, gaps filled from the fallback list
    assert out["tiles"][0] == {"fact": "rev_q", "label": "Revenue", "value": "$96.22B (+56.0% YoY)", "caption": "Latest quarter"}
    assert [t["fact"] for t in out["tiles"]] == ["rev_q", "eps_beats"]
    fund = next(x for x in out["lenses"] if x["key"] == "fundamentals")
    assert fund["facts"] == ["eps_beats"]
    # missing lenses are filled as No Data, in fixed order
    assert [x["key"] for x in out["lenses"]] == a.LENSES
    assert next(x for x in out["lenses"] if x["key"] == "technicals")["label"] == "No Data"


def test_rounded_numbers_still_pass():
    allowed = a._numbers("$96.22B (+56.0% YoY) 26.5% 242.19")
    assert a._backed(96.2, allowed) and a._backed(56, allowed) and a._backed(242, allowed)
    assert not a._backed(250, allowed)


def test_scrub_removes_email_and_account_ids():
    out, _ = a.check({"answer": "Asked by bob@mail.com for Org-123.", "lenses": [], "tiles": [], "points": [],
                      "risks": [], "stance": "Neutral", "confidence": "Low"}, FACTS, "", ["Org-123"])
    assert "bob@mail.com" not in out["answer"] and "Org-123" not in out["answer"]


def test_bad_enums_fall_back():
    out, _ = a.check({"stance": "To the moon", "answer": "", "lenses": [{"key": "flows", "score": 999, "label": "x",
                      "reason": "", "facts": []}], "tiles": [], "points": [], "risks": [], "confidence": "?"}, FACTS, "", [])
    assert out["stance"] == "Neutral" and out["confidence"] == "Low"
    assert [x["key"] for x in out["lenses"]] == a.LENSES


def test_long_values_never_become_tiles():
    f = a.Facts()
    f.add("trend", "Revenue YoY", "2026/Q3 +62.5%, 2026/Q4 +73.2%, 2027/Q1 +85.2%", "fundamentals")
    f.add("day_chg", "Change today", "+1.4%", "technicals")
    f.add("src1", "Video call", "Bullish", "catalysts", tile=False)
    assert "[day_chg]*" in f.block() and "[trend] " in f.block() and "[src1] " in f.block()
    out, _ = a.check({"stance": "Neutral", "answer": "", "lenses": [], "points": [], "risks": [], "confidence": "Low",
                      "tiles": [{"fact": "trend", "caption": ""}, {"fact": "src1", "caption": ""}]}, f.items, "", [])
    assert [t["fact"] for t in out["tiles"]] == ["day_chg"]


def test_session_title_and_transcript_lookup(tmp_path, monkeypatch):
    assert a.session_title("US.NVDA", "Why up?") == "Ask NVDA · Why up?"
    assert len(a.session_title("US.NVDA", "x" * 200)) < 90
    monkeypatch.setattr(a.Path, "home", lambda: tmp_path)
    sid = "2cf9cf16-826c-485d-9e67-6fc5b113804e"
    d = tmp_path / ".claude" / "projects" / "C--repo-backend-data-ask-sessions"
    d.mkdir(parents=True)
    (d / f"{sid}.jsonl").write_text("{}")
    other = tmp_path / ".claude" / "projects" / "C--my-dev-project"
    other.mkdir()
    (other / "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl").write_text("{}")
    assert a.transcript(sid) == d / f"{sid}.jsonl"
    # never reaches outside the ask folder, never takes a path
    assert a.transcript("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa") is None
    assert a.transcript("../../secret") is None


def test_annual_lines_last_five_years_and_margin():
    pts = lambda vals: [{"period": f"{2019 + i}/FY", "value": v, "yoy": None if i == 0 else 10.0} for i, v in enumerate(vals)]
    fin = {"metrics": {
        "revenue": pts([100e9, 110e9, 120e9, 130e9, 140e9, 150e9]),
        "gross_profit": pts([50e9, 55e9, 60e9, 65e9, 70e9, 90e9]),
        "net_income": pts([10e9]),  # one year only: skipped
    }}
    lines = {fid: (label, line) for fid, label, line in a.annual_lines(fin)}
    assert set(lines) == {"revenue_y", "gross_margin_y"}
    rev = lines["revenue_y"][1]
    assert rev.startswith("2020/FY $110.00B (+10.0% YoY)") and "2019/FY" not in rev
    assert lines["gross_margin_y"][1].endswith("2024/FY 60.0%")
    assert a.annual_lines({}) == []
