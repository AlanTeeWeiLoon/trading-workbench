"""AI theme explanations are filtered to known themes with backed numbers,
and theme news is flagged when it names the stock (services/theme_why_service.py)."""
from app.services import theme_why_service as W


def test_clean_keeps_known_ids_scrubs_and_drops_unbacked_numbers():
    raw = {"themes": [
        {"id": "P1", "why": "Data-center GPUs are 91.8% of revenue.", "relevance": "core"},
        {"id": "P2", "why": "Sold 40 million chips last year. Its CUDA software runs robots.", "relevance": "partial"},
        {"id": "P9", "why": "Not a theme we asked about.", "relevance": "core"},
        {"id": "P3", "why": "Mail me at a@b.com about it.", "relevance": "weird"},
        {"id": "P1", "why": "duplicate", "relevance": "core"},
    ]}
    ids = {"P1": "Data Center", "P2": "Robotics", "P3": "Metaverse"}
    out = W.clean(raw, ids, [91.8], [])
    assert [o["plate_code"] for o in out] == ["P1", "P2", "P3"]
    assert out[0]["why"] == "Data-center GPUs are 91.8% of revenue."
    assert out[1]["why"] == "Its CUDA software runs robots."  # unbacked 40 million dropped
    assert "[redacted]" in out[2]["why"] and out[2]["relevance"] == "partial"


class FakeClient:
    def search_news(self, kw, max_count=15):
        self.kw = kw
        return [
            {"title": "Skild AI Taps NVIDIA Physical AI", "source": "Nvidia", "publish_time": "2026/9/10"},
            {"title": "Hesai unveils Physical AI platform", "source": "PR Newswire", "publish_time": "2026/10/15"},
            {"title": "Hesai unveils Physical AI platform", "source": "dup", "publish_time": "2026/10/15"},
        ]


def test_theme_news_newest_first_and_flags_mentions():
    c = FakeClient()
    out = W.theme_news(c, "US.NVDA", "Physical AI", "NVIDIA Corp")
    assert c.kw == "NVDA Physical AI"
    assert [n["date"] for n in out] == ["2026-10-15", "2026-09-10"]
    assert [n["mentions"] for n in out] == [False, True]
