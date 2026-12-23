"""Validate data/calls.json and data/briefs.json before committing. Exit 1 on problems."""
import json, re, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
errs = []
calls = json.loads((root / "data/calls.json").read_text())["calls"]
briefs = json.loads((root / "data/briefs.json").read_text())["briefs"]
ids = set()
for c in calls:
    cid = c.get("id", "?")
    if cid in ids: errs.append(f"duplicate id {cid}")
    ids.add(cid)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}_[A-Z.\-]{1,8}", cid): errs.append(f"bad id {cid}")
    for k in ("date", "ticker", "company", "call", "confidence", "entry", "horizon_end", "thesis"):
        if c.get(k) in (None, ""): errs.append(f"{cid}: missing {k}")
    if c.get("call") not in ("Long", "Short", "Avoid"): errs.append(f"{cid}: call must be Long/Short/Avoid")
    if c.get("outcome") not in (None, "Correct", "Wrong", "Flat"): errs.append(f"{cid}: bad outcome")
    if c.get("outcome") and c.get("exit_price") is None: errs.append(f"{cid}: scored without exit_price")
    if not isinstance(c.get("sources", []), list): errs.append(f"{cid}: sources must be a list")
by_date = {}
for c in calls: by_date.setdefault(c["date"], []).append(c)
for d, cs in by_date.items():
    n = sum(1 for c in cs if c.get("is_pick"))
    if n != 1: errs.append(f"{d}: expected exactly 1 pick, found {n}")
    for c in cs:
        if c.get("is_pick") and c.get("exchange") != "NASDAQ": errs.append(f"{c['id']}: pick must be NASDAQ-listed")
for b in briefs:
    if not b.get("date"): errs.append("brief without date")
print("\n".join(errs) if errs else f"OK: {len(calls)} calls, {len(by_date)} editions, {len(briefs)} briefs")
sys.exit(1 if errs else 0)
