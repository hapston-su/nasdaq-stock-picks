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
    if c.get("kind") == "Big mover":
        if c.get("call") not in ("Long", "Short"): errs.append(f"{cid}: a Big mover must be Long or Short (say which way it may move)")
        if not (isinstance(c.get("entry"), (int, float)) and 10 <= c["entry"] < 100): errs.append(f"{cid}: a Big mover must be priced $10-99 at entry")
        if c.get("is_pick"): errs.append(f"{cid}: a Big mover cannot be the pick")
        if not c.get("catalyst_summary"): errs.append(f"{cid}: Big mover needs catalyst_summary (why it could move a lot)")
by_date = {}
for c in calls: by_date.setdefault(c["date"], []).append(c)
for d, cs in by_date.items():
    n = sum(1 for c in cs if c.get("is_pick"))
    if n != 1: errs.append(f"{d}: expected exactly 1 pick, found {n}")
    for c in cs:
        if c.get("is_pick") and c.get("exchange") != "NASDAQ": errs.append(f"{c['id']}: pick must be NASDAQ-listed")
    if sum(1 for c in cs if c.get("kind") == "Big mover") > 5: errs.append(f"{d}: at most 5 Big movers per edition")
for b in briefs:
    if not b.get("date"): errs.append("brief without date")
    if b.get("missed"):
        if b["date"] in by_date: errs.append(f"{b['date']}: marked missed but has calls")
        if not b.get("note"): errs.append(f"{b['date']}: missed edition needs a short note")
rl = root / "data/run_log.json"
if rl.exists():
    for r in json.loads(rl.read_text()).get("runs", []):
        if not r.get("run_at") or r.get("status") not in ("published", "scored_only", "nothing_to_do", "missed", "partial", "failed"):
            errs.append(f"run_log: bad entry {r}")
import datetime as _dt
by_ticker = {}
for c in sorted(calls, key=lambda x: x["date"]):
    prev = by_ticker.get(c["ticker"])
    if prev and prev["call"] != c["call"] and (_dt.date.fromisoformat(c["date"]) - _dt.date.fromisoformat(prev["date"])).days <= 7:
        v = c.get("changed_view")
        if not v: errs.append(f"{c['id']}: call changed from {prev['call']} ({prev['date']}) - add changed_view")
        else:
            for k in ("previous_id", "previous_date", "previous_call", "previous_entry", "reason"):
                if v.get(k) in (None, ""): errs.append(f"{c['id']}: changed_view.{k} missing")
    by_ticker[c["ticker"]] = c
rp = root / "data/desk_replies.json"
if rp.exists():
    seen = set()
    for r in json.loads(rp.read_text()).get("replies", []):
        k = r.get("key", "")
        if not re.fullmatch(r"(post|c)-\d+", k): errs.append(f"reply: bad key {k!r}")
        if k in seen: errs.append(f"reply: duplicate key {k}")
        seen.add(k)
        if (r.get("post_id") is None) == (r.get("pick_id") is None): errs.append(f"reply {k}: needs exactly one of post_id / pick_id")
        if not (1 <= len(r.get("body", "")) <= 4000): errs.append(f"reply {k}: body must be 1-4000 characters")
        if not r.get("created_at"): errs.append(f"reply {k}: missing created_at")
pp = root / "data/proposals.json"
if pp.exists():
    pj = json.loads(pp.read_text()); seen = set()
    for x in pj.get("proposals", []):
        k = x.get("key", "")
        if not re.fullmatch(r"[a-z0-9-]{3,60}", k): errs.append(f"proposal: bad key {k!r}")
        if k in seen: errs.append(f"proposal: duplicate key {k}")
        seen.add(k)
        for f in ("title", "suggestion"):
            if not x.get(f): errs.append(f"proposal {k}: missing {f}")
        if x.get("work_status", "not_started") not in ("not_started", "pr_open", "merged", "closed"): errs.append(f"proposal {k}: bad work_status")
        if "decision" in x: errs.append(f"proposal {k}: the team must never set 'decision' (only the admin decides on the site)")
        if not all(isinstance(i, int) for i in x.get("feedback_ids", [])): errs.append(f"proposal {k}: feedback_ids must be numbers")
    for r in pj.get("reviewed_only", []):
        if not isinstance(r.get("feedback_id"), int): errs.append("reviewed_only: feedback_id must be a number")
print("\n".join(errs) if errs else f"OK: {len(calls)} calls, {len(by_date)} editions, {len(briefs)} briefs")
sys.exit(1 if errs else 0)
