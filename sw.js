/* HK Live service worker
   1. Web Push（空 payload，通知文字由 Worker /alert 取）
   2. App shell 快取：斷網都仲開得，重複開站唔使再落網
   3. 雷達圖 cache-first：天文台 URL 帶時間戳＝內容不可變，重開唔使再食 105 KB/格
   改前端就 bump VER 一次。 */
var PUSH_API = "https://hk-live-push.hklive.workers.dev";
var VER = "v3";
var SHELL = "hk-shell-" + VER, DATA = "hk-data-" + VER, PIC = "hk-pic-" + VER;
var SHELL_FILES = ["./", "./index.html", "./manifest.json",
  "./icon-192.png", "./icon-512.png", "./icon-180.png", "./favicon-32.png"];

self.addEventListener("install", function(e){
  e.waitUntil((async function(){
    try {
      var c = await caches.open(SHELL);
      await c.addAll(SHELL_FILES);
    } catch(err){}
    self.skipWaiting();
  })());
});

self.addEventListener("activate", function(e){
  e.waitUntil((async function(){
    var keep = [SHELL, DATA, PIC], ks = await caches.keys();
    for (var i = 0; i < ks.length; i++) if (keep.indexOf(ks[i]) < 0) await caches.delete(ks[i]);
    await self.clients.claim();
  })());
});

/* 同一個檔唔同 ?t= 都當同一格，否則每次開站都新 cache key，快取永遠 miss */
function ckey(u){ return u.origin + u.pathname; }

/* 先網絡（2.5 秒 timeout）→ 斷網／慢網才用快取。
   唔用「先快取」：資料每 10 分鐘更新，出舊數比慢半秒更差。 */
async function nf(req, cache, wait){
  var c = await caches.open(cache), k = ckey(new URL(req.url));
  var net = fetch(req).then(function(r){
    if (r && r.ok) c.put(k, r.clone());
    return r;
  }).catch(function(){ return null; });
  var to = new Promise(function(res){ setTimeout(function(){ res(null); }, wait || 2500); });
  var r = await Promise.race([net, to]);
  if (r && r.ok) return r;
  var hit = await c.match(k);
  if (hit) return hit;
  var r2 = await net;
  if (r2) return r2;
  throw new Error("offline");
}

async function cacheFirst(req, cache){
  var c = await caches.open(cache), k = ckey(new URL(req.url));
  var hit = await c.match(k);
  if (hit) return hit;
  var r = await fetch(req);
  /* <script>/<img> 嘅跨網域請求係 opaque，ok=false 但一樣要存 */
  if (r && (r.ok || r.type === "opaque")) c.put(k, r.clone());
  return r;
}

/* 雷達圖：URL 帶時間戳，內容唔會再變；只留最近 60 格，唔會爆 storage。
   天文台圖冇 CORS header，response 係 opaque（status 0、ok=false），所以要特別放行。 */
async function picFirst(req){
  var c = await caches.open(PIC), k = ckey(new URL(req.url));
  var hit = await c.match(k);
  if (hit) return hit;
  var r = await fetch(req);
  if (r && (r.ok || r.type === "opaque")) {
    await c.put(k, r.clone());
    var ks = await c.keys();
    if (ks.length > 60) for (var i = 0; i < ks.length - 60; i++) await c.delete(ks[i]);
  }
  return r;
}

self.addEventListener("fetch", function(e){
  var req = e.request;
  if (req.method !== "GET") return;
  var u;
  try { u = new URL(req.url); } catch(err){ return; }
  var own = (u.origin === self.location.origin);
  var root = u.pathname.indexOf("/hk-live/") === 0;

  /* 主文件：先網絡，斷網就出快取（app-shell） */
  if (own && root && /^\/hk-live\/(index\.html)?$/.test(u.pathname)) {
    e.respondWith(nf(req, SHELL, 3000)); return;
  }
  /* 靜態資料：先網絡，2.5 秒唔到就用快取（斷網都仲睇得到） */
  if (own && root && /^\/hk-live\/data\/[^/]+\.json$/.test(u.pathname)) {
    e.respondWith(nf(req, DATA, 2500)); return;
  }
  if (own && root && /^\/hk-live\/(sw\.js|manifest\.json)$/.test(u.pathname)) {
    e.respondWith(fetch(req).catch(function(){ return caches.match(ckey(u)); })); return;
  }
  if (own && root && /^\/hk-live\/icon-/.test(u.pathname)) {
    e.respondWith(cacheFirst(req, SHELL)); return;
  }
  /* MapLibre（jsdelivr，版本號寫死） */
  if (/(^|\.)jsdelivr\.net$/.test(u.hostname) && /maplibre/.test(u.pathname)) {
    e.respondWith(cacheFirst(req, SHELL)); return;
  }
  /* 天文台雷達格 */
  if (u.hostname === "www.hko.gov.hk" && /\/radars\//.test(u.pathname)) {
    e.respondWith(picFirst(req)); return;
  }
});

self.addEventListener("message", function(e){
  if (e.data && e.data.type === "hk-clear-cache") {
    e.waitUntil(caches.keys().then(function(ks){
      return Promise.all(ks.filter(function(k){ return k.indexOf("hk-data-") === 0; })
        .map(function(k){ return caches.delete(k); }));
    }));
  }
});

self.addEventListener("push", function(e){
  e.waitUntil((async function(){
    var a = {};
    try {
      var s = await self.registration.pushManager.getSubscription();
      if (s && PUSH_API) {
        var r = await fetch(PUSH_API + "/alert", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: s.endpoint })
        });
        if (r.ok) a = await r.json();
      }
    } catch(err){}
    var url = "./index.html#park" + (a.ids && a.ids[0] ? "?mt=" + encodeURIComponent(a.ids[0]) : "");
    var cls = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (var i = 0; i < cls.length; i++) cls[i].postMessage({ type: "hk-push", title: a.title || "" });
    var opt = {
      body: a.body || "路邊咪錶有位，撳開睇邊條街",
      tag: "hk-live", renotify: true, requireInteraction: true,
      vibrate: [140, 70, 140, 70, 220],
      icon: "icon-192.png", badge: "favicon-32.png",
      data: { url: url }
    };
    try {
      await self.registration.showNotification(a.title || "HK Live · 有位", opt);
    } catch(err){
      await self.registration.showNotification(a.title || "HK Live · 有位", { body: opt.body, data: opt.data });
    }
  })());
});

self.addEventListener("notificationclick", function(e){
  e.notification.close();
  var u = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil((async function(){
    var cl = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (var i = 0; i < cl.length; i++) {
      if (cl[i].url.indexOf("index.html") >= 0 || cl[i].url.indexOf("/hk-live/") >= 0) {
        cl[i].focus();
        try { cl[i].navigate(u); } catch(err){}
        return;
      }
    }
    await clients.openWindow(u);
  })());
});
