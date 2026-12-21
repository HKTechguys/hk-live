#!/usr/bin/env python3
"""由 OpenStreetMap（Overpass API）更新香港四類設施 → data/facilities.json

類別：公共廁所（amenity=toilets）、地鐵站出入口（railway=subway_entrance）、
      油站（amenity=fuel）、醫院（amenity=hospital）
授權：© OpenStreetMap contributors（ODbL 1.0）

做法：用 bbox 抓（比 area 查詢輕，Overpass 公用 server 較易成功），
      再用粗略香港邊界多邊形隔走深圳／內地結果。

容錯（2026-12 加入，因為公開 Overpass 常回 502 at capacity）：
  * 逐類獨立：某一類拉唔到就沿用舊檔該類資料，唔會拖死其餘三類。
  * 站名（stations）拉唔到只影響出口 popup 嘅站名，唔會令整個 job 失敗；
    出口用舊檔同座標嘅站名補返。
  * 只有四類全軍覆沒才 exit 1（真係冇更新到）；部分成功照寫檔並印 WARN。
  * 400（語法錯）即時放棄，唔浪費時間重試。

用法：
  python tools/refresh_facilities.py            # 更新 data/facilities.json
  python tools/refresh_facilities.py --dry-run  # 只印統計，唔寫檔
"""
import json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "facilities.json")
HKT = timezone(timedelta(hours=8))

BBOX = "22.14,113.82,22.57,114.45"
ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",                    # 官方，最新最齊
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",     # 全星球鏡像，實測最齊
    "https://overpass.kumi.systems/api/interpreter",               # 常壞，排後
    "https://overpass.private.coffee/api/interpreter",             # 常壞／資料較舊，排最後
]
# 公開端點繁忙時係「即時 502 at capacity」，所以要有耐性：官方站 4 輪（約 4 分鐘）+
# 三個備援各 1 輪。排在 GitHub Actions 上，慢少少冇問題，最緊要唔好紅。
START = time.time()
BUDGET = 25 * 60          # 整支腳本最多試 25 分鐘，之後其餘類別直接沿用舊資料

# 香港粗略邊界（lon,lat），只作隔走深圳／內地結果；北界故意壓低少少
HK_POLY = [
    (113.86, 22.24), (113.88, 22.30), (113.94, 22.34), (113.97, 22.42),
    (114.01, 22.47), (114.04, 22.49), (114.10, 22.51), (114.16, 22.52),
    (114.22, 22.52), (114.26, 22.51), (114.33, 22.50), (114.42, 22.47),
    (114.40, 22.40), (114.36, 22.32), (114.28, 22.25), (114.20, 22.18),
    (114.10, 22.14), (114.02, 22.13), (113.94, 22.18),
]

RULES = [("t", "amenity", "toilets"), ("m", "railway", "subway_entrance"),
         ("f", "amenity", "fuel"), ("h", "amenity", "hospital"),
         ("a", "emergency", "defibrillator")]
LABEL = {"t": "公共廁所", "m": "地鐵站出入口", "f": "油站", "h": "醫院", "a": "AED"}

# 邊境站豁免框（2026-12 加入）：羅湖站、落馬洲站站體完全在香港境內，但座標在多邊形
# 北界（22.51–22.52）之外，被 inside() 連站帶出口一齊濾走。這裡只放兩個貼身方框，
# 主多邊形一動不動，方框以外嘅深圳設施（深圳站、罗湖、人民南、福田口岸站及其 C/D/E
# 出口）一律仍然唔收。(south, west, north, east)
BORDER_BOXES = [
    (22.5260, 114.1090, 22.5315, 114.1180),   # 羅湖站
    (22.5125, 114.0630, 22.5170, 114.0690),   # 落馬洲站
]


def in_border_box(lon, lat):
    for s, w, n, e in BORDER_BOXES:
        if s <= lat <= n and w <= lon <= e:
            return True
    return False


def inside(lon, lat):
    if in_border_box(lon, lat):
        return True
    n, c, j = len(HK_POLY), False, len(HK_POLY) - 1
    for i in range(n):
        xi, yi = HK_POLY[i]
        xj, yj = HK_POLY[j]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi):
            c = not c
        j = i
    return c


