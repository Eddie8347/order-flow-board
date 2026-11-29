#!/usr/bin/env python3
"""Rebuilds the bundled CSI 300 list (src/data/hs300.json).

Sources:
  - members: the CSI site, via akshare index_stock_cons_csindex(symbol='000300')
  - sectors: Shenwan level-1 (2021 edition), from liuhuanyong/ChainKnowledgeGraph
    data/company_industry.json (company -> Shenwan L3 code; L1 is the first two
    digits + '0000'), plus Eastmoney per-stock industry
    (akshare stock_individual_info_em) for names added after that snapshot,
    mapped to L1 with EASTMONEY_TO_L1 below.

Run it when the index rebalances (CSI reviews members every June and December):
  python3 scripts/build-hs300.py
Requires Python 3 + akshare + network to csindex.com.cn and githubusercontent.com.
"""
import json
import urllib.request
from collections import Counter

import akshare as ak

L1ID = {
    "110000": "agriculture", "220000": "chemicals", "230000": "steel",
    "240000": "nonferrous", "270000": "electronics", "280000": "autos",
    "330000": "appliances", "340000": "food", "350000": "textiles",
    "360000": "lightmfg", "370000": "pharma", "410000": "utilities",
    "420000": "transport", "430000": "realestate", "450000": "retail",
    "460000": "services", "480000": "bank", "490000": "nonbank",
    "510000": "conglomerates", "610000": "buildingmats", "620000": "construction",
    "630000": "powerequip", "640000": "machinery", "650000": "defense",
    "710000": "computer", "720000": "media", "730000": "telecom",
    "740000": "coal", "750000": "petrochem", "760000": "environmental",
    "770000": "beauty",
}

# Eastmoney per-stock industry -> Shenwan L1. Eastmoney's industry names are
# Shenwan L2/L3 names, so each maps to exactly one L1. Only used for names the
# ChainKnowledgeGraph snapshot does not cover yet.
EASTMONEY_TO_L1 = {
    "小金属": "nonferrous", "物流": "transport", "通信设备": "telecom",
    "IT服务Ⅱ": "computer", "软件开发": "computer", "半导体": "electronics",
    "航空装备Ⅱ": "defense", "电力": "utilities", "油气开采Ⅱ": "petrochem",
    "通信服务": "telecom", "证券Ⅱ": "nonbank", "银行Ⅱ": "bank",
    "基础建设": "construction", "消费电子": "electronics",
    "光伏设备": "powerequip", "医疗器械": "pharma", "生物制品": "pharma",
}


def load_jsonl(url):
    with urllib.request.urlopen(url, timeout=30) as resp:
        return [json.loads(line) for line in resp.read().decode("utf-8").splitlines() if line.strip()]


def main():
    df = ak.index_stock_cons_csindex(symbol="000300")
    members = [(str(r["成分券代码"]).zfill(6), r["成分券名称"]) for _, r in df.iterrows()]
    print(f"CSI 300: {len(members)} members, as of {df['日期'].iloc[0]}")

    ci = load_jsonl("https://raw.githubusercontent.com/liuhuanyong/ChainKnowledgeGraph/master/data/company_industry.json")
    code2l1 = {row["company_code"].split(".")[0]: row["industry_code"][:2] + "0000" for row in ci}

    out, missing = [], []
    for code, name in members:
        l1 = code2l1.get(code)
        if l1 and l1 in L1ID:
            out.append([code, name, L1ID[l1]])
        else:
            missing.append((code, name))

    patched = 0
    for code, name in missing:
        try:
            info = ak.stock_individual_info_em(symbol=code)
            industry = dict(zip(info["item"], info["value"])).get("行业")
        except Exception as e:  # noqa: BLE001 - keep the name, report it below
            print(f"  {code} {name}: industry lookup failed ({e})")
            industry = None
        sector = EASTMONEY_TO_L1.get(industry or "")
        if sector:
            out.append([code, name, sector])
            patched += 1
        else:
            print(f"  {code} {name}: no sector (Eastmoney industry: {industry!r})")
            out.append([code, name, "other"])

    out.sort(key=lambda m: m[0])
    body = {
        "source": "csindex constituents + ChainKnowledgeGraph Shenwan 2021 L1 mapping + Eastmoney per-stock industry for names added after the mapping snapshot",
        "updated": df["日期"].iloc[0],
        "members": out,
    }
    text = json.dumps(body, ensure_ascii=False, separators=(",", ":")).replace("],[", "],\n[")
    with open("src/data/hs300.json", "w", encoding="utf-8") as f:
        f.write(text + "\n")
    counts = Counter(s for _, _, s in out)
    print(f"wrote {len(out)} members to src/data/hs300.json "
          f"({len(out) - len(missing)} from the mapping, {patched} patched, "
          f"{sum(1 for m in out if m[2] == 'other')} unmapped)")
    print("sector counts:", dict(sorted(counts.items(), key=lambda kv: -kv[1])))


if __name__ == "__main__":
    main()
