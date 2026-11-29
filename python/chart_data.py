#!/usr/bin/env python3
"""
chart_data.py — H1 candle data for the chart renderer.

Two modes:

1. REAL (when a price source is configured):
   Set PRICE_API_URL to a JSON candle endpoint that returns, for a pair,
   a list of candles. The endpoint must accept GET with query params
   `pair` (e.g. XAUUSD) and `interval` (e.g. 1h) and return either
       {"candles": [{"t": <unix s>, "o":..,"h":..,"l":..,"c":..,"v":..}, ...]}
   or a bare JSON list of such objects. Times are UTC unix seconds.
   Auth (if any) goes in PRICE_API_KEY, sent as `Authorization: Bearer <key>`.
   Response candles are returned with source=<the URL host>, simulated=False.

2. SIMULATED (default — no source configured):
   Deterministic candles seeded by (pair + date), so the same pair on the
   same day always draws the same chart for one user, while different days
   / pairs differ. Flagged simulated=True, source="simulated". The video
   MUST show "Dữ liệu mô phỏng" in this mode (render.py does that).

TODO (needs Hiếu's decision — CHECKLIST.md §3, SPEC.md §6):
  Choose a real H1 price provider (cost, rate limits, licence to show the
  data inside videos). Candidates to evaluate: OANDA, Twelve Data,
  Finnhub, Alpha Vantage, Binance (BTCUSD only), MetaTrader broker feed.
  Until that decision is made, DO NOT hard-code a provider here — the
  generic PRICE_API_URL hook above is the integration point, and the
  simulated fallback keeps the app working offline.
"""

from __future__ import annotations

import hashlib
import math
import os
import random
from datetime import datetime, timezone

CANDLE_COUNT_DEFAULT = 60

# Plausible base prices used ONLY for the simulated fallback (not real data).
_BASE_PRICE = {
    "XAUUSD": 2650.0,
    "EURUSD": 1.0850,
    "GBPUSD": 1.2700,
    "BTCUSD": 97500.0,
}

# Typical H1 volatility (fraction of price) for the simulated fallback.
_VOLATILITY = {
    "XAUUSD": 0.0016,
    "EURUSD": 0.0009,
    "GBPUSD": 0.0010,
    "BTCUSD": 0.0040,
}

# Tick size used to round simulated prices to a realistic precision.
_TICK = {
    "XAUUSD": 0.1,
    "EURUSD": 0.0001,
    "GBPUSD": 0.0001,
    "BTCUSD": 1.0,
}


def _seed_for(pair: str, date: str) -> int:
    """Deterministic seed from pair + date (YYYY-MM-DD)."""
    digest = hashlib.sha256(f"tradeclip:{pair}:{date}".encode()).hexdigest()
    return int(digest[:12], 16)


def simulated_candles(pair: str, count: int = CANDLE_COUNT_DEFAULT,
                      date: str | None = None,
                      end_price: float | None = None) -> list[dict]:
    """Deterministic random-walk H1 candles. Flagged simulated — never real."""
    pair = pair.upper()
    date = date or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    rng = random.Random(_seed_for(pair, date))
    base = _BASE_PRICE.get(pair, 100.0)
    vol = _VOLATILITY.get(pair, 0.001)
    tick = _TICK.get(pair, 0.01)

    # Start of the current UTC hour; candles are consecutive H1 bars.
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    start_ts = int(now.timestamp()) - count * 3600

    price = end_price if end_price is not None else base
    # Walk backwards from the end price so the last candle lands on it.
    closes = [price]
    for _ in range(count - 1):
        closes.append(closes[-1] / (1 + rng.gauss(0, vol)))
    closes.reverse()

    candles = []
    for i, close in enumerate(closes):
        open_ = closes[i - 1] if i else close / (1 + rng.gauss(0, vol))
        high = max(open_, close) * (1 + abs(rng.gauss(0, vol * 0.4)))
        low = min(open_, close) * (1 - abs(rng.gauss(0, vol * 0.4)))
        volume = int(rng.uniform(300, 2500))
        rnd = lambda p: round(round(p / tick) * tick, 10)
        candles.append({
            "t": start_ts + i * 3600,
            "o": rnd(open_), "h": rnd(high), "l": rnd(low),
            "c": rnd(close), "v": volume,
        })
    return candles


def fetch_real_candles(pair: str, count: int = CANDLE_COUNT_DEFAULT,
                      timeout_s: float = 10.0) -> list[dict]:
    """Fetch real H1 candles from the configured PRICE_API_URL.

    Raises RuntimeError / requests errors on any failure — the caller falls
    back to simulated candles and flags the video accordingly.
    """
    import requests  # local import: requests is optional for offline use

    url = os.environ["PRICE_API_URL"]
    headers = {}
    if os.environ.get("PRICE_API_KEY"):
        headers["Authorization"] = f"Bearer {os.environ['PRICE_API_KEY']}"
    resp = requests.get(url, params={"pair": pair.upper(), "interval": "1h",
                                     "limit": count},
                        headers=headers, timeout=timeout_s)
    resp.raise_for_status()
    data = resp.json()
    raw = data["candles"] if isinstance(data, dict) else data
    candles = []
    for c in raw[-count:]:
        candles.append({
            "t": int(c["t"]),
            "o": float(c["o"]), "h": float(c["h"]),
            "l": float(c["l"]), "c": float(c["c"]),
            "v": float(c.get("v", 0)),
        })
    if not candles:
        raise RuntimeError("price source returned no candles")
    return candles


def get_candles(pair: str, count: int = CANDLE_COUNT_DEFAULT,
                date: str | None = None,
                end_price: float | None = None) -> dict:
    """Public entry point used by render.py.

    Returns {"candles": [...], "simulated": bool, "source": str,
             "fetch_time": ISO-8601 UTC}.
    Real data is used ONLY if PRICE_API_URL is set AND the fetch succeeds;
    any failure falls back to simulated candles (flagged) instead of
    crashing the render — but the fallback is always labelled.
    """
    fetch_time = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if os.environ.get("PRICE_API_URL"):
        try:
            candles = fetch_real_candles(pair, count)
            return {"candles": candles, "simulated": False,
                    "source": os.environ["PRICE_API_URL"],
                    "fetch_time": fetch_time}
        except Exception as e:  # network / bad response / empty
            print(f"[chart_data] real price fetch failed ({e}); "
                  "falling back to simulated candles", flush=True)
    return {"candles": simulated_candles(pair, count, date, end_price),
            "simulated": True, "source": "simulated",
            "fetch_time": fetch_time}


def ema(values: list[float], period: int = 9) -> list[float | None]:
    """EMA(9) for the chart overlay; None until enough data."""
    if not values:
        return []
    k = 2 / (period + 1)
    out: list[float | None] = []
    prev = None
    for i, v in enumerate(values):
        if i < period - 1:
            out.append(None)
        elif i == period - 1:
            prev = sum(values[:period]) / period
            out.append(prev)
        else:
            prev = v * k + prev * (1 - k)
            out.append(prev)
    return out


if __name__ == "__main__":
    import argparse, json
    ap = argparse.ArgumentParser(description="Fetch H1 candles (real or simulated).")
    ap.add_argument("--pair", default="XAUUSD")
    ap.add_argument("--count", type=int, default=CANDLE_COUNT_DEFAULT)
    args = ap.parse_args()
    print(json.dumps(get_candles(args.pair, args.count),
                     ensure_ascii=False, indent=2))