def _brief(body):
    """把回覆壓成一句，方便喺 Actions log 一眼睇到真原因。"""
    txt = body.decode("utf-8", "replace") if isinstance(body, bytes) else str(body)
    m = re.search(r"Error</strong>:\s*(.{0,160})", txt, re.S)
    if m:
        return re.sub(r"\s+", " ", m.group(1)).strip()
    if "<html" in txt[:200].lower():
        t = re.search(r"<h1>(.{0,80})</h1>", txt, re.S)
        return "HTML " + (re.sub(r"\s+", " ", t.group(1)).strip() if t else txt[120:280].strip())
    return re.sub(r"\s+", " ", txt)[:160]


def fetch_q(q, label):
    """拉一條 Overpass 查詢；失敗回 None（唔再 raise，等呼叫方自己決定保留舊資料）。

    次序：先死等官方 overpass-api.de（數據最新最齊），真係唔通才輪到備援鏡像。
    備援鏡像試過資料庫重建中會少新設施（2026-12 實測：private.coffee 少咗
    啟德醫院、養和東區醫療中心），所以只作最後手段。"""
    data = urllib.parse.urlencode({"data": q}).encode()
    last = "未試過"
    plan = [(ENDPOINTS[0], 4)]                       # 官方：4 輪，總共等約 4 分鐘
    plan += [(ep, 1) for ep in ENDPOINTS[1:]]         # 備援：各 1 輪
    for ep, rounds in plan:
        for i in range(rounds):
            if time.time() - START > BUDGET:
                print("  %s 超出 25 分鐘預算，停止重試" % label)
                return None
            try:
                req = urllib.request.Request(ep, data=data, headers={
                    "User-Agent": "hk-live/1.0 (refresh_facilities.py)",
                    "Accept": "application/json",
                    "Content-Type": "application/x-www-form-urlencoded",
                })
                with urllib.request.urlopen(req, timeout=180) as r:
                    raw = r.read()
                try:
                    js = json.loads(raw.decode("utf-8"))
                except Exception:
                    last = "%s 回 %d bytes 唔係 JSON：%s" % (ep, len(raw), _brief(raw))
                else:
                    if "elements" in js:
                        note = "" if ep == ENDPOINTS[0] else "（備援鏡像，資料可能較舊）"
                        print("  %s <- %s (%d elements)%s" % (label, ep, len(js["elements"]), note))
                        return js
                    last = "%s JSON 冇 elements：%s" % (ep, _brief(raw))
            except urllib.error.HTTPError as e:
                body = e.read()
                last = "HTTP %s %s | %s" % (e.code, ep, _brief(body))
                if e.code == 400:          # 語法錯，重試冇用
                    print("  %s 語法錯，放棄：%s" % (label, last))
                    return None
            except Exception as e:
                last = "%s %s: %s" % (ep, type(e).__name__, str(e)[:80])
            print("  %s 失敗(第 %d 輪 %s)：%s" % (label, i + 1, ep.split("/")[2], last))
            time.sleep(min(20 + 25 * i, 120))
    print("  %s 最終失敗：%s" % (label, last))
    return None


def fetch(ty, key, val):
    return fetch_q("[out:json][timeout:120];nwr[%s=%s](%s);out center tags;" % (key, val, BBOX), LABEL[ty])


# 只查 node + way：relation 版本（relation[railway=station]）會被公開端點即時 502 拒，
# 而且香港 100 個站全部都有 node／way 代表，唔需要 relation。
STATIONS_Q = ("[out:json][timeout:180];(node[railway=station](%s);"
              "way[railway=station](%s););out center tags;" % (BBOX, BBOX))


CJK = re.compile(r"[\u3400-\u9fff]")


def station_name(tags):
    """站名優先中文（traditional 為準），真係冇中文就用英文名再補「站」。"""
    raw = [tags.get(k) or "" for k in ("name", "name:zh-Hant", "name:zh", "name:en")]
    nm = ""
    for r in raw:
        v = zh_part(r)
        if v and CJK.search(v):
            nm = v
            break
    if not nm:
        for r in raw:
            v = re.sub(r"\s*(Station|站)\s*", "", (r or "").strip())
            if v:
                nm = v
                break
    if not nm:
        return ""
    if not nm.endswith("站"):
        nm += "站"
    return nm[:20]


