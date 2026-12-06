#!/usr/bin/env python3
"""Scheduled IQWealth snapshot for MX Dollar. No secondary market sources."""
import json
import os
import datetime as dt
import urllib.request
import urllib.error
from pathlib import Path

BASE = "https://iraqsm.com/data/"
OUT = Path(__file__).with_name("data.json")

def load(name):
    request = urllib.request.Request(BASE + name + ".json", headers={"Accept": "application/json", "User-Agent": "MazenmiX/1.0"})
    with urllib.request.urlopen(request, timeout=20) as response:
        payload = json.load(response)
    if payload.get("publisher") != "IQWealth (iraqsm.com)":
        raise ValueError(f"Unexpected {name} feed publisher")
    return payload

def direct_snapshot():
    fx = load("fx")
    gold = load("gold")
    currencies = load("currencies")
    quote = fx.get("parallel", {})
    buy, sell = float(quote["buy"]), float(quote["sell"])
    published = quote["publishedAt"]
    if not (800 <= buy <= 3500 and 800 <= sell <= 3500 and published):
        raise ValueError("Invalid IQWealth cash quote")
    karats = {}
    for row in gold.get("gramByCarat", []):
        k = int(row["karat"])
        if k in (18, 21, 24) and 100000 < float(row["mithqalIqd"]) < 3000000:
            karats["k" + str(k)] = round(float(row["mithqalIqd"]))
    per_usd = {"USD": 1}
    per_usd.update({k: float(v) for k, v in currencies.get("perUsd", {}).items()
                   if len(k) == 3 and k.isupper() and 0 < float(v) < 1e9 and k != "IQD"})
    data = {
        "kifah": {"buy": round(buy * 100), "sell": round(sell * 100)},
        "harithiya": {}, "kukh": {}, "kukh_rates": {},
        "gold": karats,
        "gold_meta": {"source": "IQWealth", "source_url": "https://iraqsm.com/gold",
                      "as_of": gold.get("asOf"), "generated_at": gold.get("generatedAt")},
        "currencies": {"perUsd": per_usd, "asOf": currencies.get("asOf"),
                       "generatedAt": currencies.get("generatedAt"), "source": "IQWealth"},
        "usd_meta": {"source": "IQWealth", "source_url": "https://iraqsm.com/fx",
                     "published_at": published, "stale": quote.get("stale", False),
                     "note": "Kifah sell (IQWealth)"},
        "cbi": {"source": "IQWealth", "rates": {"USD": fx.get("official", {}).get("cbi")},
                "confirmed": fx.get("official", {}).get("confirmed")},
        "source": "IQWealth", "source_url": "https://iraqsm.com/en",
        "updated_at": fx.get("generatedAt"), "as_of": fx.get("asOf")
    }
    return data

def parse_time(value):
    stamp = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("Publication timezone missing")
    return stamp.astimezone(dt.timezone.utc)

def relay_snapshot():
    # Existing first-party MX Dollar live API, which uses IQWealth exclusively.
    req = urllib.request.Request("https://mxdollar.pages.dev/api/market",
                                 headers={"Accept": "application/json", "User-Agent": "MX-Dollar-Refresh/1.0"})
    with urllib.request.urlopen(req, timeout=35) as response:
        data = json.load(response)
    if data.get("source") != "IQWealth" or data.get("source_url") != "https://iraqsm.com/en":
        raise ValueError("Unexpected market relay source")
    meta = data["usd_meta"]
    if meta.get("source") != "IQWealth" or meta.get("source_url") != "https://iraqsm.com/fx":
        raise ValueError("Unexpected FX relay source")
    if data.get("gold_meta", {}).get("source") != "IQWealth" or data.get("currencies", {}).get("source") != "IQWealth":
        raise ValueError("Unexpected non-FX relay source")
    if data.get("error"):
        print("::warning::Some non-FX feeds unavailable; only verified sections will be updated")
    # The live endpoint's updated_at is request time, not source publication.
    data["updated_at"] = meta["published_at"]
    return data

def validate(data):
    quote = data["kifah"]
    buy, sell = float(quote["buy"]), float(quote["sell"])
    if not (80000 <= buy <= 350000 and 80000 <= sell <= 350000):
        raise ValueError("Invalid IQWealth cash quote")
    if not all(100000 < float(data["gold"][k]) < 3000000 for k in ("k18","k21","k24")):
        raise ValueError("Incomplete gold snapshot")
    if len(data["currencies"]["perUsd"]) < 2:
        raise ValueError("Incomplete currency snapshot")
    published = parse_time(data["usd_meta"]["published_at"])
    now = dt.datetime.now(dt.timezone.utc)
    if published > now + dt.timedelta(minutes=10):
        raise ValueError("Future source publication")
    stale = data["usd_meta"].get("stale") is True or now - published > dt.timedelta(hours=36)
    data["usd_meta"].update(stale=stale, state="stale" if stale else "current")
    return published

def retain_missing_sections(data, previous):
    # A gold or currency outage must not block a valid new FX publication.
    if previous is None:
        return
    for section, meta_key, time_key in (("gold", "gold_meta", "generated_at"), ("currencies", "currencies", "generatedAt")):
        meta = data.get(meta_key, {})
        old_meta = previous.get(meta_key, {})
        try:
            stamp = parse_time(meta.get(time_key))
            if old_meta.get(time_key) and stamp < parse_time(old_meta[time_key]):
                raise ValueError("Older publication")
            if stamp > dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=10):
                raise ValueError("Future publication")
            if section == "gold":
                if not all(100000 < float(data[section][k]) < 3000000 for k in ("k18","k21","k24")):
                    raise ValueError("Incomplete gold")
            elif len(data[section]["perUsd"]) < 2:
                raise ValueError("Incomplete currency book")
        except (ValueError, TypeError, KeyError):
            if section not in previous or old_meta.get("source") != "IQWealth":
                raise ValueError("No verified previous " + section)
            data[section] = previous[section].copy()
            data[meta_key] = {**old_meta, "stale": True}
            print("::warning::Retained last verified " + section + " publication")

def main():
    previous = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else None
    errors = []
    for name, fetch in (("IQWealth direct", direct_snapshot), ("MX Dollar verified live API", relay_snapshot)):
        try:
            data = fetch()
            retain_missing_sections(data, previous)
            published = validate(data)
            if previous is not None and published < parse_time(previous["usd_meta"]["published_at"]):
                raise ValueError("Source publication is older than saved snapshot")
            if previous is not None:
                for section, field in (("gold_meta", "generated_at"), ("currencies", "generatedAt")):
                    old, new = previous.get(section, {}).get(field), data.get(section, {}).get(field)
                    if old and (not new or parse_time(new) < parse_time(old)):
                        raise ValueError("Older or missing " + section + " publication")
            break
        except (OSError, ValueError, KeyError, TypeError) as exc:
            errors.append(name + ": " + str(exc))
    else:
        print("::warning::Verified IQWealth refresh unavailable; previous snapshot retained. " + " | ".join(errors))
        if previous is None or os.environ.get("DAILY_CHECK") == "true":
            raise RuntimeError("All verified IQWealth update paths failed")
        if dt.datetime.now(dt.timezone.utc) - parse_time(previous["usd_meta"]["published_at"]) > dt.timedelta(hours=36) and previous["usd_meta"].get("stale") is not True:
            previous["usd_meta"].update(stale=True, state="stale")
            OUT.write_text(json.dumps(previous, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return
    if data != previous:
        OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{name}: IQWealth Kifah SELL {data['kifah']['sell']/100} IQD/USD · published {published.isoformat()}")

if __name__ == "__main__":
    main()
