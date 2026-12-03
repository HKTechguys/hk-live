/* HKNET — 統一網絡調度層（無依賴，ES5，掛 window.HKNET）
 *
 * 解決四件事：
 *  1. 統一 timeout + per-key AbortController + 同 key 請求合併（inflight dedupe）
 *  2. 序號校驗（seq）：遲到嘅舊 response 一律丟棄，唔會蓋新數據
 *  3. 時間戳校驗（stamp）：來源自帶 at/last_update 時，只接受不舊過現有嘅
 *  4. 分級輪詢 + 失敗退避 + 抖動（jitter），頁面隱藏時停手
 * 另附：數值契約 num/int/coord、乘數換算 RATE、渲染節流 throttle
 */
(function (w) {
  "use strict";

  var CFG = {
    defaultTimeout: 12000,
    retryBase: 800,
    retryFactor: 1.8,
    retryMax: 300000,
    jitter: 0.12
  };

  var S = {
    seq: {},       /* key -> 最新請求序號 */
    last: {},      /* key -> {at, ts, data, ms, ok, fail} */
    inflight: {},  /* key -> {promise, at} */
    ctrl: {},      /* key -> AbortController */
    timer: {},     /* key -> 輪詢 timer id（null = 排程中但未觸發） */
    tick: {},      /* key -> 該次輪詢的執行函數（visibility 回歸時即拉） */
    fails: {}      /* key -> 連續失敗次數 */
  };

  function now() { return Date.now(); }

  /* ---------- 數值契約：入計算前一律過濾 null / NaN / 空字串 ---------- */
  function num(v, def) {
    if (def === undefined) def = 0;
    if (v === null || v === undefined || v === "" || v === "-") return def;
    var n = (typeof v === "number") ? v : parseFloat(v);
    return (isFinite(n) && !isNaN(n)) ? n : def;
  }
  function int(v, def) {
    var n = num(v, NaN);
    return isFinite(n) ? Math.round(n) : num(def, 0);
  }
  function clamp(v, lo, hi) { v = num(v, lo); return v < lo ? lo : v > hi ? hi : v; }

  /* 香港範圍座標（22.13–22.60N / 113.82–114.52E）；0/NaN/跑到深圳都當壞值 */
  function hkCoord(lat, lng) {
    lat = num(lat, NaN); lng = num(lng, NaN);
    return (lat >= 22.13 && lat <= 22.60 && lng >= 113.82 && lng <= 114.52);
  }

  /* 時間戳：數字或 ISO/文字都可，解析失敗回 0 */
  function ts(v) {
    if (v === null || v === undefined || v === "") return 0;
    if (typeof v === "number") return isFinite(v) && v > 0 ? v : 0;
    var t = Date.parse(String(v));
    return isFinite(t) && t > 0 ? t : 0;
  }

  /* ---------- 快取 ---------- */
  function cacheGet(key) {
    var e = S.last[key];
    return (e && e.ok) ? e : null;
  }
  function fresh(key, ttl) {
    var e = cacheGet(key);
    return !!(e && (ttl <= 0 || now() - e.at <= ttl));
  }

  /* ---------- 取消 ---------- */
  function abortKey(key) {
    var c = S.ctrl[key];
    if (c) { try { c.abort(); } catch (e) {} S.ctrl[key] = null; }
  }

  /* ---------- 單次請求（真正做 IO 的那層） ---------- */
  function io(key, url, o) {
    o = o || {};
    var timeout = num(o.timeout, CFG.defaultTimeout);
    var type = o.type || "text";
    var seq = (S.seq[key] = (S.seq[key] || 0) + 1);
    var ac = ("AbortController" in w) ? new w.AbortController() : null;
    var t0 = now(), settled = false, timer = null;

    S.ctrl[key] = ac;

    return new Promise(function (resolve, reject) {
      function done(fn, arg) {
        if (settled) return;
        settled = true;
        if (timer) { clearTimeout(timer); timer = null; }
        fn(arg);
      }
      timer = setTimeout(function () {
        abortKey(key);
        done(reject, new Error("timeout " + timeout + "ms"));
      }, timeout);

      w.fetch(url, {
        method: o.method || "GET",
        headers: o.headers || undefined,
        body: o.body,
        cache: o.cache || "no-store",
        credentials: o.credentials || "same-origin",
        signal: ac ? ac.signal : undefined
      }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return (type === "json") ? r.json() : r.text();
      }).then(function (d) {
        if (seq !== S.seq[key]) { done(reject, new Error("superseded")); return; }
        var srcTs = o.stamp ? ts(d && d[o.stamp]) : ts(d && d.at);
        var prev = S.last[key];
        /* 時間戳倒退：來源回到舊快照，寧可用現有 */
        if (srcTs && prev && prev.ts && srcTs < prev.ts) {
          done(reject, new Error("stale-source"));
          return;
        }
        S.last[key] = { at: now(), ts: srcTs, data: d, ms: now() - t0, ok: true, fail: 0 };
        S.fails[key] = 0;
        done(resolve, d);
      }).catch(function (err) {
        if (seq !== S.seq[key]) { done(reject, new Error("superseded")); return; }
        var c = S.last[key];
        if (c) c.fail = (c.fail || 0) + 1;
        S.fails[key] = (S.fails[key] || 0) + 1;
        done(reject, err);
      });
    });
  }

  /* ---------- 對外請求：合併 / 快取 / 強制刷新 ---------- */
  function request(key, url, o) {
    o = o || {};
    var ttl = num(o.ttl, 0);
    if (!o.force && ttl > 0 && fresh(key, ttl)) {
      return Promise.resolve(S.last[key].data);
    }
    if (!o.force && S.inflight[key]) return S.inflight[key].promise;

    var p = io(key, url, o);
    S.inflight[key] = { promise: p, at: now() };
    var rel = function () {
      if (S.inflight[key] && S.inflight[key].promise === p) delete S.inflight[key];
    };
    p.then(rel, rel);
    /* 呼叫方自己 catch；這裡只負責清理 inflight */
    return p;
  }

  /* ---------- 批次：Promise.allSettled + 逐項 timeout + 舊值兜底 ---------- */
  function batch(tasks, o) {
    o = o || {};
    var t0 = now();
    var ps = tasks.map(function (t, i) {
      var emit = function (row) {
        ps.rows = ps.rows || [];
        ps.rows[i] = row;
        if (o.onEach) { try { o.onEach(row); } catch (e) {} }
        return row;
      };
      return request(t.key, t.url, t).then(function (d) {
        return emit({ key: t.key, ok: true, data: d, stale: false, ms: now() - t0 });
      }, function (e) {
        var c = cacheGet(t.key);
        return emit({ key: t.key, ok: false, error: String((e && e.message) || e),
                      data: c ? c.data : null, stale: !!c, ms: now() - t0 });
      });
    });
    return Promise.allSettled(ps).then(function (settled) {
      /* allSettled 的 rejected 分支理論上不會出現（上面已 catch），仍保險 */
      return settled.map(function (r, i) {
        return (r.status === "fulfilled") ? r.value
          : { key: tasks[i].key, ok: false, error: String(r.reason), data: null, stale: false, ms: now() - t0 };
      });
    }).then(function (rows) {
      var byKey = {};
      rows.forEach(function (r) { byKey[r.key] = r; });
      byKey.overall = rows.every(function (r) { return r.ok; }) ? "ok" : rows.some(function (r) { return r.ok; }) ? "partial" : "fail";
      byKey.ms = now() - t0;
      return byKey;
    });
  }

  /* ---------- 分級輪詢：gap 可傳函數；失敗退避；抖動；隱藏暫停 ---------- */
  function poll(key, fn, o) {
    o = o || {};
    stop(key);
    S.active = S.active || {};
    S.active[key] = true;

    function gap() {
      var g = num((typeof o.gap === "function") ? o.gap() : o.gap, 120000);
      var f = S.fails[key] || 0;
      if (f > 0) g = Math.min(num(o.max, CFG.retryMax), g * Math.pow(CFG.retryFactor, Math.min(f, 4)));
      g = Math.max(num(o.min, 15000), g);
      var j = num(o.jitter, CFG.jitter);
      return Math.round(g * (1 - j + Math.random() * j * 2));
    }
    function schedule(ms) {
      if (!S.active[key]) return;
      S.timer[key] = setTimeout(tick, ms);
    }
    function tick() {
      S.timer[key] = null;
      if (!S.active[key]) return;
      if (o.visible && w.document && w.document.hidden) { schedule(gap()); return; }
      var r;
      try { r = fn(); } catch (e) { r = Promise.reject(e); }
      Promise.resolve(r).then(function () {
        schedule(gap());
      }, function () {
        schedule(gap());
      });
    }

    S.tick[key] = tick;
    schedule(num(o.first, 0));
    return key;
  }
  function stop(key) {
    S.active = S.active || {};
    S.active[key] = false;
    if (S.timer[key]) { clearTimeout(S.timer[key]); S.timer[key] = null; }
    delete S.tick[key];
  }
  function resume(key) {
    var t = S.tick[key];
    if (!t) return;
    if (S.timer[key]) { clearTimeout(S.timer[key]); S.timer[key] = null; }
    t();
  }

  /* 頁面回歸前景：所有 active 輪詢即刻拉一次，唔使等足 gap */
  if (w.document) {
    w.document.addEventListener("visibilitychange", function () {
      if (w.document.hidden) return;
      Object.keys(S.tick).forEach(function (k) { resume(k); });
    });
    w.addEventListener("online", function () {
      Object.keys(S.tick).forEach(function (k) { resume(k); });
    });
  }

  /* ---------- 渲染節流（trailing 保證最後一幀有畫） ---------- */
  function throttle(fn, ms, o) {
    o = o || {};
    ms = num(ms, 200);
    var last = 0, timer = null, args = null, self = null;
    function run() {
      timer = null;
      last = now();
      fn.apply(self, args || []);
    }
    var wrapped = function () {
      args = Array.prototype.slice.call(arguments);
      self = this;
      var d = now() - last;
      if (d >= ms) {
        if (timer) { clearTimeout(timer); timer = null; }
        run();
      } else if (!timer && o.trailing !== false) {
        timer = setTimeout(run, ms - d);
      }
    };
    wrapped.flush = function () {
      if (timer) { clearTimeout(timer); timer = null; run(); }
    };
    return wrapped;
  }
  function raf(fn) {
    var r = w.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
    return r(fn);
  }

  /* ---------- 乘數契約：集中處理「半小時 / 日泊 / 全晚」換算 ---------- */
  var RATE = {
    HALF_TO_HOUR: 2,      /* 半小時價 ×2 = 時租 */
    DAY_HOURS: 24,
    hour: function (v, unit) {
      var n = num(v, 0);
      if (!n) return 0;
      if (unit === "half") return n * RATE.HALF_TO_HOUR;
      if (unit === "day") return n / RATE.DAY_HOURS;
      return n;
    },
    /* 加總：先過濾壞值，再乘倍數 */
    sum: function (arr, pick, k) {
      var t = 0, n = k === undefined ? 1 : num(k, 1);
      for (var i = 0; i < (arr || []).length; i++) t += num(pick(arr[i]), 0) * n;
      return t;
    }
  };

  /* ---------- 健康狀態（debug / HUD 用） ---------- */
  function health() {
    var out = {};
    Object.keys(S.last).forEach(function (k) {
      var e = S.last[k];
      out[k] = { ok: e.ok, ageMs: now() - e.at, ms: e.ms, ts: e.ts, fail: e.fail || 0 };
    });
    return out;
  }
  function failCount(key) { return S.fails[key] || 0; }

  w.HKNET = {
    request: request, batch: batch, poll: poll, stop: stop, resume: resume,
    num: num, int: int, clamp: clamp, hkCoord: hkCoord, ts: ts,
    throttle: throttle, raf: raf, RATE: RATE,
    health: health, failCount: failCount,
    abort: abortKey, cache: cacheGet, fresh: fresh,
    _state: S
  };
})(window);
