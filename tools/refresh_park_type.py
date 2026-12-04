"""Refresh open-air (露天) car-park flags from OpenStreetMap.

Why a separate file: Overpass is free but its public endpoints regularly answer
502 when busy, so the browser must never call it. This script runs either in
GitHub Actions or on a local PC, and writes a tiny data/park_type.json that the
site reads like any other static file.

Match rule: an OSM `parking=surface` polygon/node whose centre is within 80 m of
a car park already in data/parking.json.
  "s" = geometry only  -> shown with an "OSM 非官方" note
  "c" = name confirms  -> 露天/室外/outdoor/open air in the park name

If fewer than 3 of the 4 tiles succeed the old file is kept untouched and the
process exits non-zero, so a bad day on Overpass never wipes good data.
"""
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PARKING = os.path.join(ROOT, "data", "parking.json")
OUT = os.path.join(ROOT, "data", "park_type.json")

# 2x2 grid over the HK bbox; smaller boxes are far less likely to time out.
TILES = [
    "22.13,113.82,22.40,114.20",
    "22.13,114.20,22.40,114.52",
    "22.40,113.82,22.60,114.20",
    "22.40,114.20,22.60,114.52",
]
ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
QUERY = (
    '[out:json][timeout:90];'
    '(node["amenity"="parking"]["parking"="surface"]({bb});'
    'way["amenity"="parking"]["parking"="surface"]({bb}););'
    "out center tags;"
)
UA = "hk-live-parking/1.0 (park type refresh; contact: hktechguys)"
RADIUS_M = 80
CONFIRM = re.compile(r"露天|室外|outdoor|open[\s-]?air", re.I)


def hk_now():
    return datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M")


def fetch_tile(bb, attempts=5):
    body = urllib.parse.urlencode({"data": QUERY.format(bb=bb)}).encode()
    for attempt in range(attempts):
        for ep in ENDPOINTS:
            try:
                req = urllib.request.Request(ep, data=body, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=120) as r:
                    obj = json.loads(r.read().decode("utf-8", "replace"))
                els = obj.get("elements") or []
                print("  %s -> %d" % (bb, len(els)))
                return els
            except Exception as exc:  # noqa: BLE001 - network flakiness is expected
                print("  %s attempt %d %s" % (bb, attempt + 1, exc))
                time.sleep(8 + attempt * 12)
    return None


def centre(el):
    if el.get("type") == "node":
        return el.get("lat"), el.get("lon")
    c = el.get("center") or {}
    return c.get("lat"), c.get("lon")


def main():
    with open(PARKING, encoding="utf-8") as fh:
        parks = json.load(fh).get("parks") or []
    if not parks:
        print("no parks in parking.json, abort")
        return 1

    pts, ok_tiles = [], 0
    for bb in TILES:
        els = fetch_tile(bb)
        if els is None:
            continue
        ok_tiles += 1
        for el in els:
            la, lo = centre(el)
            if la is None or lo is None:
                continue
            pts.append((float(la), float(lo)))
        time.sleep(3)

    if ok_tiles < 3:
        print("only %d/%d tiles ok - keep existing %s" % (ok_tiles, len(TILES), OUT))
        return 1

    # grid index ~1 km cells, then exact haversine-ish check within 80 m
    grid = {}
    for la, lo in pts:
        grid.setdefault((int(math.floor(la * 100)), int(math.floor(lo * 100))), []).append((la, lo))

    coslat = math.cos(math.radians(22.3))
    ids, n_match = {}, 0
    # 名稱自帶「露天／室外」嘅場，即使 OSM 冇對應都直接算確定
    for p in parks:
        if CONFIRM.search(p.get("n") or ""):
            ids[str(p["id"])] = "c"
    for p in parks:
        try:
            la, lo = float(p["la"]), float(p["lo"])
        except (KeyError, TypeError, ValueError):
            continue
        hit = False
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for qla, qlo in grid.get((int(math.floor(la * 100)) + di, int(math.floor(lo * 100)) + dj), ()):
                    dy = (qla - la) * 111320.0
                    dx = (qlo - lo) * 111320.0 * coslat
                    if dx * dx + dy * dy <= RADIUS_M * RADIUS_M:
                        hit = True
                        break
                if hit:
                    break
            if hit:
                break
        if not hit:
            continue
        n_match += 1
        if ids.get(str(p["id"])) != "c":
            ids[str(p["id"])] = "s"

    payload = {
        "at": hk_now(),
        "src": "OpenStreetMap parking=surface (ODbL), matched within %dm" % RADIUS_M,
        "n_osm": len(pts),
        "n_matched": n_match,
        "ids": ids,
    }
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, OUT)
    print("wrote %s: %d osm pts, %d parks flagged (%d name-confirmed)"
          % (OUT, len(pts), n_match, sum(1 for v in ids.values() if v == "c")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
