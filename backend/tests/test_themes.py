"""moomoo plate tags sorted into themes / baskets / clutter, tidied names,
and themes ranked most specific first (services/themes_service.py)."""
import pytest

from app.services import themes_service as T


@pytest.mark.parametrize(
    "name, ptype, kind",
    [
        ("AI Chip", "CONCEPT", "theme"),
        ("Intelligent driving concept stocks", "CONCEPT", "theme"),
        ("ARK Portfolio", "CONCEPT", "basket"),
        ("Duan Yongping chicang gainian", "CONCEPT", "basket"),
        ("Government Pension Fund of Norway", "OTHER", "basket"),
        ("Fed Rate Cut Beneficiaries", "OTHER", "basket"),
        ("BATMMAAN", "CONCEPT", "basket"),
        ("Regular Savings Plan", "OTHER", None),
        ("HK券商美股定投", "OTHER", None),
        ("Top Gainers Yesterday", "CONCEPT", None),
        ("Semiconductors", "OTHER", None),  # the OTHER duplicate of a concept
        ("Semiconductors", "INDUSTRY", None),
    ],
)
def test_tags_are_classified(name, ptype, kind):
    assert T.classify(name, ptype) == kind


@pytest.mark.parametrize(
    "raw, clean",
    [
        ("AI glasses concept stocks", "AI Glasses"),
        ("Stargate Concept Stocks", "Stargate"),
        ("CPU Concept", "CPU"),
        ("Data storage stock", "Data Storage"),
        ("Duan Yongping chicang gainian", "Duan Yongping Portfolio"),
        ("Government Pension Fund of Norway", "Government Pension Fund of Norway"),
        ("DeepSeek Beneficiaries", "DeepSeek Beneficiaries"),
        ("NVIDIA Portfolio", "NVIDIA Portfolio"),
        ("China Concept Stocks", "China Concept Stocks"),
    ],
)
def test_names_are_tidied(raw, clean):
    assert T.clean_name(raw) == clean


class FakeClient:
    def __init__(self, plates, sizes):
        self.plates, self._cache = plates, {}
        for code, n in sizes.items():
            self._cache[f"platemem:{code}"] = (float("inf"), [{}] * n)

    def owner_plates(self, code):
        return self.plates


def test_themes_rank_most_specific_first_and_merge_duplicates(monkeypatch):
    queued = []
    monkeypatch.setattr(T, "queue_sizes", lambda c, codes: queued.extend(codes))
    monkeypatch.setattr("app.services.theme_why_service.saved", lambda code: {})
    c = FakeClient(
        [
            {"code": "P1", "name": "Artificial Intelligence", "type": "CONCEPT"},
            {"code": "P2", "name": "AI Chip", "type": "CONCEPT"},
            {"code": "P3", "name": "Autonomous Driving", "type": "CONCEPT"},
            {"code": "P4", "name": "Intelligent driving concept stocks", "type": "CONCEPT"},
            {"code": "P5", "name": "Robotics", "type": "CONCEPT"},
            {"code": "P8", "name": "Metaverse", "type": "CONCEPT"},
            {"code": "P6", "name": "ARK Portfolio", "type": "CONCEPT"},
            {"code": "P7", "name": "moomoo jp", "type": "OTHER"},
        ],
        {"P1": 50, "P2": 12, "P3": 30, "P4": 20, "P8": 11},
    )
    out = T.stock_themes(c, "US.NVDA")
    assert [t["name"] for t in out["themes"]] == ["AI Chip", "Intelligent Driving", "Artificial Intelligence", "Robotics", "Metaverse"]
    assert [t["name"] for t in out["baskets"]] == ["ARK Portfolio"]
    assert queued == ["P5", "P6"]  # unknown sizes are fetched in the background


def test_explained_core_themes_lead(monkeypatch):
    monkeypatch.setattr(T, "queue_sizes", lambda c, codes: None)
    monkeypatch.setattr(
        "app.services.theme_why_service.saved",
        lambda code: {"P1": {"why": "Its GPUs train models.", "relevance": "core", "created_at": "x"},
                      "P2": {"why": "Old crypto-mining demand.", "relevance": "loose", "created_at": "x"}},
    )
    c = FakeClient(
        [{"code": "P1", "name": "Artificial Intelligence", "type": "CONCEPT"},
         {"code": "P2", "name": "Crypto Mining", "type": "CONCEPT"},
         {"code": "P3", "name": "Robotics", "type": "CONCEPT"}],
        {"P1": 50, "P2": 5, "P3": 20},
    )
    out = T.stock_themes(c, "US.NVDA")["themes"]
    assert [t["name"] for t in out] == ["Artificial Intelligence", "Robotics", "Crypto Mining"]
    assert out[0]["why"] == "Its GPUs train models." and out[1]["why"] is None
