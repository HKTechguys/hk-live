/* HK Live 背景通知 Worker
 * cron 每 2 分鐘：抓運輸署佔用 CSV → 搵「私家車位近 9 分鐘變空置」→ 按訂閱者提醒範圍 push 空通知；
 * sw.js 收到 push 再回 /alert 取文字（唔喺 Worker 做 payload 加密，避開手寫 aes128gcm 風險）。
 * 街道／地區／車輛種類用自己 repo 嘅 data/meters.json（KV 快取 7 日），唔使 parse 政府 CSV 表頭。
 */
const TD = "https://resource.data.one.gov.hk/td/psiparkingspaces";
const OCC = TD + "/occupancystatus/occupancystatus.csv";
const MTRS = "https://hktechguys.github.io/hk-live/data/meters.json";
const WINDOW_MS = 9 * 60 * 1000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST,GET,OPTIONS",
};
const out = (o, s) => new Response(JSON.stringify(o), {
  status: s || 200, headers: { ...CORS, "content-type": "application/json" },
});

export default {
  async fetch(req, env) { return handle(req, env); },
  async scheduled(ev, env, ctx) { ctx.waitUntil(tick(env)); },
};

async function handle(req, env) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  try {
    if (url.pathname === "/" || url.pathname === "/health") {
      const l = await env.PUSH_KV.list({ prefix: "sub:" });
      return out({ ok: true, subs: l.keys.length });
    }
    // 香港出行易停車場全量（1,654 個場，含非運輸署場；有實時空位就用 VACANCY）
    if (url.pathname === "/parks") {
      const d = await hkemParks(!!url.searchParams.get("t"));
      return out({ at: d.at, rows: d.rows, uf: await userFees(env) });
    }
    /* 咪錶佔用壓縮包：716 KB CSV → 約 21 KB 狀態字串（次序＝data/meters.json 的 spaces） */
    if (url.pathname === "/meters") {
      const d = await metersFast();
      return new Response(JSON.stringify(d), {
        headers: { ...CORS, "content-type": "application/json", "cache-control": "public, max-age=45" },
      });
    }
    const b = req.method === "POST" ? await req.json().catch(() => null) : null;
    /* 用戶回報收費：{id, h} → KV fee:<id>，之後 /parks 一齊回 */
    if (url.pathname === "/fee" && req.method === "POST") {
      if (!b || !b.id) return out({ error: "missing id" }, 400);
      const h = Math.round(Number(b.h));
      if (!(h > 0 && h <= 3000)) return out({ error: "bad h" }, 400);
      const rec = { h, t: String(b.t || "").slice(0, 48),
        at: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16).replace("T", " ") };
      await env.FEE_DB.prepare("INSERT OR REPLACE INTO fee(id,h,t,at) VALUES(?,?,?,?)")
        .bind(String(b.id).slice(0, 40), h, rec.t, rec.at).run();
      FEEC.at = 0;
      return out({ ok: true, rec });
    }
    if (url.pathname === "/subscribe") {
      if (!b || !b.endpoint || !b.sub) return out({ error: "missing" }, 400);
      await env.PUSH_KV.put("sub:" + b.endpoint,
        JSON.stringify({ sub: b.sub, scopes: b.scopes || {}, at: Date.now() }));
      return out({ ok: true });
    }
    if (url.pathname === "/unsubscribe") {
      if (b && b.endpoint) await env.PUSH_KV.delete("sub:" + b.endpoint);
      return out({ ok: true });
    }
    if (url.pathname === "/alert") {
      if (!b || !b.endpoint) return out({}, 400);
      return out(await alertOf(env, b.endpoint));
    }
    if (url.pathname === "/test") {
      if (!b || !b.endpoint) return out({ error: "missing endpoint" }, 400);
      await setAlert(env, b.endpoint, {
        title: "HK Live 測試通知",
        body: "背景通知已接通，之後有位就用呢個方式通知你。",
        at: Date.now(),
      });
      const r = await sendPush(b.endpoint, env);
      return out({ ok: true, status: r });
    }
  } catch (e) {
    return out({ error: String(e) }, 500);
  }
  return out({ error: "not found" }, 404);
}