def build_stations(js):
    """地鐵站點清單 [(lon,lat,名)]，用嚟將出口駁返所屬站名。
    同名／同址重複只留一個，並且優先留中文名（避免英文名版本頂走「迪士尼站」）。"""
    raw = []
    for el in js.get("elements", []):
        tags = el.get("tags") or {}
        if tags.get("station") not in ("subway", "train", "", None):
            continue
        lat = el.get("lat") or (el.get("center") or {}).get("lat")
        lon = el.get("lon") or (el.get("center") or {}).get("lon")
        if not lat or not lon or not inside(float(lon), float(lat)):
            continue
        nm = station_name(tags)
        if nm:
            raw.append((0 if CJK.search(nm) else 1, float(lon), float(lat), nm))
    raw.sort(key=lambda x: x[0])
    st = []
    for _, lon, lat, nm in raw:
        for slon, slat, snm in st:
            if snm == nm or (((lon - slon) * 102000) ** 2 + ((lat - slat) * 111000) ** 2) < 3600:
                break
        else:
            st.append((lon, lat, nm))
    return st


def nearest_station(lon, lat, stations, max_m=400):
    best, bd = "", 1e9
    for slon, slat, nm in stations:
        dx = (lon - slon) * 102000.0
        dy = (lat - slat) * 111000.0
        d = dx * dx + dy * dy
        if d < bd:
            bd, best = d, nm
    if bd > max_m * max_m:
        return ""
    return best


def zh_part(s):
    """「中文 English」混合名只留中文部分。"""
    s = (s or "").strip()
    m = re.match(r"([^\x00-\x7f][^\x00-\x7f\s]*(?:\s*[^\x00-\x7f]+)*)", s)
    if s and m:
        return m.group(1).strip()
    return s


def name_of(tags, ty):
    for k in ("name:zh-Hant", "name:zh", "name", "name:en"):
        v = zh_part(tags.get(k) or "")
        if v:
            return v[:40]
    ref = (tags.get("ref") or "").strip()
    if ty == "m":
        return ("出口 " + ref) if ref else LABEL[ty]
    return LABEL[ty]


def brand_key(tags):
    """油站品牌正規化（OSM 中英混寫好亂）。"""
    raw = " ".join(str(tags.get(k) or "") for k in ("brand", "operator", "brand:zh", "brand:en")).lower()
    if "shell" in raw or "蜆殼" in raw or "蚬壳" in raw:
        return "shell"
    if "esso" in raw or "埃索" in raw:
        return "esso"
    if "caltex" in raw or "加德士" in raw:
        return "caltex"
    if "sinopec" in raw or "中石化" in raw or "中國石化" in raw or "中国石化" in raw:
        return "sinopec"
    if "petrochina" in raw or "中石油" in raw or "中國石油" in raw or "中国石油" in raw:
        return "petrochina"
    if "cnooc" in raw or "中海油" in raw or "中国海油" in raw or "中國海油" in raw:
        return "cnooc"
    return "other"


def exit_code(tags):
    ref = str(tags.get("ref") or "").strip()
    ref = re.sub(r"出口|EXIT|Exit", "", ref).strip().upper()
    return re.sub(r"[^A-Z0-9]", "", ref)[:3]


def code_of(tags, ty):
    if ty == "m":
        return exit_code(tags) or "M"
    if ty == "f":
        return brand_key(tags)
    return ""


def extra_of(tags, ty):
    if ty == "m":
        p = []
        if tags.get("ref"):
            p.append("出口 " + str(tags["ref"]))
        if tags.get("level"):
            p.append("L" + str(tags["level"]))
        if tags.get("wheelchair") == "yes":
            p.append("有輪椅通道")
        return " · ".join(p)[:30]
    if ty == "t":
        op = str(tags.get("operator:short:zh") or tags.get("operator") or "")
        if "食環" in op or "FEHD" in op:
            return "食環署"
        if "AFCD" in op or "漁農" in op:
            return "漁護署"
        return ""
    if ty == "h":
        p = []
        op = str(tags.get("operator:short:zh") or tags.get("operator") or "").strip()
        if "醫院管理局" in op or "Hospital Authority" in op:
            op = "醫管局"
        elif "私家" in op or "Private" in op:
            op = "私家醫院"
        elif op:
            # 只取中文段落，避免「醫院管理局 Hospital A」這類被硬切
            zh = "".join(ch for ch in op if "\u4e00" <= ch <= "\u9fff")
            op = zh[:14] if zh else op[:14]
        if op:
            p.append(op)
        if tags.get("emergency") == "yes":
            p.append("急症室")
        return " · ".join(p)[:40]
    if ty == "a":
        p = []
        if tags.get("indoor") == "yes":
            p.append("室內")
        if tags.get("level"):
            p.append("L" + str(tags["level"]))
        if tags.get("opening_hours") == "24/7":
            p.append("24 小時")
        if not p:
            op = str(tags.get("operator") or "").strip()
            if op:
                p.append(op[:14])
        return " · ".join(p)[:30]
    return str(tags.get("brand") or tags.get("operator") or "").strip()[:24]


