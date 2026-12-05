"""insight.py post refuses a note that publishes a guessed or mismatched ticker
(2026-11-20: Anthropic went out as AMT in four notes)."""
from app.services.ticker_check import check_note, hedged, mismatched


def test_hedged_guesses_are_caught():
    # the four real 2026-11-20 lines
    for line in [
        "• 新股 IPO 股（代码识别为 AMT 的新上市股）：开盘价开太高",
        "• **新上市大模型股（转录写作 AMT，名称存疑）** 上市首日",
        "• `AMT`（口播代码，待核实）**Anthropic** 递交招股书",
        "发行价 **70-78 美元**（代码按语音转写为 AMT，未核实）。",
        "• 另有一只（疑似 DELL）：极限指标出现苗头",
    ]:
        assert hedged(line), line


def test_honest_unknowns_and_market_words_pass():
    for line in [
        "• **另一只太阳能股**（转写不清，名称存疑）：财报",  # no ticker shown: allowed
        "• `NVDA` 短期利空落地，长期不确定性增加",  # 不确定性 = market uncertainty
        "• 亚马逊与某公司（疑为STT误识，未能确认）签约",  # STT is not a ticker
        "• `LITE`（Lumentum，STT 写作 \"Lomanton\"）并购传闻",  # STT spelling of a NAME
        "Neuron 把CUDA代码转写为自研芯片代码",
    ]:
        assert not hedged(line), line


def test_name_beside_wrong_chip():
    assert mismatched("• `AMT` Anthropic 今日上市")
    assert mismatched("• Anthropic（`ANTH`）发行价 83")
    assert mismatched("• `CRWV` 假股文 115-135")
    assert not mismatched("• `ANT` Anthropic 今日上市")
    assert not mismatched("• `GOOG` 谷歌 TPU")  # either share class is fine


def test_chip_led_bullet_about_another_company_passes():
    # house style: the chip is the stock the news is about; the subject can differ
    assert not mismatched("• `ORCL` 微软不续签AI算力合同；甲骨文称需求仍强")
    assert not mismatched("• `MSFT` / `INTC`：微软 Azure 芯片将采用英特尔封装")
    assert not mismatched("• `AMZN` 持有 Anthropic 股份")  # not adjacent


def test_check_note_reads_cards_too():
    assert check_note("", [{"code": "US.AMT", "name": "Anthropic"}])
    assert check_note("", [{"code": "US.LLY", "name": "礼来", "note": "`LLY`（里来，未核实）"}])
    assert not check_note("• `ANT` Anthropic 上市", [{"code": "US.ANT", "name": "Anthropic"}])