/* ---------- 推送狀態（D1）----------
 * 原本用 KV 存 last:/alert:，KV 免費 1,000 寫入/日會被 cron（每 2 分鐘 × 訂閱數）打爆，
 * 而且一爆就拖死整條推送線。改存 D1（免費 10 萬行寫入/日），KV 只留 sub: 訂閱紀錄。 */
const PUSH_SCHEMA = `CREATE TABLE IF NOT EXISTS push_state (
  ep TEXT PRIMARY KEY, last INTEGER NOT NULL DEFAULT 0,
  alert TEXT, alert_at INTEGER NOT NULL DEFAULT 0)`;
let PSC = { done: false };
async function stateDb(env) {
  const db = env.FEE_DB;
  if (!PSC.done) {
    try { await db.prepare(PUSH_SCHEMA).run(); PSC.done = true; } catch (e) {}
  }
  return db;
}
async function lastOf(env, ep) {
  try {
    const db = await stateDb(env);
    const r = await db.prepare("SELECT last FROM push_state WHERE ep=?").bind(ep).first();
    return (r && r.last) || 0;
  } catch (e) { return 0; }
}
async function setLast(env, ep, t) {
  try {
    const db = await stateDb(env);
    await db.prepare("INSERT INTO push_state(ep,last) VALUES(?,?) ON CONFLICT(ep) DO UPDATE SET last=excluded.last")
      .bind(ep, t).run();
  } catch (e) {}
}
async function setAlert(env, ep, obj) {
  try {
    const db = await stateDb(env);
    await db.prepare("INSERT INTO push_state(ep,last,alert,alert_at) VALUES(?,0,?,?) ON CONFLICT(ep) DO UPDATE SET alert=excluded.alert, alert_at=excluded.alert_at")
      .bind(ep, JSON.stringify(obj), Date.now()).run();
  } catch (e) {}
}
/* 15 分鐘內嘅通知才當有效（原本 KV 靠 expirationTtl:900 自動過期） */
async function alertOf(env, ep) {
  try {
    const db = await stateDb(env);
    const r = await db.prepare("SELECT alert,alert_at FROM push_state WHERE ep=?").bind(ep).first();
    if (!r || !r.alert || Date.now() - (r.alert_at || 0) > 900000) return {};
    return JSON.parse(r.alert);
  } catch (e) { return {}; }
}
async function delState(env, ep) {
  try {
    const db = await stateDb(env);
    await db.prepare("DELETE FROM push_state WHERE ep=?").bind(ep).run();
  } catch (e) {}
}

/* ---------- 用戶回報收費（D1，60 秒記憶體快取；KV 免費額度得 1,000 寫入/日唔夠用） ---------- */let FEEC = { at: 0, o: {} };
async function userFees(env) {
  if (Date.now() - FEEC.at < 60000) return FEEC.o;
  const o = {};
  try {
    const r = await env.FEE_DB.prepare("SELECT id,h,t,at FROM fee LIMIT 5000").all();
    for (const row of (r.results || [])) o[row.id] = { h: row.h, t: row.t, at: row.at };
  } catch (e) {
    return FEEC.o;
  }
  FEEC = { at: Date.now(), o };
  return o;
}

/* ---------- 停車場（香港出行易 DRSS 圖層，需 Referer 才過 403） ---------- */
const HKEM = "https://www.hkemobility.gov.hk/api/drss/layer/map/"
  + "?typeName=DRSS%3AVW_CAR_PARK_TC&service=WFS&version=1.0.0&request=GetFeature"
  + "&outputFormat=application%2Fjson&srsName=EPSG%3A4326";
