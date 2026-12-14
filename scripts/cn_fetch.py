#!/usr/bin/env python3
"""A-share data bridge: the Node server calls akshare through this script.

Why a bridge: akshare is Python; the board's server is Node. The script prints
one JSON document per call, so the server never parses pandas output.

Commands (all read-only, no key needed):
  constituents                  CSI 300 members from the official CSI site
                                (akshare index_stock_cons_csindex, symbol 000300)
  bars <code> <start> <end> [etf]     5-minute bars (Eastmoney, via akshare
                                stock_zh_a_hist_min_em, period 5). start/end are
                                'YYYY-MM-DD HH:MM:SS' Shanghai wall time.
                                With the etf flag, fund_etf_hist_min_em instead:
                                the stock endpoint returns nothing for ETFs.
  fundflow                      today's net inflow per stock, whole A-share
                                market (akshare stock_fund_flow_individual_ths)

Eastmoney stamps 5-minute bars at the bar END (09:35 for the 09:30-09:35 bar);
bars are shifted to the bar START so the server can treat them like the US board's bars.
Volumes are in 手 (100 shares), as Eastmoney reports them. Times are epoch ms.
"""
import json
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

SH = ZoneInfo("Asia/Shanghai")


def _out(obj):
    print(json.dumps(obj, ensure_ascii=False))
    sys.exit(0)


def _fail(msg):
    print(json.dumps({"error": msg}, ensure_ascii=False), file=sys.stderr)
    sys.exit(1)


def _shanghai(dt):
    """A naive pandas timestamp is Shanghai wall time; pin it to that zone."""
    if getattr(dt, "tzinfo", None) is None:
        return dt.replace(tzinfo=SH)
    return dt


def constituents():
    import akshare as ak

    df = ak.index_stock_cons_csindex(symbol="000300")
    rows = [
        {"code": str(r["成分券代码"]).zfill(6), "name": r["成分券名称"],
         "exchange": r["交易所"]}
        for _, r in df.iterrows()
    ]
    _out({"asOf": str(df["日期"].iloc[0]), "members": rows})


def bars(code, start, end, etf=False):
    import akshare as ak

    # ETFs go through the fund endpoint: the stock endpoint answers nothing
    # for them (akshare returns None and the code below would crash on it).
    fn = ak.fund_etf_hist_min_em if etf else ak.stock_zh_a_hist_min_em
    df = fn(symbol=code, period="5", start_date=start, end_date=end)
    import pandas as pd

    out = []
    for _, r in df.iterrows():
        # Eastmoney time is the bar end; shift to the bar start. The column
        # comes back as a string in some akshare/pandas combinations.
        dt = pd.to_datetime(r["时间"]).to_pydatetime()
        t = (_shanghai(dt) - timedelta(minutes=5)).timestamp() * 1000
        out.append({
            "t": int(t), "o": float(r["开盘"]), "h": float(r["最高"]),
            "l": float(r["最低"]), "c": float(r["收盘"]), "v": float(r["成交量"]),
        })
    _out({"symbol": code, "bars": out})


def parse_wan(v):
    """'5011.25万' / '3.43亿' / '-932.64万' -> yuan (float)."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(",", "")
    if not s or s in {"-", "--"}:
        return None
    try:
        if s.endswith("亿"):
            return float(s[:-1]) * 1e8
        if s.endswith("万"):
            return float(s[:-1]) * 1e4
        return float(s)
    except ValueError:
        return None


def fundflow():
    import akshare as ak

    df = ak.stock_fund_flow_individual_ths()
    out = [
        {"code": str(r["股票代码"]).zfill(6), "name": r["股票简称"],
         "netInflow": parse_wan(r["净额"])}
        for _, r in df.iterrows()
    ]
    _out({"rows": out})


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if cmd == "constituents":
            constituents()
        elif cmd == "bars" and len(sys.argv) in (5, 6):
            bars(sys.argv[2], sys.argv[3], sys.argv[4], etf=len(sys.argv) == 6 and sys.argv[5] == "etf")
        elif cmd == "fundflow":
            fundflow()
        else:
            _fail("usage: cn_fetch.py constituents | bars <code> <start> <end> [etf] | fundflow")
    except Exception as e:  # akshare/network errors surface as a JSON error
        _fail(f"{type(e).__name__}: {e}")
