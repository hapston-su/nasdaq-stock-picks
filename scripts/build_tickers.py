"""Build data/tickers.json (ticker, company name, exchange) for the Wishlist search box.
Source: public daily lists from github.com/rreichel3/US-Stock-Symbols (Nasdaq screener data).
Usage: python3 scripts/build_tickers.py <dir with nasdaq.json nyse.json amex.json>
Keeps common stocks with market cap >= $1 billion."""
import json, re, sys, pathlib
src = pathlib.Path(sys.argv[1]); root = pathlib.Path(__file__).resolve().parent.parent
SKIP = re.compile(r"(\b(warrants?|units?|rights?|preferred|notes?|debentures?|subordinated|perpetual|fixed-to-floating|trust preferred)\b|%|depositary shares,? each representing a fractional)", re.I)
STRIP = re.compile(r"\s+(Class [A-Z] )?(Common Stock|Ordinary Shares|Common Shares|American Depositary Shares|Depositary Shares|Capital Stock|Shares of Beneficial Interest|Subordinate Voting Shares|New)\b.*$", re.I)
out = {}
for ex, label in (("nasdaq", "NASDAQ"), ("nyse", "NYSE"), ("amex", "AMEX")):
    for r in json.loads((src / f"{ex}.json").read_text()):
        sym = (r.get("symbol") or "").strip().upper().replace("/", "-")
        name = (r.get("name") or "").strip()
        try: cap = float(r.get("marketCap") or 0)
        except ValueError: cap = 0
        if not re.fullmatch(r"[A-Z][A-Z.\-]{0,7}", sym) or "^" in sym or cap < 1e9 or SKIP.search(name): continue
        clean = STRIP.sub("", name).strip(" ,.-") or name
        if sym not in out or cap > out[sym][3]:
            out[sym] = [sym, clean, label, cap]
rows = sorted(out.values(), key=lambda x: -x[3])
(root / "data/tickers.json").write_text(json.dumps([r[:3] for r in rows], ensure_ascii=False, separators=(",", ":")))
print(len(rows), "stocks;", rows[:5])