let PARKC = { at: 0, rows: null };
/* 收費文字藏在 OTHER_INFO／REMARK（PARK_FEE_INFO 全空） */
const ENT = { "&amp": "&", "&lt": "<", "&gt": ">", "&quot": '"', "&#39": "'", "&nbsp": " " };
function feeText(s) {
  if (!s) return "";
  return String(s)
    .replace(/<br\s*\/?>/gi, " / ").replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, (m) => ENT[m.toLowerCase()] || " ")
    .replace(/\s+/g, " ").trim().slice(0, 240);
}
function feeRate(s) {
  const o = { h: 0, w: 0, nh: 0, ne: 0, hh: 0 };
  if (!s) return o;
  const ok = (v) => (v > 0 && v < 500 ? v : 0);
  const x2 = (txt) => (/半\s*小時/.test(txt) ? 2 : 1);
  /* 時租段：切走日泊／夜泊／24 小時／月租等套票，同埋星期六日段（另計週末價） */
  let pre = s;
  const cut = s.search(/日泊|夜泊|24\s*小時|月租|季租|泊車轉乘|日租|長期停放|星期六|六日|禮拜六/);
  if (cut >= 0) pre = s.slice(0, cut);
  // 有時段：(07:00-23:00) $21／(23:00-07:00) 每半小時 $4；亦有「$15(23:00-07:00)」寫法
  const full = s.split(/月租|季租|泊車轉乘/)[0]; // 夜間段可能排在星期六之後，故用全文（切走月租）
  const daySlots = [];
  const nightSlots = [];
  const collect = (txt, into) => {
    // 價在前、時段在後：每小時 $33 (08:00-20:00)、$15(23:00-07:00)
    const re3 = /每\s*(?:半)?\s*小時\s*(?:收費)?\s*(?:HK)?\$\s*(\d+(?:\.\d+)?)\s*(?:[（(]?\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)\s*[-–~至]\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d))/g;
    const re2 = /\$\s*(\d+(?:\.\d+)?)\s*[（(]\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)\s*[-–~至]\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)/g;
    // 時段在前、價在後：時段同價之間只准標點／單位，避免「07:01-22:59) M:$4」呢類串錯行
    const re = /([01]?\d|2[0-3])\s*:\s*([0-5]\d)\s*[-–~至]\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:[^$\dA-Za-z]){0,32}?\$\s*(\d+(?:\.\d+)?)/g;
    let ms;
    while ((ms = re3.exec(txt))) {
      into.push({ a: +ms[2], b: +ms[4], v: ok(+ms[1] * x2(ms[0])), rated: true, pkg: false, src: "p" });
    }
    while ((ms = re2.exec(txt))) {
      const near = txt.slice(ms.index, ms.index + ms[0].length + 8);
      const lead = txt.slice(Math.max(0, ms.index - 40), ms.index);
      into.push({ a: +ms[2], b: +ms[4], v: ok(+ms[1] * x2(near)), rated: true, pkg: /日泊|夜泊|24\s*小時|月租/.test(lead), src: "p" });
    }
    while ((ms = re.exec(txt))) {
      const near = txt.slice(ms.index, ms.index + ms[0].length + 8);
      const rated = /每\s*(?:半)?\s*小時|半小時|\/\s*小時|／\s*小時|hour/i.test(near);
      into.push({ a: +ms[1], b: +ms[3], v: ok(+ms[5] * x2(near)), rated, pkg: !rated, src: "r" });
    }
  };
  collect(pre, daySlots);
  collect(full, nightSlots);
  for (const sl of daySlots) {
    if (o.h || sl.a >= 20 || sl.b <= 10) continue;
    if (!o.h) o.h = sl.v;
    break;
  }
  /* 冇帶單位嘅日間時段，退而求其次 */
  if (!o.h) {
    for (const sl of daySlots) {
      if (!(sl.a >= 20 || sl.b <= 10)) { o.h = sl.v; break; }
    }
  }
  for (const sl of nightSlots) {
    if (!(sl.a >= 20 || sl.b <= 10) || o.hh) continue;
    if (sl.src === "r" && !sl.rated) continue; // 時段後價但無「每小時」→ 多數係日泊／夜泊套票
    if (sl.src === "p" && sl.pkg) continue;    // 夜泊$40(19:00-07:00)
    o.hh = sl.v; o.nh = sl.a; o.ne = sl.b;
  }
  if (!o.h) {
    let m;
    /* 1) 明確「每小時」價優先（首半小時 $18／每小時 $27 要取 27） */
    const pats1 = [
      /首(?!半)[^0-9$]{0,4}小時[^$]{0,8}\$\s*(\d+(?:\.\d+)?)/,
      /每\s*小時\s*(?:收費)?\s*(?:HK)?\$\s*(\d+(?:\.\d+)?)/,
      /\$\s*(\d+(?:\.\d+)?)\s*(?:\/|／)\s*每\s*小時/,
      /\$\s*(\d+(?:\.\d+)?)\s*(?:\/|／)\s*小時/,
    ];
    for (const p of pats1) { m = pre.match(p); if (m) { o.h = ok(+m[1]); break; } }
    /* 2) 只有半小時制 → ×2 換算每小時 */
    if (!o.h) {
      const pats2 = [
        /首\s*半\s*小時[^$]{0,8}\$\s*(\d+(?:\.\d+)?)/,
        /每\s*半\s*小時\s*(?:收費)?\s*(?:HK)?\$\s*(\d+(?:\.\d+)?)/,
        /\$\s*(\d+(?:\.\d+)?)\s*(?:\/|／)\s*(?:每)?\s*半\s*小時/,
      ];
      for (const p of pats2) { m = pre.match(p); if (m) { o.h = ok(+m[1] * 2); break; } }
    }
    if (!o.h && pre) { const q = pre.match(/\$\s*(\d+(?:\.\d+)?)/); if (q) o.h = ok(+q[1]); }
  }
  // 週末／假期價：六日段落先用時段＋價（半小時 ×2），再試每小時／每半小時寫法
  const wi = s.search(/星期六|六日|禮拜六|週六/);
  if (wi >= 0) {
    const wseg = s.slice(wi, wi + 240).split(/日泊|夜泊|月租|季租|泊車轉乘|24\s*小時/)[0];
    let wv = 0, w2 = false;
    /* a) 明確「每小時」寫法優先（星期六 每小時 $29 要取 29，唔好抽到後面「第三小時起 $10」） */
    const w1 = wseg.match(/\$\s*(\d+(?:\.\d+)?)\s*(?:\/|／)\s*(?:每)?\s*(?:半)?\s*小時/)
      || wseg.match(/每\s*(?:半)?\s*小時\s*(?:收費)?\s*(?:HK)?\$\s*(\d+(?:\.\d+)?)/)
      || wseg.match(/首\s*半\s*小時[^$]{0,8}\$\s*(\d+(?:\.\d+)?)/)
      || wseg.match(/首\s*(?:1|一)\s*小時[^$]{0,8}\$\s*(\d+(?:\.\d+)?)/);
    if (w1) { wv = +w1[1]; w2 = /半\s*小時/.test(w1[0]); }
    /* b) 時段＋價，但要附近有「每小時／半小時」單位（避免 $120 呢類六日日泊） */
    if (!wv) {
      const wre = /([01]?\d|2[0-3])\s*:\s*([0-5]\d)\s*[-–~至]\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)[^$\d]{0,30}?\$\s*(\d+(?:\.\d+)?)/g;
      let mk;
      while ((mk = wre.exec(wseg))) {
        const a = +mk[1], b = +mk[3];
        if (a >= 20 || b <= 10) continue; // 六日夜間段唔當日間價
        const near = wseg.slice(mk.index, mk.index + mk[0].length + 8);
        if (!/每\s*(?:半)?\s*小時|半小時|\/\s*小時|／\s*小時|hour/i.test(near)) continue;
        wv = +mk[5]; w2 = /半\s*小時/.test(near);
        break;
      }
    }
    /* c) 最後才用第一個價（前面無 日泊／夜泊／時段 就當係時租） */
    if (!wv) {
      const q = wseg.match(/\$\s*(\d+(?:\.\d+)?)/);
      if (q && !/日泊|夜泊|24\s*小時|月租/.test(wseg.slice(0, q.index))
        && !/[0-9]{1,2}\s*:\s*[0-5]\d/.test(wseg.slice(Math.max(0, q.index - 40), q.index))) wv = +q[1];
    }
    if (wv) o.w = ok(wv * (w2 ? 2 : 1));
  }
  return o;
}
async function hkemParks(force) {
  if (!force && PARKC.rows && Date.now() - PARKC.at < 120000) return PARKC;
  const r = await fetch(HKEM, { headers: {
    Referer: "https://www.hkemobility.gov.hk/tc/",
    Origin: "https://www.hkemobility.gov.hk",
    "User-Agent": "Mozilla/5.0",
  }});
  if (!r.ok) throw new Error("hkem " + r.status);
  const j = await r.json();
  const best = new Map();
  for (const f of j.features || []) {
    const p = f.properties || {};
    if (!p.PARK_ID) continue;
    const cur = best.get(p.PARK_ID);
    const isP = p.VEHICLE_TYPE === "P";
    if (cur && !(isP && cur[9] !== "P")) continue; // 每個場留一條，私家車優先
    const c = (f.geometry && f.geometry.coordinates) || [];
    const ft0 = feeText(p.OTHER_INFO || p.REMARK || "");
    const ft = /\$|\uFF04/.test(ft0) ? ft0 : ""; // 只當有價錢嘅文字係收費，避免 EV 充電等無關備註
    const rate = feeRate(ft);
    best.set(p.PARK_ID, [
      p.EPARK_ID || p.PARK_ID,                                  // 0 id
      p.NAME || "",                                             // 1 名
      p.DISPLAY_ADDRESS || "",                                  // 2 地址
      +(+c[1] || 0).toFixed(5),                                 // 3 lat
      +(+c[0] || 0).toFixed(5),                                 // 4 lng
      typeof p.VACANCY === "number" ? p.VACANCY : -1,            // 5 空位（-1 無數據）
      p.DISTRICT || "",                                         // 6 區
      typeof p.HEIGHT === "number" ? p.HEIGHT : 0,               // 7 高限
      p.LAST_UPDATE || "",                                      // 8 更新時間
      p.VEHICLE_TYPE || "",                                     // 9 種類
      ft,                                                       // 10 收費原文
      rate.h,                                                   // 11 參考時租（0＝未知）
      rate.w,                                                   // 12 星期六日時租（0＝同平日）
      rate.nh,                                                  // 13 夜間時段開始（0＝無）
      rate.ne,                                                  // 14 夜間時段結束
      rate.hh,                                                  // 15 夜間時租
    ]);
  }
  PARKC = { at: Date.now(), rows: [...best.values()] };
  return PARKC;
}