def load_old():
    """舊檔 items（用嚟喺某一類拉唔到時沿用）。"""
    try:
        d = json.load(open(OUT, encoding="utf-8"))
        return d.get("items") or []
    except Exception:
        return []


def main():
    dry = "--dry-run" in sys.argv
    items, seen, stats = [], set(), {}
    old = load_old()
    oldBy = {}
    for it in old:
        if it and len(it) >= 7:
            oldBy.setdefault(it[0], []).append(it)

    stations = []
    js = fetch_q(STATIONS_Q, "stations")
    if js:
        stations = build_stations(js)
    print("stations=%d%s" % (len(stations), "" if js else "（拉唔到，出口站名用舊檔補）"))

    # 舊檔出口座標 → 站名：stations 拉唔到時用嚟補返站名
    oldSt = {}
    for it in oldBy.get("m", []):
        if it[6]:
            oldSt[(round(float(it[2]), 4), round(float(it[3]), 4))] = it[6]

    failed = []
    for ty, key, val in RULES:
        js = fetch(ty, key, val)
        if js is None:
            failed.append(ty)
            oldIts = oldBy.get(ty, [])
            print("  %s 沿用舊檔 %d 筆" % (LABEL[ty], len(oldIts)))
            for it in oldIts:
                dk = (ty, str(it[1]).lower(), round(float(it[2]), 3), round(float(it[3]), 3))
                if dk in seen:
                    continue
                seen.add(dk)
                items.append(list(it))
            stats[ty] = len(oldIts)
            continue
        keep = 0
        for el in js.get("elements", []):
            tags = el.get("tags") or {}
            if tags.get(key) != val:
                continue
            lat = el.get("lat") or (el.get("center") or {}).get("lat")
            lon = el.get("lon") or (el.get("center") or {}).get("lon")
            if not lat or not lon or not inside(float(lon), float(lat)):
                continue
            nm = name_of(tags, ty)
            dk = (ty, nm.lower(), round(float(lat), 3), round(float(lon), 3))
            if dk in seen:
                continue
            seen.add(dk)
            keep += 1
            st = ""
            if ty == "m":
                st = nearest_station(float(lon), float(lat), stations) if stations else ""
                if not st:
                    st = oldSt.get((round(float(lat), 4), round(float(lon), 4)), "")
            items.append([ty, nm, round(float(lat), 6), round(float(lon), 6),
                          extra_of(tags, ty), code_of(tags, ty), st])
        stats[ty] = keep

    items.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
    counts = {"t": 0, "m": 0, "f": 0, "h": 0, "a": 0}
    for it in items:
        counts[it[0]] += 1

    out = {
        "generated": datetime.now(HKT).strftime("%Y-%m-%d %H:%M"),
        "count": len(items),
        "counts": counts,
        "license": "ODbL 1.0",
        "source": "© OpenStreetMap contributors（Overpass API bbox＋香港邊界過濾）",
        "items": items,
    }
    print("counts=%s total=%d" % (counts, len(items)))
    if failed:
        print("WARN: %s 今次拉唔到，已沿用舊資料" % "、".join(LABEL[t] for t in failed))
    if len(failed) == len(RULES):
        print("FAIL: 四類全部拉唔到，完全冇新資料（Overpass 應該死咗）")
        return 1
    if dry:
        return 0

    if os.path.exists(OUT):
        try:
            if load_old() == items:
                print("no change, skip write")
                return 0
        except Exception:
            pass
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("wrote %s (%d bytes)" % (OUT, os.path.getsize(OUT)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
