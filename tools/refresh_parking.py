"""Refresh TD parking datasets (runs inside GitHub Actions; no local data_raw needed).

Downloads the four Transport Department open-data files straight from
resource.data.one.gov.hk, then writes data/parking.json and data/meters.json
in the same shape the site reads.
"""

import csv
import io
import json
import os
import time
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data")
os.makedirs(OUT, exist_ok=True)

BASE = "https://resource.data.one.gov.hk/td"
# 出行易全量（1,654 場，含非運輸署場）由自家 Worker 代抓（Worker 有 CORS＋120 秒快取）
WORKER = "https://hk-live-push.hklive.workers.dev/parks"
URLS = {
    "vacancy_all.json": BASE + "/carpark/vacancy_all.json",
    "basic_info_all.json": BASE + "/carpark/basic_info_all.json",
    "parkingspaces.csv": BASE + "/psiparkingspaces/spaceinfo/parkingspaces.csv",
    "occupancystatus.csv": BASE + "/psiparkingspaces/occupancystatus/occupancystatus.csv",
}


def fetch(name):
    req = urllib.request.Request(URLS[name], headers={"User-Agent": "hk-live-parking/1.0"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read()


def load_json(name):
    return json.loads(fetch(name).decode("utf-8-sig"))


def read_csv(name, skip=2):
    text = fetch(name).decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    header = rows[skip]
    return [dict(zip(header, r)) for r in rows[skip + 1:] if len(r) == len(header)]


def hk_now():
    return datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M")


def ts_key(s):
    """CSV 時間有兩種寫法（mm/dd/yyyy 12 小時制、ISO），字串比較會將 12/29/2025 排到
    12/07/2026 之後，令「更新」時間顯示成年幾前。一律 parse 成 datetime 再比。"""
    s = (s or "").strip()
    for fmt in ("%m/%d/%Y %I:%M:%S %p", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    return datetime.min


basic = {p["park_id"]: p for p in load_json("basic_info_all.json")["car_park"]}
vac = load_json("vacancy_all.json")["car_park"]

parks, latest = [], ""
for item in vac:
    pid = item.get("park_id")
    base = basic.get(pid)
    if not base:
        continue
    pc = pcd = 0
    for vt in item.get("vehicle_type", []):
        for sc in vt.get("service_category", []):
            if sc.get("category") != "HOURLY":
                continue
            if vt.get("type") == "P":
                pc += int(sc.get("vacancy") or 0)
            elif vt.get("type") == "P_D":
                pcd += int(sc.get("vacancy") or 0)
            ts = sc.get("lastupdate") or ""
            if ts_key(ts) > ts_key(latest):
                latest = ts
    lat, lng = base.get("latitude"), base.get("longitude")
    if not lat or not lng:
        continue
    parks.append({
        "id": pid,
        "n": base.get("name_tc") or base.get("name_en") or pid,
        "e": base.get("name_en") or "",
        "a": base.get("displayAddress_tc") or "",
        "d": base.get("district_tc") or "",
        "la": round(float(lat), 5),
        "lo": round(float(lng), 5),
        "v": pc,
        "vd": pcd,
        "h": base.get("height") or 0,
    })

def worker_rows():
    """出行易全量（經自家 Worker）：非運輸署場（領展／港鐵／商場場等）靠呢個補齊。"""
    req = urllib.request.Request(
        WORKER + "?t=%d" % int(time.time()),
        headers={"User-Agent": "hk-live-parking/1.0"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return (json.loads(r.read().decode("utf-8")).get("rows") or [])


# 用出行易全量併入（TD 冇讀數就沿用 TD；非 TD 場新增，v=-1 表示冇實時讀數）
byid = {p["id"]: p for p in parks}
added, patched = 0, 0
try:
    for row in worker_rows():
        pid, v = row[0], row[5]
        if pid in byid:
            if v >= 0 and byid[pid]["v"] != int(v):
                byid[pid]["v"] = int(v)
                patched += 1
            continue
        if not row[3] or not row[4]:
            continue
        parks.append({
            "id": pid,
            "n": row[1] or pid,
            "e": "",
            "a": row[2] or "",
            "d": row[6] or "",
            "la": round(float(row[3]), 5),
            "lo": round(float(row[4]), 5),
            "v": int(v) if isinstance(v, (int, float)) else -1,
            "vd": 0,
            "h": row[7] or 0,
        })
        added += 1
except Exception as e:  # Worker 掛／出行易死 → 保留運輸署 564 場，唔會寫空
    print("worker merge skipped:", e)
print("worker merge: +%d new, %d vacancy patched" % (added, patched))

parks.sort(key=lambda p: -p["v"])
with open(os.path.join(OUT, "parking.json"), "w", encoding="utf-8") as fh:
    json.dump({
        "generated": hk_now(),
        "source": "運輸署 實時停車場空位 (vacancy_all.json / basic_info_all.json)",
        "last_update": latest,
        "count": len(parks),
        "parks": parks,
    }, fh, ensure_ascii=False, separators=(",", ":"))

spaces = read_csv("parkingspaces.csv")
occ, occ_time = {}, ""
for r in read_csv("occupancystatus.csv", skip=0):
    sid = r.get("ParkingSpaceId")
    if not sid:
        continue
    occ[sid] = 1 if (r.get("OccupancyStatus") or "").strip().upper() == "O" else 0
    ts = r.get("OccupancyDateChanged") or ""
    if ts_key(ts) > ts_key(occ_time):
        occ_time = ts

# 只留空位快照（id -> 車位數）：前端補「出行易無讀數」的場用，4 KB 代替 60 KB 的 parking.json
snap = {}
for p in parks:
    if p["v"] is not None and p["v"] >= 0:
        snap[p["id"]] = p["v"]
with open(os.path.join(OUT, "park_snap.json"), "w", encoding="utf-8") as fh:
    json.dump({
        "generated": hk_now(),
        "last_update": latest,
        "count": len(snap),
        "v": snap,
    }, fh, ensure_ascii=False, separators=(",", ":"))

meters = []
streets, districts, sidx, didx = {}, {}, {}, {}
for r in spaces:
    sid = r.get("ParkingSpaceId")
    lat, lng = r.get("Latitude"), r.get("Longitude")
    if not sid or not lat or not lng:
        continue
    # 只收私家車位（A＝任何車輛）。貨車 G、旅遊巴 C 私家車泊唔到，唔再收錄。
    vt = (r.get("VehicleType") or "").strip().upper()
    if vt != "A":
        continue
    try:
        la, lo = round(float(lat), 5), round(float(lng), 5)
    except ValueError:
        continue
    # 街道／地區字典化：17,659 行重覆嘅字串只寫一次
    st = (r.get("Street_tc") or "").strip()
    di = (r.get("District_tc") or "").strip()
    if st not in sidx:
        sidx[st] = len(streets)
        streets[st] = 1
    if di not in didx:
        didx[di] = len(districts)
        districts[di] = 1
    meters.append([sid, la, lo, occ.get(sid, -1), sidx[st], didx[di]])

with open(os.path.join(OUT, "meters.json"), "w", encoding="utf-8") as fh:
    json.dump({
        "generated": hk_now(),
        "source": "運輸署 路邊泊車位位置 + 佔用狀態",
        "last_update": ts_key(occ_time).strftime("%Y-%m-%d %H:%M") if occ_time else "",
        "count": len(meters),
        "occupied": sum(1 for m in meters if m[3] == 1),
        "vacant": sum(1 for m in meters if m[3] == 0),
        "st": list(streets),          # 街道字典：spaces 第 5 欄是索引
        "di": list(districts),        # 地區字典：spaces 第 6 欄是索引
        "spaces": meters,
    }, fh, ensure_ascii=False, separators=(",", ":"))

print("parks: %d (vacancy update %s)" % (len(parks), latest))
print("meters: %d (vacant %d)" % (len(meters), sum(1 for m in meters if m[3] == 0)))