/* ---------- cron ---------- */
async function tick(env) {
  const kv = env.PUSH_KV;
  const subs = (await kv.list({ prefix: "sub:" })).keys;
  if (!subs.length) return;
  const map = await mtrMap(kv);
  const flips = await recentVacant(map);
  if (!flips.length) return;
  const maxT = flips.reduce((a, f) => Math.max(a, f.t), 0);
  for (const k of subs) {
    const rec = await kv.get(k.name, "json");
    if (!rec || !rec.sub) continue;
    const ep = k.name.slice(4);
    const last = await lastOf(env, ep);
    const hit = pick(flips.filter((f) => f.t > last), rec.scopes || {}, map);
    if (hit.length) {
      await setAlert(env, ep, build(hit, map));
      const st = await sendPush(ep, env);
      if (st === 404 || st === 410) { await kv.delete(k.name); await delState(env, ep); continue; }
    }
    await setLast(env, ep, maxT);
  }
}

function pick(flips, sc, map) {
  const ids = sc.ids || [], streets = sc.streets || [], dists = sc.districts || [];
  if (!ids.length && !streets.length && !dists.length) return [];
  return flips.filter((f) => {
    if (ids.indexOf(f.id) >= 0) return true;
    const m = map[f.id];
    if (!m) return false;
    if (streets.indexOf(m[0]) >= 0) return true;
    if (dists.indexOf(m[1]) >= 0) return true;
    return false;
  }).slice(0, 6);
}

