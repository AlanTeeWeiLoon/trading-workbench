<div align="center">

# Trading Workbench

**A full-stack trading research platform: strategy detectors, backtests, charting,
paper-order management and a phone app, on top of a broker API.**

![Python](https://img.shields.io/badge/Python-3.14-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-900%20passing-brightgreen)
![Orders](https://img.shields.io/badge/orders-paper--only-orange)

</div>

![Dashboard in demo mode](docs/screenshots/dashboard.png)

> **Try it without a broker account:** demo mode runs the whole app on synthetic market
> data. See [Run the demo](#run-the-demo).

## About This Project

I built this as my own daily trading workbench on the moomoo Open API. It started as a
paper-trading dashboard and grew into a research platform I use every day, on PC and phone.

| | |
|---|---|
| **Size** | ~46k lines of Python, ~107k lines of TypeScript, 900 backend tests |
| **Backend** | FastAPI, SQLAlchemy, SQLite (WAL), pandas, background worker threads |
| **Frontend** | React 19, TypeScript, Tailwind v4, Vite, installable PWA with Web Push |
| **Integrations** | moomoo OpenD gateway (quotes, history, accounts, paper orders), SMTP, Web Push |

This public copy is generated from my private repo by an export script. Third-party
content sources are renamed to neutral names, and personal data never lived in git.

## Engineering Highlights

**1. A safety firewall that makes live trading impossible by construction**
- The order environment is a frozen constant (`SIMULATE`), never read from config.
- One module (`moomoo_client.py`) may import the broker SDK. Every order goes through one
  gate that re-checks the environment and the pinned paper account on each call.
- Startup refuses to run unless a paper account can be pinned. The live-account unlock call
  does not exist anywhere in the code.
- Tests scan the source and fail if any of these rules is broken
  (`tests/test_firewall_source_scan.py`).

**2. Working inside a strict data quota**
- The broker allows history for 300 stocks per 30 days. Candles are cached in SQLite, stored
  raw and served split-adjusted, and scans read the cache only.
- Panels that need fresh data fetch behind an explicit Check button.
- Partial mid-session bars are dropped before any signal is read.

**3. Concurrency without lock-ups**
- Over a dozen background loops (order sync, managed stop/target exits, alerts, push
  notifications) share one SQLite file.
- Rule: never hold a lock or an open DB transaction across a network call. Writes are short,
  retried on `database is locked`, and each loop reports to an Activity panel.

**4. Evidence over opinion**
- Strategy detectors (Force Strike, Bounce, Breakout From Base and others) are pure functions
  shared by the live scanner, the chart markers and the backtester, so all three agree.
- Every backtest records an unbiased measured win rate per setup. A filter is accepted only if
  it beats its baseline by a clear margin, and rejected ideas are written down
  ([docs/STRATEGIES.md](docs/STRATEGIES.md), [docs/TRAILING_STOP_STUDY.md](docs/TRAILING_STOP_STUDY.md)).

**5. One codebase for desktop and phone**
- Responsive layout, tested at 390px (tables become cards), with `@container` queries.
- Installable PWA with an offline shell and per-device Web Push.
- Every GET goes through one client with per-path freshness and invalidation on writes.

## Features

| Area | What It Does |
|---|---|
| **Portfolio** | Equity and P&L, allocation, growth vs the S&P 500, position analyzer with hold / trim / add rules |
| **Strategies** | Rule cards with scanning funnels, live setups, signal tracker, one verdict per ticker |
| **Backtesting** | Replay any strategy over the candle archive: win rate, R multiples, exits compared |
| **Charts** | Candles with zoom and pan, EMA/SMA, MACD, RSI, Stochastic, Bollinger, drawings, alerts on any line |
| **Orders** | Paper order ticket with risk-based sizing presets and app-managed stop / target exits |
| **Research** | Screener with quick screens, earnings calendar and track record, valuation history, themes, rankings |
| **Learning** | Candlestick and indicator references, a 60+ term financial glossary (EN / 中文) |

### Screenshots

All taken in demo mode, so every price is synthetic.

| Stock Page Chart | Backtest |
|---|---|
| ![Candlestick chart with moving averages and the position's cost line](docs/screenshots/chart.png) | ![Five-year backtest of the Force Strike strategy with trade markers](docs/screenshots/backtest.png) |
| Candles, SMA / EMA sets, drawing tools, and the open position's cost line. | 46 trades over 5 years. On a random walk the strategy loses, which is what an honest backtester should show. |

<p align="center">
  <img src="docs/screenshots/phone-home.png" alt="Phone dashboard" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/phone-stock.png" alt="Phone stock page" width="260">
  <br>
  <em>The same app at 390px: bottom tab bar, stacked panels, nothing wider than the screen.</em>
</p>

## Architecture

```mermaid
flowchart LR
  subgraph Client
    PC[Browser] --- Phone[Phone PWA]
  end
  subgraph Backend[FastAPI on :8000]
    R[routers] --> S[services: detectors, backtests, scans]
    S --> DB[(SQLite: candle cache + app data)]
    L[background loops] --> S
    S --> C[moomoo_client.py<br/>single order choke point]
  end
  Client -- /api --> R
  C -- quotes / history / paper orders --> OpenD[moomoo OpenD gateway]
  D[demo_client.py<br/>synthetic data] -. DEMO_MODE .-> S
```

```
backend/
  app/
    moomoo_client.py   the only module that talks to the broker
    safety.py          startup kill-switch (pins the paper account)
    demo_client.py     synthetic stand-in for demo mode
    routers/           thin FastAPI endpoints
    services/          business logic, strategy detectors, background jobs
    db/                SQLAlchemy models
  tests/               pytest suite, including the firewall source scans
frontend/
  src/api/client.ts    cached fetch layer (freshness per path)
  src/components/      pages and panels
docs/                  strategy rules, studies, data storage, mobile access
```

## Run the Demo

Needs Python 3.12+ and Node 20+. No broker account and no OpenD.

```bash
# backend
cd backend
python -m venv .venv
.venv/Scripts/activate          # macOS / Linux: source .venv/bin/activate
pip install -r requirements.txt

# frontend (built once, then served by the backend)
cd ../frontend
npm ci
npm run build

# start in demo mode
cd ../backend
DEMO_MODE=true DB_PATH=data/demo.db python -m uvicorn app.main:app --port 8000
```

On Windows PowerShell the last step is `.\serve.ps1 -Demo` from the repo root.

Open http://localhost:8000. A banner marks demo mode. Prices for 19 tickers are generated
deterministically, the paper account holds a sample portfolio, and orders are disabled.
Pages that need a paid data feed (news, analyst consensus, intraday bars) show as unavailable.

## Run the Tests

```bash
cd backend
python -m pytest tests -q
```

The suite uses a throwaway database, so it never touches your data.

## Live Mode

Live mode needs a moomoo account and the OpenD gateway running locally. Copy
`backend/.env.example` to `backend/.env`, set the OpenD host and port, then start without
`DEMO_MODE`. Orders still go to the paper account only.

## Disclaimer

A personal project for learning and research. Nothing here is financial advice.

## License

[MIT](LICENSE)