function build(hit, map) {
  const one = hit.length === 1 ? hit[0] : null;
  const st = one && map[one.id] ? map[one.id][0] : "";
  const title = one ? "有位！" + (st || one.id) : "有位！" + hit.length + " 個位剛空出";
  const body = hit.map((f) => {
    const m = map[f.id];
    return m ? f.id + "（" + m[0] + "，" + m[1] + "）" : f.id;
  }).join("、");
  const ids = hit.map((f) => f.id);
  const first = map[ids[0]] || [];
  return { title, body, ids, la: first[3] || 0, lo: first[4] || 0, at: Date.now() };
}

async function recentVacant(map) {
  const txt = await (await fetch(TD + "/occupancystatus/occupancystatus.csv", { cf: { cacheTtl: 60 } })).text();
  const lines = txt.split("\n");
  const now = Date.now();
  const res = [];
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i].split(",");
    if (r.length < 4) continue;
    if ((r[2] || "").trim().toUpperCase() !== "V") continue;
    const id = r[0].trim();
    const m = map[id];
    if (!m || m[2] !== "A") continue;              // 只理私家車（任何車輛）位
    const t = ts2ms(r[3]);
    if (!t || now - t > WINDOW_MS || t > now + 60000) continue;
    res.push({ id, t });
  }
  return res;
}

function ts2ms(s) {
  const m = String(s).match(/(\d+)\/(\d+)\/(\d+)\s+(\d+):(\d+):(\d+)\s*(AM|PM)?/i);
  if (!m) return 0;
  let h = +m[4];
  const ap = (m[7] || "").toUpperCase();
  if (ap === "PM" && h < 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  return Date.UTC(+m[3], +m[1] - 1, +m[2], h - 8, +m[5], +m[6]);
}

/* id → [街, 區, 車種, lat, lng]，來源 data/meters.json，KV 快取 7 日
 * （KV 免費額得 1,000 寫入/日，已經用爆過，所以 put 一律唔可以令請求失敗） */
async function mtrMap(kv) {
  const c = await kv.get("mtrmap2", "json");
  if (c && c.at && Date.now() - c.at < 7 * 864e5) return c.rows;
  const j = await (await fetch(MTRS, { cf: { cacheTtl: 3600 } })).json();
  const rows = {};
  /* spaces: [id, la, lo, occ, streetIndex, districtIndex]，街道／地區走 j.st / j.di 字典 */
  const st = j.st || [], di = j.di || [];
  for (const s of j.spaces || []) {
    rows[String(s[0])] = [st[s[4]] || "", di[s[5]] || "", "A", s[1], s[2]];
  }
  try { await kv.put("mtrmap2", JSON.stringify({ at: Date.now(), rows })); } catch (e) {}
  return rows;
}

/* ---------- 咪錶佔用壓縮包 ----------
 * CSV 每行只有 4 欄，真正有用嘅係 id + OccupancyStatus，其餘（時間）前端唔用。
 * 所以：按 meters.json 的 spaces 次序，逐個位輸出一個字元 —— 0 空置 / 1 佔用 / 2 其他 / 3 CSV 冇呢個位。
 * 前端手上已有同一份 meters.json，直接按 index 對位，唔使傳 id；sig 對不上就回落直拉 CSV。
 * catalogue 用 isolate 記憶體快取（10 分鐘），唔用 KV —— KV 寫入有日限，寫爆會連累推送。
 * 45 秒記憶體快取：cron 每 2 分鐘、前端每 75–180 秒拉一次，實際 parse 最多一分鐘一次。 */
let MC = { at: 0, body: null };
let MCC = { at: 0, ids: null, idx: null, sig: "" };
function fnv(ids) {
  let h = 2166136261;
  for (let i = 0; i < ids.length; i++) {
    const s = ids[i];
    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
  }
  return (h >>> 0).toString(36);
}
async function meterCat() {
  if (MCC.ids && Date.now() - MCC.at < 600000) return MCC;
  /* 5 分鐘一個 cache key：data/meters.json 改咗（加減位）就唔會食住舊 CDN 副本 */
  const u = MTRS + "?v=" + Math.floor(Date.now() / 300000);
  const j = await (await fetch(u, { cf: { cacheTtl: 300 } })).json();
  const ids = ((j && j.spaces) || []).map((s) => String(s[0]));
  const idx = new Map();
  for (let i = 0; i < ids.length; i++) idx.set(ids[i], i);
  MCC = { at: Date.now(), ids, idx, sig: fnv(ids) };
  return MCC;
}
async function metersFast() {
  if (MC.body && Date.now() - MC.at < 45000) return MC.body;
  const cat = await meterCat();
  if (!cat.ids.length) throw new Error("empty catalogue");
  const txt = await (await fetch(OCC, { cf: { cacheTtl: 60 } })).text();
  const st = new Uint8Array(cat.ids.length).fill(51);   // 51 = "3" CSV 冇此位
  let i = txt.indexOf("\n") + 1, N = txt.length, hit = 0, vac = 0;
  while (i > 0 && i < N) {
    let j = i;
    while (j < N && txt.charCodeAt(j) !== 44) j++;          // 到第一個逗號 = id 尾
    const p = cat.idx.get(txt.slice(i, j));
    let k = j + 1;
    while (k < N && txt.charCodeAt(k) !== 44) k++;          // 跳過 ParkingMeterStatus
    const c = k + 1 < N ? txt.charCodeAt(k + 1) : 0;        // OccupancyStatus 首字：O / V / N
    if (p !== undefined) {
      st[p] = c === 79 ? 49 : c === 86 ? 48 : 50;           // O=佔用 V=空置 其他=2
      hit++;
      if (c === 86) vac++;
    }
    while (j < N && txt.charCodeAt(j) !== 10) j++;          // 到行尾
    i = j + 1;
  }
  const parts = [];
  for (let a = 0; a < st.length; a += 4096) parts.push(String.fromCharCode.apply(null, st.subarray(a, a + 4096)));
  const body = { at: new Date().toISOString(), n: cat.ids.length, hit, vacant: vac, sig: cat.sig, s: parts.join("") };
  MC = { at: Date.now(), body };
  return body;
}

/* ---------- Web Push（空 payload，只用 VAPID 認證） ---------- */
async function sendPush(endpoint, env) {
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { TTL: "600", Authorization: "vapid t=" + (await vapid(endpoint, env)) + ", k=" + env.VAPID_PUBLIC },
  });
  return r.status;
}

const tokCache = new Map();
async function vapid(endpoint, env) {
  const origin = new URL(endpoint).origin;
  const now = Math.floor(Date.now() / 1000);
  const c = tokCache.get(origin);
  if (c && c.exp - 120 > now) return c.t;
  const key = await crypto.subtle.importKey("pkcs8", b64d(env.VAPID_PRIVATE),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud: origin, exp: now + 12 * 3600, sub: env.VAPID_SUBJECT }));
  const data = head + "." + body;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc(data));
  const t = data + "." + b64u(new Uint8Array(sig));
  tokCache.set(origin, { t, exp: now + 12 * 3600 });
  return t;
}

const enc = (s) => new TextEncoder().encode(s);
function b64u(bytes) {
  const s = typeof bytes === "string" ? bytes : String.fromCharCode(...new Uint8Array(bytes));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64d(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4) % 4) % 4));
  const a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a;
}

export { pick, build, ts2ms, recentVacant };
