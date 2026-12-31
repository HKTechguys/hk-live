/* ===== 單一地圖頁：泊車 / Cafe / 山徑 以左下角開關控制圖層，清單用底部面板 ===== */
(function(){
  "use strict";

  var ST = { parks:[], meters:[], cafes:[], trails:[], posts:[], fac:[], ptype:{}, pm:{}, mm:{}, cm:{}, tm:{}, map:null, booted:false };
  /* 統一網絡層（parts/net.js）：timeout / 去重 / 亂序校驗 / 退避輪詢 / 節流 */
  var NET = window.HKNET;
  var TG = { parks:true, meters:true, cafes:false, trails:false, posts:false, free:false, surface:false,
             toilets:false, mtr:false, fuel:false, hosp:false, aed:false };
  var HL = -1;
  var LVC = {"易行":"#54d8c4","普通":"#ffd166","費力":"#ff9f43","難行":"#ff6b78",
             "非常難行":"#ff4d8d","未列入":"#3a4757"};
  var LVORDER = ["易行","普通","費力","難行","非常難行","未列入"];

  var esc = function(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
    });
  };
  var num = function(n){ return Number(n).toLocaleString(); };
  var valColor = function(v){
    if (v < 0) return "#3a4757";
    if (v >= 20) return "#54d8c4";
    if (v >= 5) return "#ffd166";
    if (v >= 1) return "#ff9f43";
    return "#ff6b78";
  };
  var parkColorExpr = ["case", ["<", ["get","v"], 0], "#3a4757",
      ["step", ["get","v"], "#ff6b78", 1, "#ff9f43", 5, "#ffd166", 20, "#54d8c4"]];

  /* 停車場圖示：圓底 P，顏色沿用空位等級 */
  var PKC = {a:"#54d8c4", b:"#ffd166", c:"#ff9f43", d:"#ff6b78", x:"#5b6875"};
  function pkIconImg(fill, dark){
    var S = 48, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    var g = cv.getContext("2d"), r = S / 2;
    g.beginPath(); g.arc(r, r, r - 2, 0, Math.PI * 2);
    g.fillStyle = fill; g.fill();
    g.lineWidth = 5; g.strokeStyle = "rgba(7,10,16,.92)"; g.stroke();
    g.fillStyle = dark ? "#0b1016" : "#ffffff";
    g.font = "700 " + Math.round(S * .6) + "px 'PingFang HK','Microsoft JhengHei',Arial,sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("P", r, r + 1.5);
    return g.getImageData(0, 0, S, S);
  }
  function addParkIcons(map){
    Object.keys(PKC).forEach(function(k){
      if (map.hasImage("pk-" + k)) return;
      map.addImage("pk-" + k, pkIconImg(PKC[k], k === "b"), {pixelRatio:2});
    });
  }

  /* Cafe 用杯形徽章，同 P 圓底同一套視覺語言 */
  function cafeIconImg(){
    var S = 48, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    var g = cv.getContext("2d"), r = S / 2;
    g.beginPath(); g.arc(r, r, r - 2, 0, Math.PI * 2);
    g.fillStyle = "#c58cff"; g.fill();
    g.lineWidth = 5; g.strokeStyle = "rgba(7,10,16,.92)"; g.stroke();
    g.fillStyle = "#0b1016"; g.strokeStyle = "#0b1016";
    // 杯身（上闊下窄、圓底）
    g.beginPath();
    g.moveTo(13.4, 18.8); g.lineTo(33, 18.8);
    g.lineTo(31, 30.6);
    g.quadraticCurveTo(30.5, 32.6, 28.2, 32.6);
    g.lineTo(18, 32.6);
    g.quadraticCurveTo(15.7, 32.6, 15.2, 30.6);
    g.closePath();
    g.fill();
    // 杯耳
    g.lineWidth = 3.4;
    g.beginPath();
    g.moveTo(32.4, 21.4);
    g.quadraticCurveTo(38.8, 21.4, 38.8, 25.2);
    g.quadraticCurveTo(38.8, 29, 31.4, 29.4);
    g.stroke();
    // 杯碟
    g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(13.2, 36.2); g.quadraticCurveTo(24, 38, 34.8, 36.2); g.stroke();
    return g.getImageData(0, 0, S, S);
  }
  function addCafeIcon(map){
    if (map.hasImage("cafe-cup")) return;
    map.addImage("cafe-cup", cafeIconImg(), {pixelRatio:2});
  }

  /* 設施徽章：同 P／咖啡杯同一套圓底視覺，用文字代替圖形（唔靠 glyph font） */
  var FACC = {t:"#3b82f6", m:"#e11d48", f:"#f59e0b", h:"#8b5cf6", a:"#22c55e"};
  var FACG = {t:"WC", m:"M", f:"F", h:"H", a:"AED"};
  function facIconImg(k){
    var S = 48, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    var g = cv.getContext("2d"), r = S / 2;
    g.beginPath(); g.arc(r, r, r - 2, 0, Math.PI * 2);
    g.fillStyle = FACC[k]; g.fill();
    g.lineWidth = 5; g.strokeStyle = "rgba(7,10,16,.92)"; g.stroke();
    g.fillStyle = "#ffffff";
    g.font = "700 " + (k === "t" ? 19 : (k === "a" ? 14 : 24)) + "px 'PingFang HK','Microsoft JhengHei',Arial,sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(FACG[k], r, r + 1);
    return g.getImageData(0, 0, S, S);
  }
  function addFacIcons(map){
    Object.keys(FACC).forEach(function(k){
      if (map.hasImage("fac-" + k)) return;
      map.addImage("fac-" + k, facIconImg(k), {pixelRatio:2});
    });
  }
  /* MTR 出口：方角徽章直接寫出口編號（A1、D2…） */
  function exitIconImg(code){
    var S = 64, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    var g = cv.getContext("2d"), pad = 4;
    g.beginPath();
    if (g.roundRect) g.roundRect(pad, pad, S - pad * 2, S - pad * 2, 9);
    else g.rect(pad, pad, S - pad * 2, S - pad * 2);
    g.fillStyle = "#d81e2c"; g.fill();
    g.lineWidth = 4; g.strokeStyle = "rgba(7,10,16,.92)"; g.stroke();
    g.fillStyle = "#ffffff"; g.textAlign = "center"; g.textBaseline = "middle";
    var t = String(code || "M"), size = t.length >= 3 ? 21 : 27;
    g.font = "700 " + size + "px 'Helvetica Neue',Arial,sans-serif";
    g.fillText(t, S / 2, S / 2 + 1);
    return g.getImageData(0, 0, S, S);
  }
  /* 油站：品牌顏色 + 品牌字樣徽章（唔使用官方商標圖檔） */
  var FBRAND = {
    shell:{t:"Shell", bg:"#ffd500", fg:"#d40511", bd:"rgba(7,10,16,.8)"},
    esso:{t:"Esso", bg:"#ffffff", fg:"#e2231a", bd:"#123a8f"},
    caltex:{t:"Caltex", bg:"#ffffff", fg:"#d6001c", bd:"#1b3f94"},
    sinopec:{t:"Sinopec", bg:"#e60012", fg:"#ffffff", bd:"rgba(7,10,16,.85)"},
    petrochina:{t:"中石油", bg:"#d81e06", fg:"#ffd200", bd:"rgba(7,10,16,.85)"},
    cnooc:{t:"中海油", bg:"#0072bc", fg:"#ffffff", bd:"rgba(7,10,16,.85)"},
    other:{t:"油", bg:"#f59e0b", fg:"#0b1016", bd:"rgba(7,10,16,.85)"}
  };
  function brandIconImg(key){
    var B = FBRAND[key] || FBRAND.other;
    var W = 132, H = 60, cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    var g = cv.getContext("2d"), pad = 4;
    g.beginPath();
    if (g.roundRect) g.roundRect(pad, pad, W - pad * 2, H - pad * 2, 10);
    else g.rect(pad, pad, W - pad * 2, H - pad * 2);
    g.fillStyle = B.bg; g.fill();
    g.lineWidth = 4; g.strokeStyle = B.bd; g.stroke();
    g.fillStyle = B.fg; g.textAlign = "center"; g.textBaseline = "middle";
    var size = 26;
    g.font = "700 " + size + "px 'PingFang HK','Microsoft JhengHei',Arial,sans-serif";
    var tw = g.measureText(B.t).width;
    while (tw > W - 18 && size > 12){
      size -= 2;
      g.font = "700 " + size + "px 'PingFang HK','Microsoft JhengHei',Arial,sans-serif";
      tw = g.measureText(B.t).width;
    }
    g.fillText(B.t, W / 2, H / 2 + 1);
    return g.getImageData(0, 0, W, H);
  }
  function addFacDynIcons(map){
    if (!map || !ST.fac || !ST.fac.length) return;
    var codes = {}, brands = {};
    ST.fac.forEach(function(f){
      if (f[0] === "m") codes[f[5] || "M"] = 1;
      else if (f[0] === "f") brands[f[5] || "other"] = 1;
    });
    Object.keys(codes).forEach(function(c){
      if (!map.hasImage("ex-" + c)) map.addImage("ex-" + c, exitIconImg(c), {pixelRatio:2});
    });
    Object.keys(brands).forEach(function(b){
      if (!map.hasImage("fu-" + b)) map.addImage("fu-" + b, brandIconImg(b), {pixelRatio:2});
    });
  }

  /* ---------- tabs ---------- */
  var TABS = [["tab-now","p-now"],["tab-map","p-park"]];
  function showTab(key){
    TABS.forEach(function(t){
      var btn = document.getElementById(t[0]);
      var page = document.getElementById(t[1]);
      var on = (t[0] === key);
      btn.setAttribute("aria-selected", on ? "true" : "false");
      page.classList.toggle("on", on);
    });
    if (key === "tab-map") {
      bootMap();
      setTimeout(function(){ if (ST.map) ST.map.resize(); }, 60);
    }
    /* 雷達首次延後到真正開「即時」先載（見 base_hk_live.html radarEnsure） */
    if (key === "tab-now" && window.hkRadarEnsure) window.hkRadarEnsure();
  }
  TABS.forEach(function(t){
    document.getElementById(t[0]).addEventListener("click", function(){ showTab(t[0]); });
  });

  /* ---------- 圖層面板：頂部細字掣可收起 ---------- */
  function foldTools(f){
    var lt = document.getElementById("layer-tools"), fb = document.getElementById("pk-fold");
    if (!lt || !fb) return;
    lt.classList.toggle("folded", f);
    fb.setAttribute("aria-expanded", f ? "false" : "true");
    fb.textContent = f ? "☰ 圖層" : "▾ 收起";
    if (typeof placeInstall === "function") placeInstall();
  }
  (function(){
    var fb = document.getElementById("pk-fold");
    if (fb) fb.addEventListener("click", function(){
      foldTools(!document.getElementById("layer-tools").classList.contains("folded"));
    });
  })();

  /* ---------- sheets ---------- */
  function anySheetOn(){
    return Array.prototype.some.call(document.querySelectorAll(".sheet"), function(s){ return s.classList.contains("on"); });
  }
  function syncSheetState(){
    document.body.classList.toggle("sheet-on", anySheetOn());
  }
  function openSheet(id){
    // 一次只開一個 sheet，避免疊住
    Array.prototype.forEach.call(document.querySelectorAll(".sheet"), function(s){
      if (s.id !== id && s.classList.contains("on")) closeSheet(s.id);
    });
    document.getElementById(id).classList.add("on");
    syncSheetState();
    if (id === "p-meter") liveStart();
    if (id === "p-cafe") renderCafes();
    var s = document.getElementById(id); if (s) s.scrollTop = 0;
  }
  function closeSheet(id){
    document.getElementById(id).classList.remove("on");
    syncSheetState();
    if (id === "p-meter") liveStop();
  }
  Array.prototype.forEach.call(document.querySelectorAll(".sheet-close"), function(b){
    b.addEventListener("click", function(){ closeSheet(b.getAttribute("data-close")); });
  });
  document.getElementById("open-trail").addEventListener("click", function(){ openSheet("p-trail"); });
  document.getElementById("open-cafe").addEventListener("click", function(){ openSheet("p-cafe"); });
  document.getElementById("open-about").addEventListener("click", function(){ openSheet("p-about"); });
  document.getElementById("open-whatsnew").addEventListener("click", function(){ openSheet("p-whatsnew"); });
  document.getElementById("open-info").addEventListener("click", function(){ openSheet("p-whatsnew"); });
  document.getElementById("open-about2").addEventListener("click", function(){ openSheet("p-about"); });

  /* ---------- map ---------- */
  var MAP_STYLE = {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256, maxzoom: 19,
        attribution: "© OpenStreetMap contributors"
      }
    },
    layers: [
      {id:"bg", type:"background", paint:{"background-color":"#070a10"}},
      {id:"base", type:"raster", source:"base", paint:{
        "raster-opacity":0.85, "raster-saturation":-0.66,
        "raster-brightness-min":0.02, "raster-brightness-max":0.44, "raster-contrast":-0.05
      }}
    ]
  };

  function bootMap(){
    if (ST.booted || !window.maplibregl) return;
    ST.booted = true;
    var map = new maplibregl.Map({
      container: "map", style: MAP_STYLE,
      center: [114.168, 22.336], zoom: 10.8, minZoom: 9, maxZoom: 18,
      attributionControl: false
    });
    map.addControl(new maplibregl.NavigationControl({showCompass:false}), "top-left");
    map.addControl(new maplibregl.GeolocateControl({trackUserLocation:false}), "top-left");
    addRefreshCtrl(map);
    map.addControl(new maplibregl.AttributionControl({compact:true}), "bottom-left");
    map.on("style.load", function(){ drawLayers(map); });
    map.on("load", function(){ drawLayers(map); });
    ST.map = map;
  }

  function drawLayers(map){
    if (map.getSource("parks")) { syncLayers(map); return; }
    if (!map.isStyleLoaded()) {
      if (map.__drawPending) return;
      map.__drawPending = true;
      setTimeout(function(){ map.__drawPending = false; drawLayers(map); }, 200);
      return;
    }

    map.addSource("trails", {type:"geojson", data: trailsFC()});
    map.addLayer({
      id:"trail-line", type:"line", source:"trails",
      paint:{
        "line-color":["match",["get","lv"],"易行","#54d8c4","普通","#ffd166","費力","#ff9f43",
                      "難行","#ff6b78","非常難行","#ff4d8d","#3a4757"],
        "line-opacity":["interpolate",["linear"],["zoom"],9,.35,13,.6,16,.78],
        "line-width":["interpolate",["linear"],["zoom"],9,0.8,12,1.6,15,2.6,18,4]
      }
    });

    map.addSource("trail-hl", {type:"geojson", data: hlFC(-1)});
    map.addLayer({
      id:"trail-hl", type:"line", source:"trail-hl",
      paint:{"line-color":"#c58cff", "line-width":["interpolate",["linear"],["zoom"],10,2.2,16,5.5],
             "line-opacity":.95}
    });

    map.addSource("posts", {type:"geojson", data: postsFC()});
    map.addLayer({
      id:"post-dot", type:"circle", source:"posts", minzoom:11,
      paint:{
        "circle-radius":["interpolate",["linear"],["zoom"],11,2.2,17,6],
        "circle-color":"#ffd166",
        "circle-stroke-width":1, "circle-stroke-color":"rgba(7,10,16,.85)"
      }
    });

    addParkIcons(map);
    map.addSource("parks", {type:"geojson", data: parksFC()});
    map.addLayer({
      id:"park-halo", type:"circle", source:"parks",
      paint:{
        "circle-radius":["interpolate",["linear"],["zoom"],10,["step",["get","v"],7,1,9,5,12,20,15],16,["step",["get","v"],12,1,16,5,21,20,26]],
        "circle-color":parkColorExpr, "circle-opacity":.16, "circle-blur":1
      }
    });
    map.addLayer({
      id:"park-icon", type:"symbol", source:"parks",
      layout:{
        "icon-image":["match",["get","cls"],
          "a","pk-a","b","pk-b","c","pk-c","d","pk-d","pk-x"],
        "icon-size":["interpolate",["linear"],["zoom"],10,.6,13,.8,16,1.02],
        "icon-padding":2
      }
    });
    map.addSource("meters", {type:"geojson", data: metersFC()});
    map.addLayer({
      id:"meter-dot", type:"circle", source:"meters", minzoom:13,
      paint:{
        "circle-radius":["interpolate",["linear"],["zoom"],13,2.2,17,5.2],
        "circle-color":["match",["get","st"],1,"#ff6b78",0,"#54d8c4","#3a4757"],
        "circle-stroke-width":.7,"circle-stroke-color":"rgba(7,10,16,.9)"
      }
    }, "park-halo");

    addCafeIcon(map);
    map.addSource("cafes", {type:"geojson", data: cafesFC()});
    map.addLayer({
      id:"cafe-dot", type:"symbol", source:"cafes", minzoom:10,
      layout:{
        "visibility":"none",
        "icon-image":"cafe-cup",
        "icon-size":["interpolate",["linear"],["zoom"],10,.5,14,.78,17,1.05],
        "icon-allow-overlap":true, "icon-ignore-placement":true, "icon-padding":2
      }
    });

    addFacIcons(map);
    addFacDynIcons(map);
    map.addSource("fac", {type:"geojson", data: facilitiesFC()});
    /* 每類一個 layer：可有各自最低 zoom 同圖示（廁所最密，zoom 14 才畫） */
    [["t",14,"fac-t",[.42,.62,.86]],
     ["m",13,["concat","ex-",["get","r"]],[.58,.8,1.0]],
     ["f",13,["concat","fu-",["get","r"]],[.42,.58,.78]],
     ["h",11,"fac-h",[.42,.62,.86]],
     ["a",14,"fac-a",[.40,.58,.80]]].forEach(function(c){
      var k = c[0], sz = c[3];
      map.addLayer({
        id:"fac-" + k, type:"symbol", source:"fac", minzoom:c[1], filter:["==",["get","ty"],k],
        layout:{
          "visibility":"none",
          "icon-image":c[2],
          "icon-size":["interpolate",["linear"],["zoom"],12,sz[0],15,sz[1],18,sz[2]],
          "icon-allow-overlap":true, "icon-ignore-placement":true, "icon-padding":1
        }
      });
    });

    map.on("click","park-icon", function(e){ parkPopup(e); });
    map.on("click","meter-dot", function(e){ meterPopup(e); });
    map.on("click","cafe-dot", function(e){ cafePopup(e); });
    map.on("click","fac-t", function(e){ facPopup(e); });
    map.on("click","fac-m", function(e){ facPopup(e); });
    map.on("click","fac-f", function(e){ facPopup(e); });
    map.on("click","fac-h", function(e){ facPopup(e); });
    map.on("click","fac-a", function(e){ facPopup(e); });
    map.on("click","post-dot", function(e){ postPopup(e); });
    map.on("click","trail-line", function(e){ trailPopup(e); });
    ["park-icon","meter-dot","cafe-dot","fac-t","fac-m","fac-f","fac-h","fac-a","post-dot","trail-line"].forEach(function(id){
      map.on("mouseenter", id, function(){ map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, function(){ map.getCanvas().style.cursor = ""; });
    });

    syncLayers(map);
  }

  function syncLayers(map){
    if (!map || !map.getSource("parks")) return;
    if (ST.parks.length) map.getSource("parks").setData(parksFC());
    if (ST.meters.length) map.getSource("meters").setData(metersFC());
    if (ST.cafes.length) map.getSource("cafes").setData(cafesFC());
    if (ST.trails.length) map.getSource("trails").setData(trailsFC());
    if (ST.posts.length) map.getSource("posts").setData(postsFC());
    if (ST.fac.length) { addFacDynIcons(map); map.getSource("fac").setData(facilitiesFC()); }
    applyToggles();
  }

  function pkProp(p){
    var pt = (ST.ptype && ST.ptype[String(p.id)]) || "";
    return {id:p.id, n:p.n, e:p.e, a:p.a, d:p.d, v:p.v, vd:p.vd, h:p.h, u:p.u||"", oldp:p.oldp?1:0, snap:p.snap?1:0,
      f:p.f||"", fh:p.fh||0, fw:p.fw||0, pnh:p.pnh||0, pne:p.pne||0, phh:p.phh||0,
      fs:p.fs||"", uh:p.uh||0, ut:p.ut||"", sf: pt ? 1 : 0, sc: pt === "c" ? 1 : 0,
      cls: p.v < 0 ? "x" : p.v >= 20 ? "a" : p.v >= 5 ? "b" : p.v >= 1 ? "c" : "d"};
  }
  function parksFC(){
    return {type:"FeatureCollection", features:(ST.parks||[]).map(function(p){
      return {type:"Feature", geometry:{type:"Point", coordinates:[p.lo,p.la]},
        properties:pkProp(p)};
    })};
  }
  function metersFC(){
    return {type:"FeatureCollection", features:(ST.meters||[]).map(function(m){
      return {type:"Feature", geometry:{type:"Point", coordinates:[m[2],m[1]]},
        properties:{id:m[0], st:m[3], s:m[4], d:m[5], vt:m[6] || ""}};
    })};
  }
  /* setData 節流：多來源（Worker／收費／用戶回報）短時間連環更新時只畫最後一次 */
  var drawParks = NET.throttle(function(){
    var s = ST.map && ST.map.getSource("parks");
    if (s) s.setData(parksFC());
  }, 250);
  var drawMeters = NET.throttle(function(){
    var s = ST.map && ST.map.getSource("meters");
    if (s) s.setData(metersFC());
  }, 400);
  function cafesFC(){
    return {type:"FeatureCollection", features:(ST.cafes||[]).map(function(c){
      return {type:"Feature", geometry:{type:"Point", coordinates:[c.lo,c.la]},
        properties:{n:c.n, z:c.z, a:c.a, d:c.d, h:c.h, u:c.u, t:c.t, s:c.s,
                    fx:(c.f||[]).join(" · "), pl:c.pl, pm:c.pm, px:c.px}};
    })};
  }
  function facilitiesFC(){
    return {type:"FeatureCollection", features:(ST.fac||[]).map(function(f){
      return {type:"Feature", geometry:{type:"Point", coordinates:[f[3], f[2]]},
        properties:{ty:f[0], n:f[1], x:f[4]||"", r:f[5]||"", st:f[6]||""}};
    })};
  }
  function trailsFC(){
    return {type:"FeatureCollection", features:(ST.trails||[]).map(function(t,i){
      return {type:"Feature",
        geometry:{type:"MultiLineString", coordinates:t.lines.map(function(l){
          return l.map(function(p){ return [p[1], p[0]]; });
        })},
        properties:{i:i, n:t.n, e:t.e, len:t.len, lv:t.lv, ty:t.ty, sp:t.sp, ep:t.ep}};
    })};
  }
  function postsFC(){
    return {type:"FeatureCollection", features:(ST.posts||[]).map(function(p){
      return {type:"Feature", geometry:{type:"Point", coordinates:[p[3], p[2]]},
        properties:{id:p[0], t:p[1]}};
    })};
  }
  function hlFC(i){
    if (i < 0 || !ST.trails[i]) return {type:"FeatureCollection", features:[]};
    var t = ST.trails[i];
    return {type:"FeatureCollection", features:[{type:"Feature",
      geometry:{type:"MultiLineString", coordinates:t.lines.map(function(l){
        return l.map(function(p){ return [p[1], p[0]]; });
      })}, properties:{i:i}}]};
  }

  /* ---------- 複製地址 / 規劃路線 ---------- */
  function isIOS(){
    return /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function isAndroid(){ return /Android/i.test(navigator.userAgent); }
  function navApps(la, lo, name){
    la = Number(la); lo = Number(lo);
    var q = name ? encodeURIComponent(name) : "";
    var g = "https://www.google.com/maps/dir/?api=1&destination=" + la.toFixed(6) + "," + lo.toFixed(6) + "&travelmode=driving";
    var ap = "https://maps.apple.com/?daddr=" + la.toFixed(6) + "," + lo.toFixed(6) + (q ? "&q=" + q : "");
    var am = "https://uri.amap.com/navigation?to=" + lo.toFixed(6) + "," + la.toFixed(6) + "," + q
      + "&mode=car&callnative=1&coordinate=gaode";
    var cm = "https://citymapper.com/directions?endcoord=" + la.toFixed(6) + "," + lo.toFixed(6)
      + (q ? "&endname=" + q : "");
    var wz = "https://www.waze.com/ul?ll=" + la.toFixed(6) + "," + lo.toFixed(6) + "&navigate=yes&zoom=17";
    var list = [
      {l:"Google 地圖", s:"駕車 / 步行 / 公共交通", u:g},
      {l:"Waze", s:"即時路況、避塞車", u:wz},
      {l:"Apple 地圖", s:"iPhone、iPad 內置", u:ap},
      {l:"高德地圖", s:"內地 / 跨境常用", u:am},
      {l:"Citymapper", s:"公共交通、轉車建議", u:cm}
    ];
    if (isIOS()) list = [list[2], list[1], list[0], list[4], list[3]];
    else if (isAndroid()) list = [list[0], list[1], list[3], list[4], list[2]];
    return list;
  }
  var NAVM = null;
  function closeNav(){
    if (NAVM && NAVM.parentNode) NAVM.parentNode.removeChild(NAVM);
    NAVM = null;
  }
  function openNav(la, lo, name){
    closeNav();
    var apps = navApps(la, lo, name);
    var wrap = document.createElement("div");
    wrap.className = "navmask";
    wrap.innerHTML = '<div class="navbox">'
      + '<div class="navhead"><h4>用邊個 App 開路線？</h4>'
      + '<div class="sub">' + esc(name || "目的地") + '</div></div>'
      + apps.map(function(a){
          return '<a class="navrow" href="' + a.u + '" target="_blank" rel="noopener">'
            + '<i>' + a.l.charAt(0) + '</i><b>' + a.l + '</b><span>' + a.s + '</span></a>';
        }).join("")
      + '<div class="navfoot">'
      + '<button class="navmini" data-copy="' + la.toFixed(6) + ", " + lo.toFixed(6) + '">複製坐標</button>'
      + '<button class="navmini" data-navclose="1">取消</button>'
      + "</div></div>";
    document.body.appendChild(wrap);
    NAVM = wrap;
    wrap.addEventListener("click", function(e){
      if (e.target === wrap) { closeNav(); return; }
      if (e.target.closest && e.target.closest("[data-navclose]")) { closeNav(); return; }
      if (e.target.closest && e.target.closest("a.navrow")) setTimeout(closeNav, 140);
    });
  }
  function actBtns(addr, la, lo, label){
    var a = String(addr || "").trim();
    return '<div class="pp-act">'
      + (a ? '<button data-copy="' + esc(a) + '">' + (label || "複製地址") + '</button>' : "")
      + (la != null && lo != null
        ? '<button data-nav="' + Number(la).toFixed(6) + "," + Number(lo).toFixed(6) + '"'
          + ' data-nm="' + esc(a) + '">' + (a ? "規劃路線" : "路線到起點") + '</button>'
        : "")
      + "</div>";
  }
  function copyText(t, btn){
    var old = btn.getAttribute("data-lbl") || btn.textContent;
    btn.setAttribute("data-lbl", old);
    var done = function(){
      btn.textContent = "已複製 ✓"; btn.classList.add("ok");
      setTimeout(function(){ btn.textContent = old; btn.classList.remove("ok"); }, 1500);
    };
    var fb = function(){
      var ta = document.createElement("textarea");
      ta.value = t; ta.style.position = "fixed"; ta.style.top = "-100px"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch(e){}
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(done, fb);
    } else fb();
  }
  document.addEventListener("click", function(e){
    var w = e.target.closest && e.target.closest("[data-wt]");
    if (w) {
      e.preventDefault();
      wtToggle(w.getAttribute("data-wt"), w.getAttribute("data-wtn"), w);
      return;
    }
    var b = e.target.closest && e.target.closest("[data-copy]");
    if (!b) {
      var n = e.target.closest && e.target.closest("[data-nav]");
      if (!n) return;
      e.preventDefault();
      var v = String(n.getAttribute("data-nav")).split(",");
      openNav(Number(v[0]), Number(v[1]), n.getAttribute("data-nm") || "");
      return;
    }
    e.preventDefault();
    copyText(b.getAttribute("data-copy"), b);
  });
  function trailStart(t){
    var l = t && t.lines && t.lines[0] && t.lines[0][0];
    return l && l.length === 2 ? l : null;
  }

  /* ---------- 咪錶位：變空置就通知 ---------- */
  var WT = {list:[], seen:{}};
  function wtLoad(){
    try { WT.list = JSON.parse(localStorage.getItem("hk_wt_list") || "[]") || []; } catch(e){ WT.list = []; }
    try { WT.seen = JSON.parse(localStorage.getItem("hk_wt_seen") || "{}") || {}; } catch(e){ WT.seen = {}; }
    wtChip();
  }
  function wtPersist(){
    try {
      localStorage.setItem("hk_wt_list", JSON.stringify(WT.list));
      localStorage.setItem("hk_wt_seen", JSON.stringify(WT.seen));
    } catch(e){}
    wtChip();
    if (typeof pushSync === "function") pushSync();
  }
  function wtHas(id){
    id = String(id);
    for (var i = 0; i < WT.list.length; i++) if (WT.list[i].id === id) return true;
    return false;
  }
  function wtHasDistrict(d){
    for (var i = 0; i < WT.list.length; i++) if (WT.list[i].dist === d) return true;
    return false;
  }
  function wtChip(){
    var el = document.getElementById("pk-watch");
    if (!el) return;
    if (!WT.list.length) { el.hidden = true; el.textContent = ""; el.removeAttribute("title"); return; }
    el.hidden = false;
    el.textContent = "★ 提醒中 " + WT.list.length + " 項 · 變空置即通知";
    el.title = WT.list.map(function(w){ return w.dist ? (w.dist + "（全區）") : w.s ? (w.s + "（全街）") : ((w.n || "") + " " + w.id); }).join(" / ");
  }
  function wtAsk(){
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") { try { Notification.requestPermission(); } catch(e){} }
  }
  function toast(msg){
    var t = document.createElement("div");
    t.className = "hk-toast"; t.textContent = msg;
    t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite");
    document.body.appendChild(t);
    setTimeout(function(){ t.classList.add("out"); }, 2400);
    setTimeout(function(){ if (t.parentNode) t.parentNode.removeChild(t); }, 3000);
  }
  function wtToggle(id, name, btn){
    id = String(id);
    var i = -1;
    for (var k = 0; k < WT.list.length; k++) if (WT.list[k].id === id) { i = k; break; }
    if (i >= 0) {
      WT.list.splice(i, 1); delete WT.seen[id];
      if (btn) { btn.textContent = "☆ 有位提示我"; btn.classList.remove("on"); }
      toast("已取消提醒 · " + (name || id));
    } else {
      WT.list.push({id:id, n:name || ""});
      var arr = ST.meters || [];
      for (var j = 0; j < arr.length; j++) if (String(arr[j][0]) === id) { WT.seen[id] = Number(arr[j][3]); break; }
      if (btn) { btn.textContent = "★ 已提醒"; btn.classList.add("on"); }
      wtAsk();
      toast("已加入提醒 · " + (name || id) + "，變空置會通知你");
    }
    wtPersist();
    if (typeof renderMeters === "function") renderMeters();
  }
  function hkAlert(title, body, q, ids){
    var old = document.getElementById("hk-alert");
    if (old) old.remove();
    var el = document.createElement("div");
    el.id = "hk-alert"; el.className = "hk-alert";
    el.innerHTML = '<div class="ic">🅿️</div><div class="tx"><b>' + esc(title) + '</b><span>' + esc(body) + '</span></div>'
      + '<button class="go">睇位</button><button class="x" title="關閉">✕</button>';
    document.body.appendChild(el);
    el.querySelector(".go").addEventListener("click", function(){
      el.remove();
      if (ids && ids.length) { jumpMeter(ids[0]); return; }
      if (q) { MI.q = q; MI.shown = MI.size; MI.dist = ""; var ds = document.getElementById("mt-dist"); if (ds) ds.value = ""; }
      go("meter");
    });
    el.querySelector(".x").addEventListener("click", function(){ el.remove(); });
    setTimeout(function(){ if (el.parentNode) el.remove(); }, 16000);
  }
  function wtNotice(h){
    var title, body, tag, q, ids = h.ids || (h.w && h.w.id ? [String(h.w.id)] : []);
    if (h.street) { title = "有位！" + h.street; body = h.cnt + " 個位剛空出：" + h.ids.join("、"); tag = "hkwt-s-" + h.street; q = h.street; }
    else if (h.district) { title = "有位！" + h.district; body = h.cnt + " 個位剛空出：" + h.ids.join("、"); tag = "hkwt-d-" + h.district; q = h.district; }
    else { title = "有位！" + (h.w.n || "路邊泊車位"); body = "位號 " + h.w.id + " 由佔用中變空置"; tag = "hkwt-" + h.w.id; q = h.w.s || h.w.n || ""; }
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        var n = new Notification(title, {body: body, tag: tag, requireInteraction: true});
        n.onclick = function(){ try { window.focus(); } catch(e){} if (ids.length) jumpMeter(ids[0]); };
      } catch(e){}
    }
    hkAlert(title, body, q, ids);
    if (navigator.vibrate) { try { navigator.vibrate([140, 70, 140, 70, 220]); } catch(e){} }
  }
  function wtSeedScope(w){
    var arr = ST.meters || [], i, s, d, id;
    for (i = 0; i < arr.length; i++) {
      id = String(arr[i][0]); s = arr[i][4] || ""; d = arr[i][5] || "";
      if (w.dist ? d === w.dist : w.s ? (s === w.s && d === (w.d || "")) : id === String(w.id)) {
        WT.seen[id] = Number(arr[i][3]);
      }
    }
  }
  function wtToggleDistrict(d){
    if (!d) return;
    var i = -1;
    for (var k = 0; k < WT.list.length; k++) if (WT.list[k].dist === d) { i = k; break; }
    if (i >= 0) { WT.list.splice(i, 1); toast("已取消提醒 · " + d + "（全區）"); }
    else {
      var w = {dist: d};
      WT.list.push(w); wtSeedScope(w); wtAsk();
      toast("已加入提醒 · " + d + " 全區，有位即通知");
    }
    wtPersist();
    if (typeof renderMeters === "function") renderMeters();
  }
  function wtRemove(t, key){
    for (var i = 0; i < WT.list.length; i++) {
      var w = WT.list[i];
      if (t === "d" && w.dist === key) { WT.list.splice(i, 1); break; }
      if (t === "s" && w.s && (w.s + "|" + (w.d || "")) === key) { WT.list.splice(i, 1); break; }
      if (t === "i" && w.id === key) { delete WT.seen[key]; WT.list.splice(i, 1); break; }
    }
    wtPersist();
    if (typeof renderMeters === "function") renderMeters();
    toast("已取消提醒");
  }
  function wtToggleStreet(s, d){
    var i = -1;
    for (var k = 0; k < WT.list.length; k++) {
      var w = WT.list[k];
      if (w.s && w.s === s && (w.d || "") === (d || "")) { i = k; break; }
    }
    if (i >= 0) { WT.list.splice(i, 1); toast("已取消提醒 · " + s); }
    else {
      var w = {s: s, d: d || ""};
      WT.list.push(w); wtSeedScope(w); wtAsk();
      toast("已加入提醒 · " + s + "（整條街有位即通知）");
    }
    wtPersist();
    if (typeof renderMeters === "function") renderMeters();
  }
  function wtCheck(spaces){
    if (!WT.list.length) return;
    var map = {}, meta = {}, i, k;
    for (i = 0; i < spaces.length; i++) {
      var sid = String(spaces[i][0]);
      map[sid] = Number(spaces[i][3]);
      meta[sid] = [spaces[i][4] || "（未列街道）", spaces[i][5] || ""];
    }
    var hits = [];
    WT.list.forEach(function(w){
      var ids = [], n = 0, got = [];
      if (w.s) {
        for (k in map) if (meta[k][0] === w.s && meta[k][1] === (w.d || "")) ids.push(k);
      } else if (w.dist) {
        for (k in map) if (meta[k][1] === w.dist) ids.push(k);
      } else if (w.id !== undefined) {
        if (map[w.id] !== undefined) ids.push(String(w.id));
      }
      ids.forEach(function(id){
        if (WT.seen[id] === 1 && map[id] === 0) { n++; if (got.length < 4) got.push(id); }
        WT.seen[id] = map[id];
      });
      if (n) hits.push({w: w, street: w.s, district: w.dist, cnt: n, ids: got});
    });
    wtPersist();
    hits.forEach(function(h, k){ setTimeout(function(){ wtNotice(h); }, k * 600); });
  }

  var POP = null;
  function parkPopup(e){
    var map = ST.map, p = e.features[0].properties;
    var lnglat = e.features[0].geometry.coordinates;
    var v = NET.num(p.v, -1);
    var tag = v < 0 ? (p.u ? "有時間戳但無實時空位" : "只有位置，無實時車位") : v > 0 ? "有空位" : "已滿";
    var pop = new maplibregl.Popup({maxWidth:"300px"}).setLngLat(lnglat)
      .setHTML('<div class="pp"><h4>'+esc(p.n)+'</h4>'
        + '<div class="sub">'+esc(p.d)+(p.a ? " · "+esc(p.a) : "")+'</div>'
        + '<div class="row"><span>私家車空位</span><span class="big" style="color:'+valColor(v)+'">'
        + (v < 0 ? "—" : v)+'</span></div>'
        + (Number(p.vd) > 0 ? '<div class="row"><span>傷健位空位</span><span>'+p.vd+'</span></div>' : "")
        + (Number(p.h) > 0 ? '<div class="row"><span>高度限制</span><span>'+p.h+' m</span></div>' : "")
        + (Number(p.sf) > 0 ? '<div class="row"><span>類型</span><span>露天'
          + (Number(p.sc) > 0 ? ' <em style="font-style:normal;color:#8fa3ad">· 名稱</em>'
            : ' <em style="font-style:normal;color:#8fa3ad">· OSM 非官方</em>') + '</span></div>' : "")
        + (function(){ var fr = feeNow(p); return fr.v > 0
          ? '<div class="row"><span>'+fr.lab+'參考</span><span class="big" style="color:#f6c85f">$'+fr.v+(fr.u || "/小時")+'</span></div>' : ""; })()
        + (Number(p.uh) > 0 ? '<div class="row"><span>用戶回報</span><span style="color:#54d8c4">$'+p.uh+'/小時 <em style="font-style:normal;color:#8fa3ad">'+(p.ut||"")+'</em></span></div>' : "")
        + (p.f ? '<div class="fee">'+esc(p.f)+(p.fs ? ' <em>· '+esc(p.fs)+'</em>' : '')+'</div>' : "")
        + '<div class="ufee" data-pid="'+esc(p.id)+'"><button type="button" data-feebtn>💰 我知價錢</button>'
        + '<div class="ufform"><input type="number" inputmode="numeric" min="1" max="3000" step="0.5" placeholder="每小時 HK$" /><button type="button" data-feesend>送出</button></div></div>'
        + '<div class="row"><span>更新</span><span>'+(p.u
            ? esc(String(p.u).slice(0,16)) + (p.snap ? ' <em style="font-style:normal;color:#8fa3ad">· 運輸署快照</em>'
              : p.oldp ? ' <em style="font-style:normal;color:#8fa3ad">· 較舊</em>' : "")
            : "無實時數據")+'</span></div>'
        + '<span class="tag" style="background:rgba(84,216,196,.12);color:'+valColor(v)+'">'+tag+'</span>'
        + actBtns(p.a || p.d, lnglat[1], lnglat[0]) + '</div>')
      .addTo(map);
    POP = pop;
    map.easeTo({center:lnglat, zoom:Math.max(map.getZoom(),14.2), duration:450});
  }

  /* 用戶回報收費：委派監聽 popup 內兩粒掣 */
  function parkBy(id){
    var arr = ST.parks || [], i;
    for (i = 0; i < arr.length; i++) if (String(arr[i].id) === String(id)) return arr[i];
    return null;
  }
  function submitFee(pid, h){
    if (!PUSH.api) return;
    fetch(PUSH.api + "/fee", {method:"POST", headers:{"content-type":"application/json"},
      body: JSON.stringify({id: pid, h: h})})
      .then(function(r){ return r.json(); })
      .then(function(j){
        if (!j || !j.ok) { toast("送出失敗，再試一次"); return; }
        var p = parkBy(pid);
        if (p){ p.uh = j.rec.h; p.ut = j.rec.at; }
        drawParks();
        if (p && POP && POP.isOpen && POP.isOpen()){
          POP.remove();
          parkPopup({features:[{properties:pkProp(p), geometry:{coordinates:[p.lo, p.la]}}]});
        }
        toast("多謝！已記錄 $" + j.rec.h + "/小時");
      })
      .catch(function(){ toast("送出失敗，再試一次"); });
  }
  document.addEventListener("click", function(e){
    var t = e.target;
    var wrap = t.closest && t.closest(".ufee");
    if (!wrap) return;
    if (t.closest("[data-feebtn]")){
      var f = wrap.querySelector(".ufform");
      f.style.display = (f.style.display === "flex") ? "none" : "flex";
      if (f.style.display === "flex") wrap.querySelector("input").focus();
      return;
    }
    if (t.closest("[data-feesend]")){
      var inp = wrap.querySelector("input");
      var v = Number(inp.value);
      if (!(v > 0 && v <= 3000)) { toast("請填有效價錢"); return; }
      submitFee(wrap.getAttribute("data-pid"), v);
      wrap.querySelector(".ufform").style.display = "none";
      inp.value = "";
    }
  });

  function jumpMeter(id, tries){
    tries = tries || 0;
    var arr = ST.meters || [], f = null, i;
    for (i = 0; i < arr.length; i++) if (String(arr[i][0]) === String(id)) { f = arr[i]; break; }
    if ((!f || !ST.map) && tries < 20) { setTimeout(function(){ jumpMeter(id, tries + 1); }, 300); return; }
    if (!f) { toast("搵唔到咪錶位 " + id); return; }
    showTab("tab-map");
    closeSheet("p-cafe"); closeSheet("p-trail");
    TG.meters = true; setBtn("tg-meters", true); applyToggles();
    ST.map.flyTo({ center: [f[2], f[1]], zoom: 17, duration: 600 });
    setTimeout(function(){
      meterPopup({ features: [{ properties: { id: String(f[0]), s: f[4], d: f[5], st: f[3], vt: f[6] },
        geometry: { coordinates: [f[2], f[1]] } }] });
    }, 800);
  }
  function hashJump(){
    var h = (location.hash || "").replace("#", ""), qi = h.indexOf("?");
    if (qi < 0) return;
    var kv = {};
    h.slice(qi + 1).split("&").forEach(function(p){
      var a = p.split("=");
      if (a[0]) kv[a[0]] = decodeURIComponent(a[1] || "");
    });
    if (kv.mt) jumpMeter(kv.mt);
  }

  function meterPopup(e){
    var q = e.features[0].properties, lnglat = e.features[0].geometry.coordinates;
    var st = Number(q.st);
    new maplibregl.Popup({maxWidth:"270px"}).setLngLat(lnglat)
      .setHTML('<div class="pp"><h4>'+esc(q.s||"路邊泊車位")+'</h4>'
        + '<div class="sub">'+esc(q.d||"")+' · 位號 '+esc(q.id)+'</div>'
        + '<div class="row"><span>狀態</span><span style="color:'+(st===1?"#ff6b78":st===0?"#54d8c4":"#8fa3ad")+'">'
        + (st===1?"佔用中":st===0?"空置":"暫無讀數")+'</span></div>'
        + '<div class="row"><span>更新</span><span>'+esc((ST.mm && (ST.mm.last_update || ST.mm.generated)) || (ST.live && ST.live.at ? "即時 " + ST.live.at : "—"))+'</span></div>'
        + actBtns((q.s||"") + (q.d ? "，" + q.d : ""), lnglat[1], lnglat[0])
        + '<div class="pp-act"><button data-wt="'+esc(q.id)+'" data-wtn="'+esc(q.s||"")+'"'
        + (wtHas(q.id) ? ' class="on"' : "") + '>' + (wtHas(q.id) ? "★ 已提醒" : "☆ 有位提示我")
        + "</button></div>"
        + '</div>')
      .addTo(ST.map);
  }

  var CAFE_PRICE = ["", "$", "$$", "$$$", "$$$$"];
  function cafeFacts(c){
    var out = [];
    if (typeof c.pl === "number" && c.pl > 0) out.push(CAFE_PRICE[c.pl] || "");
    // maplibre 經 worker 傳遞時會把陣列屬性轉成字串，故一律用已 join 好的 fx 欄
    var fx = (typeof c.fx === "string") ? c.fx : (Array.isArray(c.f) ? c.f.join(" · ") : (c.f || ""));
    if (fx) out.push(fx);
    return out.filter(Boolean).join("　｜　");
  }
  function cafePopup(e){
    var c = e.features[0].properties, lnglat = e.features[0].geometry.coordinates;
    var facts = cafeFacts(c);
    new maplibregl.Popup({maxWidth:"310px"}).setLngLat(lnglat)
      .setHTML('<div class="pp"><h4>'+(c.z ? esc(c.z)+' <span style="font-size:11px;color:#8fa3ad;font-weight:400">'+esc(c.n)+'</span>' : esc(c.n))+'</h4>'
        + '<div class="sub">'+esc(c.d||"")+(c.a ? " · "+esc(c.a) : "")+'</div>'
        + (c.h ? '<div class="row"><span>營業時間</span><span>'+esc(c.h)+'</span></div>' : "")
        + (c.t ? '<div class="row"><span>電話</span><span>'+esc(c.t)+'</span></div>' : "")
        + (facts ? '<div style="margin-top:8px;color:#54d8c4;font-size:11.5px;line-height:1.6">'+esc(facts)+'</div>' : "")
        + '<a href="'+esc(c.u)+'" target="_blank" rel="noopener" style="display:inline-block;margin-top:8px;'
        + 'font-size:11px;color:#54d8c4">查看原始頁面 →</a>'
        + actBtns((c.a ? c.a : c.d) || c.n, lnglat[1], lnglat[0]) + '</div>')
      .addTo(ST.map);
  }

  var FACN = {t:"公共廁所", m:"地鐵站出入口", f:"油站", h:"醫院", a:"心臟去顫器"};
  var BRNAME = {shell:"Shell（蜆殼）", esso:"Esso（埃索）", caltex:"Caltex（加德士）",
                sinopec:"Sinopec（中石化）", petrochina:"中石油", cnooc:"中海油", other:""};
  function facPopup(e){
    var q = e.features[0].properties, lnglat = e.features[0].geometry.coordinates;
    var title = q.n, sub = FACN[q.ty] || "", extra = q.x || "", hideCode = false;
    if (q.ty === "m"){
      var code = q.r && q.r !== "M" ? q.r : "";
      if (code) hideCode = true;
      if (q.st) title = q.st + (code ? " · 出口 " + code : " · 出口");
      else if (!q.n || q.n === q.r) title = code ? "出口 " + code : "出口";
    }
    if (q.ty === "f"){
      if (q.r && q.r !== "other"){ title = BRNAME[q.r] || q.n || "油站"; extra = ""; }
      else if (!q.n || q.n === "油站") title = "油站";
    }
    if (hideCode) extra = (extra || "").replace("出口 " + q.r, "").replace(/^[\s·]+|[\s·]+$/g, "");
    if (extra && extra.toLowerCase() === String(title || "").toLowerCase()) extra = "";
    new maplibregl.Popup({maxWidth:"250px"}).setLngLat(lnglat)
      .setHTML('<div class="pp"><h4>'+esc(title || FACN[q.ty] || "設施")+'</h4>'
        + '<div class="sub">'+esc(sub)+(extra ? " · "+esc(extra) : "")+'</div>'
        + '<div class="row"><span>資料</span><span>OpenStreetMap</span></div>'
        + actBtns(null, lnglat[1], lnglat[0]) + '</div>').addTo(ST.map);
  }

  function postPopup(e){
    var q = e.features[0].properties;
    new maplibregl.Popup({maxWidth:"240px"}).setLngLat(e.features[0].geometry.coordinates)
      .setHTML('<div class="pp"><h4>標距柱 '+esc(q.id)+'</h4>'
        + '<div class="sub">'+esc(q.t||"")+'</div>'
        + '<div class="row"><span>資料</span><span>漁護署</span></div></div>').addTo(ST.map);
  }

  function trailPopup(e){
    var q = e.features[0].properties;
    selectTrail(Number(q.i), false);
    new maplibregl.Popup({maxWidth:"290px"}).setLngLat(e.lngLat)
      .setHTML('<div class="pp"><h4>'+esc(q.n||q.e)+'</h4>'
        + '<div class="sub">'+esc([q.ty, q.lv].filter(Boolean).join(" · "))+'</div>'
        + (q.sp && q.ep ? '<div class="row"><span>路線</span><span>'+esc(q.sp)+' → '+esc(q.ep)+'</span></div>' : "")
        + '<div class="row"><span>官方長度</span><span>'+q.len+' km</span></div>'
        + actBtns(q.sp, (trailStart(ST.trails[Number(q.i)])||[])[0], (trailStart(ST.trails[Number(q.i)])||[])[1], "複製起點")
        + '</div>')
      .addTo(ST.map);
  }

  /* ---------- toggles ---------- */
  function applyToggles(){
    var map = ST.map;
    if (!map || !map.getLayer("park-icon")) return;
    var vis = function(id, on){ map.setLayoutProperty(id, "visibility", on ? "visible" : "none"); };
    vis("park-halo", TG.parks); vis("park-icon", TG.parks);
    vis("meter-dot", TG.meters); vis("cafe-dot", TG.cafes);
    vis("trail-line", TG.trails); vis("trail-hl", TG.trails);
    vis("post-dot", TG.trails && TG.posts);
    var f = [];
    if (TG.free) f.push([">=",["get","v"],3]);
    if (TG.surface) f.push(["==",["get","sf"],1]);
    var fexpr = !f.length ? null : (f.length === 1 ? f[0] : ["all"].concat(f));
    map.setFilter("park-icon", fexpr); map.setFilter("park-halo", fexpr);
    /* 咪錶只收私家車位（運輸署 A 類），地圖唔使再按車種過濾 */
    vis("fac-t", TG.toilets); vis("fac-m", TG.mtr); vis("fac-f", TG.fuel); vis("fac-h", TG.hosp); vis("fac-a", TG.aed);
  }
  [["tg-parks","parks"],["tg-meters","meters"],["tg-cafes","cafes"],
   ["tg-free","free"],["tg-surface","surface"]].forEach(function(pair){
    var b = document.getElementById(pair[0]);
    b.setAttribute("aria-pressed", TG[pair[1]]);
    b.addEventListener("click", function(){
      TG[pair[1]] = !TG[pair[1]];
      b.setAttribute("aria-pressed", TG[pair[1]]);
      applyToggles();
    });
  });
  /* 遠足徑同標距柱合做一個掣 */
  (function(){
    var b = document.getElementById("tg-trails");
    b.setAttribute("aria-pressed", TG.trails);
    b.addEventListener("click", function(){
      TG.trails = !TG.trails; TG.posts = TG.trails;
      b.setAttribute("aria-pressed", TG.trails);
      applyToggles();
    });
  })();

  /* 設施：一條全寬組頭，展開 4 個子開關（廁所／地鐵出口／油站／醫院） */
  function facList(){
    var l = [];
    if (TG.toilets) l.push("t");
    if (TG.mtr) l.push("m");
    if (TG.fuel) l.push("f");
    if (TG.hosp) l.push("h");
    return l;
  }
  function facAny(){ return facList().length > 0; }
  (function(){
    var b = document.getElementById("pk-fac"), sub = document.getElementById("pk-fac-sub");
    if (!b || !sub) return;
    var pairs = [["tg-toilets","toilets","廁所"],["tg-mtr","mtr","地鐵出口"],
                 ["tg-fuel","fuel","油站"],["tg-hosp","hosp","醫院"],["tg-aed","aed","AED"]];
    var lbl = b.querySelector(".lbl"), sum = b.querySelector(".sub");
    function paint(){
      var on = [];
      pairs.forEach(function(p){
        var el = document.getElementById(p[0]);
        if (el) el.setAttribute("aria-pressed", TG[p[1]]);
        if (TG[p[1]]) on.push(p[2]);
      });
      sum.textContent = on.length ? on.join(" · ") : "廁所 · 出口 · 油站 · 醫院 · AED";
      lbl.textContent = (b.getAttribute("aria-expanded") === "true" ? "▾" : "▸") + " 設施";
    }
    b.addEventListener("click", function(){
      var open = b.getAttribute("aria-expanded") === "true";
      b.setAttribute("aria-expanded", String(!open));
      sub.hidden = open;
      paint();
    });
    pairs.forEach(function(p){
      var el = document.getElementById(p[0]);
      if (!el) return;
      el.addEventListener("click", function(){
        TG[p[1]] = !TG[p[1]];
        paint(); applyToggles();
      });
    });
    paint();
  })();

  /* ---------- search ---------- */
  function wireSearch(){
    var q = document.getElementById("q");
    var box = document.getElementById("results");
    var seq = 0, cache = {};

    var pin = null;
    function pinAt(lo, la, label){
      if (pin) { try{ pin.remove(); }catch(e){} }
      pin = new maplibregl.Marker({color:"#22d3ee"}).setLngLat([lo, la])
        .setPopup(new maplibregl.Popup({offset:18, maxWidth:"220px"})
          .setHTML('<div class="pp"><h4>'+esc(label)+'</h4></div>'))
        .addTo(ST.map);
      pin.togglePopup();
    }
    function addHit(h){
      var el = document.createElement("div");
      el.className = "pk-hit";
      el.innerHTML = "<b>"+esc(h.t)+"</b><span>"+esc(h.s)+"</span>";
      el.addEventListener("click", function(){
        if (!ST.map) return;
        if (h.on) { h.on(); applyToggles(); }
        if (h.bounds) flyToTrail(h.bounds);
        else ST.map.flyTo({center:[h.lo,h.la], zoom:h.z, duration:900});
        if (h.pin) pinAt(h.lo, h.la, h.t);
        box.innerHTML = ""; q.blur();
      });
      box.appendChild(el);
    }

    function localHits(v){
      var hits = [];
      ST.parks.forEach(function(p){
        if (((p.n+" "+p.e+" "+p.d+" "+p.a)||"").toLowerCase().indexOf(v) >= 0)
          hits.push({t:p.n, s:p.d+(p.v>=0?" · 空位 "+p.v:" · 無讀數"), la:p.la, lo:p.lo, z:15});
      });
      ST.cafes.forEach(function(c){
        if (((c.n+" "+c.d+" "+c.a)||"").toLowerCase().indexOf(v) >= 0)
          hits.push({t:c.n, s:"Cafe · "+(c.d||"")+(c.h?" · "+c.h:""), la:c.la, lo:c.lo, z:16,
                     on:function(){ TG.cafes = true; setBtn("tg-cafes", true); }});
      });
      ST.meters.forEach(function(m){
        if (m[3] !== 0) return;
        if (((m[4]+" "+m[5])||"").toLowerCase().indexOf(v) >= 0)
          hits.push({t:m[4], s:"空置咪錶位 "+m[0]+" · "+(m[5]||""), la:m[1], lo:m[2], z:17});
      });
      ST.trails.forEach(function(t){
        if (((t.n+" "+t.e+" "+(t.ty||"")+" "+(t.rg||"")+" "+(t.sp||"")+" "+(t.ep||"")+" "+(t.lv||""))||"")
            .toLowerCase().indexOf(v) >= 0)
          hits.push({t:t.n, s:"山徑 · "+t.lv+" · "+t.len+" km", bounds:t.lines, z:14,
                     on:function(){ TG.trails = true; TG.posts = true; setBtn("tg-trails", true); }});
      });
      return hits;
    }

    /* 任何地名／大廈／商場／街道：OSM Photon 地理編碼（開放 CORS，瀏覽器直連） */
    function geoHits(v, cb){
      if (cache[v]) return cb(cache[v]);
      var c = ST.map ? ST.map.getCenter() : {lng:114.17, lat:22.32};
      var url = "https://photon.komoot.io/api/?q=" + encodeURIComponent(v)
        + "&limit=6&lang=default&lat=" + c.lat.toFixed(4) + "&lon=" + c.lng.toFixed(4)
        + "&bbox=113.82,22.13,114.45,22.57";
      /* key 綁定查詢字串：同一字重用結果、新字自動取消舊請求（唔會舊結果蓋新） */
      NET.request("geo:" + v, url, {type:"json", timeout:7000, ttl:600000}).then(function(d){
        var out = [], seenN = {};
        (d.features || []).forEach(function(f){
          var p = f.properties || {}, co = f.geometry && f.geometry.coordinates;
          if (!co) return;
          var nm = p.name || p.street || "";
          if (!nm) return;
          var hn = p.housenumber && p.housenumber !== "None" ? " " + p.housenumber : "";
          var line = [((p.street || "") + hn).trim(), p.district || p.city || ""].filter(Boolean).join(" · ");
          var key = p.osm_key || "";
          var z = /building|shop|amenity|tourism|office|leisure/.test(key) ? 17
                  : (/landuse|highway|place/.test(key) ? 16 : 14);
          var dk = nm.toLowerCase();
          if (seenN[dk]) return;
          seenN[dk] = 1;
          out.push({t:nm, s:"地名" + (line ? " · " + line : ""), la:co[1], lo:co[0], z:z, pin:true});
        });
        cache[v] = out;
        cb(out);
      }).catch(function(){ cb([]); });
    }

  var dbt = null;
    q.addEventListener("input", function(){
      var v = q.value.trim().toLowerCase();
      box.innerHTML = "";
      seq++;
      if (!v) return;
      var lh = localHits(v);
      lh.slice(0,5).forEach(addHit);
      if (v.length < 2){
        if (!lh.length) box.innerHTML = '<div class="pk-hit"><span>冇匹配結果</span></div>';
        return;
      }
      var my = seq, hint = document.createElement("div");
      hint.className = "pk-hit";
      hint.innerHTML = '<span>搵緊地點…</span>';
      if (!lh.length) box.appendChild(hint);
      if (dbt) clearTimeout(dbt);
      dbt = setTimeout(function(){
        geoHits(v, function(rs){
          if (my !== seq) return;
          if (hint.parentNode) hint.parentNode.removeChild(hint);
          var names = {};
          lh.forEach(function(h){ names[String(h.t).toLowerCase()] = 1; });
          var extra = rs.filter(function(h){ return !names[String(h.t).toLowerCase()]; });
          if (!extra.length){
            if (!lh.length) box.innerHTML = '<div class="pk-hit"><span>冇匹配結果</span></div>';
            return;
          }
          extra.slice(0,6).forEach(addHit);
        });
      }, 350);
    });
  }
  function setBtn(id, on){
    var b = document.getElementById(id);
    if (b) b.setAttribute("aria-pressed", on);
  }

  function flyToTrail(lines){
    if (!ST.map || !lines) return;
    var b = new maplibregl.LngLatBounds();
    lines.forEach(function(l){ l.forEach(function(p){ b.extend([p[1], p[0]]); }); });
    ST.map.fitBounds(b, {padding:{top:90,bottom:110,left:40,right:40}, maxZoom:15, duration:700});
  }

  /* ---------- trail list ---------- */
  var TL = { lv:"", sel:-1 };
  function renderLevels(){
    var box = document.getElementById("tr-levels");
    var rows = LVORDER.map(function(l){
      var n = ST.trails.filter(function(t){ return t.lv === l; }).length;
      if (!n) return "";
      var c = LVC[l] || "#8fa3ad";
      var on = TL.lv === l;
      return '<button data-lv="'+l+'" aria-pressed="'+on+'" style="'
        + (on ? "color:"+c+";border-color:"+c : "") + '">'+l+' '+n+'</button>';
    }).join("");
    box.innerHTML = '<button data-lv="" aria-pressed="'+(TL.lv === "" ? "true" : "false")+'">全部</button>' + rows;
    Array.prototype.forEach.call(box.querySelectorAll("button"), function(b){
      b.addEventListener("click", function(){
        TL.lv = b.getAttribute("data-lv");
        renderLevels(); renderTrails();
      });
    });
  }

  function selectTrail(i, fly){
    if (!ST.trails[i]) return;
    TL.sel = i;
    if (ST.map && ST.map.getSource("trail-hl")) ST.map.getSource("trail-hl").setData(hlFC(i));
    Array.prototype.forEach.call(document.querySelectorAll(".tr-card"), function(c){
      c.classList.toggle("sel", Number(c.getAttribute("data-i")) === i);
    });
    if (fly) flyToTrail(ST.trails[i].lines);
  }

  function renderTrails(){
    var list = document.getElementById("tr-list");
    var q = (document.getElementById("tr-q").value || "").trim().toLowerCase();
    var rows = ST.trails.map(function(t,i){ return {t:t, i:i}; }).filter(function(r){
      if (TL.lv && r.t.lv !== TL.lv) return false;
      if (!q) return true;
      return ((r.t.n + " " + r.t.e + " " + (r.t.ty||"") + " " + (r.t.rg||"") + " " +
              (r.t.sp||"") + " " + (r.t.ep||"") + " " + (r.t.lv||"")) || "").toLowerCase().indexOf(q) >= 0;
    });
    document.getElementById("tr-count").textContent =
      (q || TL.lv ? "符合 " : "共 ") + rows.length + " 段路線"
      + (TL.lv ? "（" + TL.lv + "）" : "") + (q ? "" : "，依官方長度排序");
    if (!rows.length) { list.innerHTML = '<div class="tr-card"><div class="sub">冇匹配路線</div></div>'; return; }
    list.innerHTML = rows.map(function(r){
      var t = r.t;
      var c = LVC[t.lv] || "#8fa3ad";
      var meta = [t.ty, t.rg].filter(Boolean).join(" · ");
      var route = t.sp && t.ep ? (t.sp + " → " + t.ep) : "";
      return '<div class="tr-card'+(TL.sel === r.i ? " sel" : "")+'" data-i="'+r.i+'">'
        + '<div class="t"><h3>'+esc(t.n || t.e)+'</h3><span class="km">'+t.len+' km</span></div>'
        + '<div class="sub"><span class="lv" style="color:'+c+'">'+esc(t.lv)+'</span>'+esc(t.e || "")+'</div>'
        + (meta || route ? '<div class="sub2">'+esc([meta, route].filter(Boolean).join(" · "))+'</div>' : "")
        + '<div class="acts"><button data-fly="'+r.i+'">在地圖看</button>'
        + (t.sp ? '<button data-copy="'+esc(t.sp)+'">複製起點</button>' : "")
        + (trailStart(t) ? '<button data-nav="'+Number(trailStart(t)[0]).toFixed(6)+","+Number(trailStart(t)[1]).toFixed(6)+'" data-nm="'+esc(t.sp||"")+'">路線到起點</button>' : "")
        + '</div>'
        + "</div>";
    }).join("");
    Array.prototype.forEach.call(list.querySelectorAll("button[data-fly]"), function(b){
      b.addEventListener("click", function(){
        var i = Number(b.getAttribute("data-fly"));
        TG.trails = true; TG.posts = true; setBtn("tg-trails", true);
        if (ST.map) ST.map.resize();
        applyToggles();
        closeSheet("p-trail");
        selectTrail(i, true);
      });
    });
  }

  function wireTrailUI(){
    document.getElementById("tr-q").addEventListener("input", renderTrails);
  }

  /* ---------- cafe list ---------- */
  var CF = {q:"", dist:"", shown:0, size:24, rows:[], park:false, mt:false, pc:{}, mc:{},
            state:"loading", retry:false};
  /* 最近停車場／咪錶（直線 200 米內，緯度 111000 / 經度 103000 米估算） */
  var PKNEAR = 200;
  function nearPark(c){
    var key = c.s || c.n;
    if (CF.pc[key] !== undefined) return CF.pc[key];
    var res = null, best = PKNEAR * PKNEAR, arr = ST.parks || [], i, p, dy, dx, d;
    for (i = 0; i < arr.length; i++) {
      p = arr[i];
      dy = (Number(c.la) - p.la) * 111000;
      dx = (Number(c.lo) - p.lo) * 103000;
      d = dy * dy + dx * dx;
      if (d < best) { best = d; res = {n: p.n, d: Math.round(Math.sqrt(d))}; }
    }
    if (res && res.d > PKNEAR) res = null;
    CF.pc[key] = res;
    return res;
  }
  /* 咪錶位：0.002° 網格索引（私家車 A），每間店只查周圍 9 格 */
  var MG = {cells:null};
  function meterCells(){
    if (MG.cells) return MG.cells;
    var cells = {}, arr = ST.meters || [], i, m, k;
    for (i = 0; i < arr.length; i++) {
      m = arr[i];
      if (m[6] && m[6] !== "A") continue;
      k = Math.floor(m[1] / 0.002) + "_" + Math.floor(m[2] / 0.002);
      if (!cells[k]) cells[k] = [];
      cells[k].push(m);
    }
    MG.cells = cells;
    return cells;
  }
  function nearMeters(c){
    var key = c.s || c.n;
    if (CF.mc[key] !== undefined) return CF.mc[key];
    var cells = meterCells(), cx = Math.floor(c.la / 0.002), cy = Math.floor(c.lo / 0.002);
    var best = PKNEAR * PKNEAR, nearBest = best, n = 0, vac = 0, unk = 0, x, y, list, i, m, dy, dx, d;
    for (x = cx - 1; x <= cx + 1; x++) {
      for (y = cy - 1; y <= cy + 1; y++) {
        list = cells[x + "_" + y];
        if (!list) continue;
        for (i = 0; i < list.length; i++) {
          m = list[i];
          dy = (c.la - m[1]) * 111000; dx = (c.lo - m[2]) * 103000; d = dy * dy + dx * dx;
          if (d > best) continue;
          n++;
          if (m[3] === 0) vac++; else if (m[3] < 0) unk++;
          if (d < nearBest) nearBest = d;
        }
      }
    }
    var res = n ? {n: n, vac: vac, unk: unk, d: Math.round(Math.sqrt(nearBest))} : null;
    CF.mc[key] = res;
    return res;
  }
  /* 只重拉 cafes：自動重試一次，或者用戶撳「撳此重試」 */
  var CR = {busy:false};
  function cafeUrl(){ return "data/cafes.json?h=" + Math.floor(Date.now() / 3600000) + "&r=" + Date.now(); }
  function cafeApply(d){
    ST.cafes = d.cafes || []; ST.cm = d;
    CF.state = "ok"; CF.retry = false; CF.shown = 0; CF.pc = {}; CF.mc = {}; MI.cache = null;
    applyStatics();
  }
  function cafeReload(){
    if (CR.busy) return;
    CR.busy = true; CF.retry = true;
    var list = document.getElementById("cf-list"), cnt = document.getElementById("cf-count"),
        sub = document.getElementById("cf-sub");
    if (sub) sub.textContent = "重新載入咖啡資料…";
    if (list) list.innerHTML = '<div class="cf-card" style="padding:20px 14px;text-align:center;color:#b9c7cb;font-size:13px">重新載入中…</div>';
    if (cnt) cnt.textContent = "";
    NET.request("cafes", cafeUrl(), {type:"json", timeout:20000, force:true, ttl:0}).then(function(d){
      CR.busy = false;
      if (!d || !(d.cafes && d.cafes.length)){ CF.retry = false; CF.state = "fail"; renderCafes(); return; }
      cafeApply(d);
    }, function(){
      CR.busy = false; CF.retry = false; CF.state = "fail"; renderCafes();
    });
  }
  function cafeRetryLater(){ setTimeout(function(){ if (!ST.cafes.length) cafeReload(); }, 900); }

  function renderCafes(){
    var list = document.getElementById("cf-list");
    var cnt = document.getElementById("cf-count");
    var more = document.getElementById("cf-more");
    if (!ST.cafes.length){
      /* 冇資料：分「載入中」同「載入失敗」兩種，失敗要俾人撳重試 */
      more.style.display = "none";
      cnt.textContent = "";
      if (CF.state === "fail"){
        var sub = document.getElementById("cf-sub");
        if (sub) sub.textContent = "咖啡資料載入失敗 · 網絡回復後撳重試";
        if (!CF.retry){
          list.innerHTML = '<div class="cf-card" style="padding:20px 14px;text-align:center;line-height:1.7">'
            + '<div style="font-size:13px;color:#b9c7cb">咖啡資料載入失敗<br>（網絡唔穩或檔案下載超時）</div>'
            + '<button id="cf-retry" type="button" style="margin-top:12px;padding:9px 20px;border-radius:999px;'
            + 'border:1px solid #54d8c4;background:rgba(84,216,196,.12);color:#54d8c4;font-size:13px;cursor:pointer">'
            + '撳此重試</button></div>';
          var rb = document.getElementById("cf-retry");
          if (rb) rb.addEventListener("click", cafeReload);
        }
      } else {
        list.innerHTML = "";
      }
      return;
    }
    var v = CF.q.trim().toLowerCase();
    CF.rows = ST.cafes.filter(function(c){
      if (CF.dist && c.d !== CF.dist) return false;
      if (CF.park && CF.mt) { if (!nearPark(c) && !nearMeters(c)) return false; }
      else if (CF.park && !nearPark(c)) return false;
      else if (CF.mt && !nearMeters(c)) return false;
      if (!v) return true;
      return ((c.n+" "+c.a+" "+c.d)||"").toLowerCase().indexOf(v) >= 0;
    });
    var pk = 0, pk2 = 0, mt = 0;
    ST.cafes.forEach(function(c){
      var a = nearPark(c), b2 = nearMeters(c);
      if (a) pk++; if (b2) mt++; if (a || b2) pk2++;
    });
    cnt.textContent = "共 " + CF.rows.length + " 間" + (CF.dist ? "（" + CF.dist + "）" : "")
      + " · 全港 " + pk + " 間 " + PKNEAR + " 米內有停車場、"
      + mt + " 間有咪錶（合共 " + pk2 + " 間）";
    var slice = CF.rows.slice(0, CF.shown + CF.size);
    CF.shown = slice.length;
    list.innerHTML = slice.map(function(c){
      var mono = esc((c.n||"?").trim().charAt(0));
      var np = nearPark(c), nm = nearMeters(c);
      return '<div class="cf-card">'
        + '<div class="cf-head"><div class="cf-mono">'+mono+'</div>'
        + '<div class="t"><h3>'+esc(c.z || c.n)+'</h3>'
        + '<div class="sub">'+esc(c.n && c.z ? c.n+" · " : "")+esc(c.d||"")+(c.a ? " · "+esc(c.a) : "")+'</div></div></div>'
        + (np ? '<div class="cf-park">🅿 '+esc(np.n)+' · 約 '+np.d+' 米</div>' : "")
        + (nm ? '<div class="cf-park mt">⏱ 咪錶 '+nm.n+' 個 · 最近約 '+nm.d+' 米'
            + (nm.vac ? ' · <b>現時 '+nm.vac+' 個有位</b>' : nm.unk === nm.n ? ' · 暫無讀數' : ' · 現時全滿')+'</div>' : "")
        + (c.h ? '<div class="cf-hours">'+esc(c.h)+'</div>' : "")
        + ((c.pl > 0 || (c.f && c.f.length)) ? '<div class="cf-x">'
            + (c.pl > 0 ? '<b>'+CAFE_PRICE[c.pl]+'</b>' + (c.f && c.f.length ? "　" : "") : "")
            + esc((c.f||[]).join(" · ")) + '</div>' : "")
        + '<div class="cf-actions">'
        + '<button data-i="'+esc(c.s)+'">在地圖看</button>'
        + '<button data-copy="'+esc(c.a || c.n)+'">複製地址</button>'
        + '<button data-nav="'+Number(c.la).toFixed(6)+","+Number(c.lo).toFixed(6)+'" data-nm="'+esc(c.a || c.n)+'">路線</button>'
        + (c.t ? '<a href="tel:'+esc(c.t.replace(/[^+\d]/g,""))+'">'+esc(c.t)+'</a>' : "")
        + '<a href="'+esc(c.u)+'" target="_blank" rel="noopener">原站</a>'
        + "</div></div>";
    }).join("");
    more.style.display = CF.shown < CF.rows.length ? "block" : "none";
    Array.prototype.forEach.call(list.querySelectorAll("button[data-i]"), function(b){
      b.addEventListener("click", function(){
        var slug = b.getAttribute("data-i");
        var c = ST.cafes.filter(function(x){ return x.s === slug; })[0];
        if (!c) return;
        TG.cafes = true; setBtn("tg-cafes", true);
        if (ST.map) ST.map.resize();
        applyToggles();
        closeSheet("p-cafe");
        ST.map.flyTo({center:[c.lo, c.la], zoom:16.4, duration:900});
      });
    });
  }
  function wireCafeUI(){
    document.getElementById("cf-q").addEventListener("input", function(){
      CF.q = this.value; CF.shown = 0; renderCafes();
    });
    document.getElementById("cf-dist").addEventListener("change", function(){
      CF.dist = this.value; CF.shown = 0; renderCafes();
    });
    document.getElementById("cf-park").addEventListener("click", function(){
      CF.park = !CF.park; CF.shown = 0;
      this.setAttribute("aria-pressed", CF.park ? "true" : "false");
      renderCafes();
    });
    document.getElementById("cf-mt").addEventListener("click", function(){
      CF.mt = !CF.mt; CF.shown = 0;
      this.setAttribute("aria-pressed", CF.mt ? "true" : "false");
      renderCafes();
    });
    document.getElementById("cf-more").addEventListener("click", function(){
      CF.size += 24; renderCafes();
    });
  }

  /* ---------- 咪錶位：按街道分組的清單（只收私家車位） ---------- */
  var MI = {q:"", dist:"", free:false, shown:24, size:24, open:"", sp:30, cache:null};
  function hudMeter(){
    var v = 0;
    (ST.meters || []).forEach(function(m){
      if (NET.num(m[3], -1) === 0) v++;
    });
    var sm = document.getElementById("s-meter"); if (sm) sm.textContent = num(v);
    var ob = document.getElementById("open-meter");
    if (ob && ST.meters && ST.meters.length) ob.textContent = "咪錶 " + num(ST.meters.length);
    return v;
  }
  function meterCache(){
    if (MI.cache) return MI.cache;
    var g = {}, arr = ST.meters || [], vac = 0;
    arr.forEach(function(m){
      if (Number(m[3]) === 0) vac++;
      var s = m[4] || "（未列街道）", d = m[5] || "", k = s + "|" + d;
      var o = g[k] || (g[k] = {k:k, s:s, d:d, n:0, v:0, items:[]});
      o.n++; if (Number(m[3]) === 0) o.v++;
      o.items.push(m);
    });
    MI.total = arr.length; MI.vac = vac; MI.cache = g; return g;
  }
  function wtHasStreet(s, d){
    for (var i = 0; i < WT.list.length; i++) {
      var w = WT.list[i];
      if (w.s && w.s === s && (w.d || "") === (d || "")) return true;
    }
    return false;
  }
  function metColor(st){ return st === 0 ? "#54d8c4" : st === 1 ? "#ff6b78" : "#3a4757"; }
  function mtStatusOf(id){
    var arr = ST.meters || [];
    for (var i = 0; i < arr.length; i++) if (String(arr[i][0]) === String(id)) return Number(arr[i][3]);
    return -1;
  }
  function mtVacOfStreet(s, d){
    var o = meterCache()[s + "|" + (d || "")];
    return o ? {v: o.v, n: o.n} : {v: 0, n: 0};
  }
  function mtVacOfDist(d){
    var g = meterCache(), v = 0, n = 0;
    for (var k in g) if (g[k].d === d) { v += g[k].v; n += g[k].n; }
    return {v: v, n: n};
  }
  function renderWatchBox(){
    var list = document.getElementById("mt-wlist");
    if (!list) return;
    var hint = document.getElementById("mt-whint"), sum = document.getElementById("mt-wsum");
    var box = document.getElementById("mt-wbox");
    if (box) box.classList.toggle("has", !!WT.list.length);
    var b = document.getElementById("mt-wdist");
    if (b) {
      var d = MI.dist;
      b.hidden = !d;
      if (d) {
        var on = wtHasDistrict(d);
        b.textContent = (on ? "★ 已提醒 " : "☆ 提醒 ") + d;
        b.classList.toggle("on", on);
      }
    }
    if (!WT.list.length) {
      list.innerHTML = ""; if (hint) hint.hidden = false;
      if (sum) sum.textContent = "";
      return;
    }
    if (hint) hint.hidden = true;
    if (sum) sum.textContent = "共 " + WT.list.length + " 項";
    list.innerHTML = WT.list.map(function(w){
      var name, info, t, key, tag;
      if (w.dist) {
        var a = mtVacOfDist(w.dist);
        name = esc(w.dist); tag = "全區"; info = "空置 " + a.v + " / " + a.n; t = "d"; key = w.dist;
      } else if (w.s) {
        var c = mtVacOfStreet(w.s, w.d);
        name = esc(w.s) + (w.d ? ' <span style="color:#8fa3ad">' + esc(w.d) + "</span>" : "");
        tag = "全街"; info = "空置 " + c.v + " / " + c.n; t = "s"; key = w.s + "|" + (w.d || "");
      } else {
        var st = mtStatusOf(w.id);
        name = esc(w.id) + (w.n ? ' <span style="color:#8fa3ad">' + esc(w.n) + "</span>" : "");
        tag = "單位"; info = st === 0 ? "空置" : st === 1 ? "佔用中" : "無讀數"; t = "i"; key = String(w.id);
      }
      return '<div class="mt-wrow"><b>' + name + '</b><i class="mt-wtag">' + tag + '</i>'
        + '<em>' + info + '</em>'
        + '<button class="mt-wdel" data-wdt="' + t + '" data-wdk="' + esc(key) + '" title="取消提醒">✕</button></div>';
    }).join("");
  }
  function renderMeters(){
    var list = document.getElementById("mt-list");
    if (!list) return;
    var g = meterCache(), q = MI.q.trim().toLowerCase();
    var rows = Object.keys(g).map(function(k){ return g[k]; }).filter(function(x){
      if (MI.dist && x.d !== MI.dist) return false;
      if (MI.free && x.v === 0) return false;
      if (q && ((x.s + " " + x.d) || "").toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function(a, b){ return (b.v - a.v) || (b.n - a.n) || (a.s > b.s ? 1 : -1); });

    liveSub();
    document.getElementById("mt-count").textContent =
      "符合 " + rows.length + " 條街道" + (MI.q || MI.dist || MI.free ? "" : "，按空置位排序");

    var slice = rows.slice(0, MI.shown);
    list.innerHTML = slice.map(function(x){
      var on = wtHasStreet(x.s, x.d);
      var spaces = x.items.slice().sort(function(a, b){
        return (Number(b[3]) === 0) - (Number(a[3]) === 0) || String(a[0]) > String(b[0]) ? 1 : -1;
      });
      return '<div class="mt-row">'
        + '<div class="mt-head">'
        + '<button class="mt-open" data-ms="' + esc(x.k) + '"><b>' + esc(x.s) + '</b>'
        + '<span>' + esc(x.d) + '</span><em>空置 ' + x.v + ' / ' + x.n + '</em></button>'
        + '<button class="mt-watch' + (on ? " on" : "") + '" data-ws="' + esc(x.s) + '" data-wd="' + esc(x.d) + '">'
        + (on ? "★ 已提醒" : "☆ 提醒") + '</button></div>'
        + (MI.open === x.k
          ? '<div class="mt-spaces">' + spaces.slice(0, MI.sp).map(function(m){
              var id = String(m[0]), w = wtHas(id), st = Number(m[3]);
              return '<button class="mt-sp' + (w ? " on" : "") + '" data-wt="' + esc(id) + '" data-wtn="' + esc(x.s) + '">'
                + '<i style="background:' + metColor(st) + '"></i>' + esc(id) + '</button>';
            }).join("")
            + (spaces.length > MI.sp
              ? '<button class="mt-sp mt-more-sp" data-msp="1">＋顯示餘下 ' + (spaces.length - MI.sp) + ' 個</button>'
              : "")
            + '</div>'
          : "")
        + '</div>';
    }).join("");
    document.getElementById("mt-more").style.display = slice.length < rows.length ? "block" : "none";
    renderWatchBox();
  }
  function wireMeterUI(){
    var ob = document.getElementById("open-meter");
    if (ob) ob.addEventListener("click", function(){
      TG.meters = true; setBtn("tg-meters", true); applyToggles();
      closeSheet("p-cafe"); closeSheet("p-trail");
      openSheet("p-meter"); renderMeters();
      try { history.replaceState(null, "", "#meter"); } catch(e){}
    });
    document.getElementById("mt-q").addEventListener("input", function(){
      MI.q = this.value; MI.shown = MI.size; renderMeters();
    });
    document.getElementById("mt-dist").addEventListener("change", function(){
      MI.dist = this.value; MI.shown = MI.size; renderMeters();
    });
    document.getElementById("mt-onlyfree").addEventListener("click", function(){
      MI.free = !MI.free; this.setAttribute("aria-pressed", MI.free); MI.shown = MI.size; renderMeters();
    });
    document.getElementById("mt-more").addEventListener("click", function(){
      MI.shown += MI.size; renderMeters();
    });
    document.getElementById("mt-wdist").addEventListener("click", function(){
      wtToggleDistrict(MI.dist);
    });
    document.getElementById("mt-refresh").addEventListener("click", liveManual);
    document.getElementById("mt-push").addEventListener("click", pushToggle);
    document.getElementById("mt-wtoggle").addEventListener("click", function(){
      var box = document.getElementById("mt-wbox");
      box.classList.toggle("min");
      this.setAttribute("aria-expanded", box.classList.contains("min") ? "false" : "true");
    });
    document.addEventListener("click", function(e){
      var m = e.target.closest && e.target.closest("[data-ms]");
      if (m) {
        var k = m.getAttribute("data-ms");
        MI.open = MI.open === k ? "" : k;
        MI.sp = 30;
        renderMeters();
        return;
      }
      var mx = e.target.closest && e.target.closest("[data-msp]");
      if (mx) { MI.sp += 30; renderMeters(); return; }
      var dl = e.target.closest && e.target.closest("[data-wdt]");
      if (dl) { e.preventDefault(); wtRemove(dl.getAttribute("data-wdt"), dl.getAttribute("data-wdk")); return; }
      var w = e.target.closest && e.target.closest("[data-ws]");
      if (w) { wtToggleStreet(w.getAttribute("data-ws"), w.getAttribute("data-wd"), w); }
    });
  }

  /* ---------- 咪錶即時（壓縮包優先，失敗才直連運輸署 CSV） ---------- */
  var LIVE = {
    url: "https://resource.data.one.gov.hk/td/psiparkingspaces/occupancystatus/occupancystatus.csv",
    mk: "https://hk-live-push.hklive.workers.dev/meters",
    timer: null, on: false, at: "", ok: null, busy: false, cbs: [], manual: false, via: ""
  };
  function liveTime(){
    var d = new Date(Date.now() + 8 * 3600000);
    return d.toISOString().slice(11, 19);
  }
  /* 壓縮包嘅 at 係 ISO（UTC），要轉返香港時分秒 */
  function liveHMS(iso){
    var t = Date.parse(iso);
    if (!isFinite(t)) return "";
    return new Date(t + 8 * 3600000).toISOString().slice(11, 19);
  }
  function liveGap(){
    var c = navigator.connection || {};
    if (c.saveData || /(^|-)2g$/.test(c.effectiveType || "") || c.effectiveType === "slow-2g") return 300000;
    return WT.list.length ? 75000 : 180000;
  }
  function liveSub(){
    var s = "共 " + (MI.total || 0).toLocaleString() + " 個路邊位、現時空置 " + (MI.vac || 0).toLocaleString() + " 個";
    if (LIVE.on) {
      var gap = liveGap(), lab = gap < 120000 ? Math.round(gap / 1000) + " 秒" : Math.round(gap / 60000) + " 分鐘";
      s += LIVE.ok === false ? "；即時更新失敗，稍後自動重試" + (LIVE.at ? "（最後 " + LIVE.at + "）" : "")
        : "；" + (LIVE.via === "csv" ? "直連運輸署" : "經 HK Live 中繼運輸署") + "，每 " + lab + "自動更新" + (LIVE.at ? "（最後 " + LIVE.at + "）" : "…");
    } else {
      s += "；資料每 10 分鐘更新";
    }
    var el = document.getElementById("mt-sub");
    if (el) el.textContent = s;
  }
  function liveStart(){
    if (LIVE.on) return;
    LIVE.on = true; liveSub();
    /* 統一輪詢：開面板即拉，之後按網絡質量分級（2G/saveData 5 分鐘、一般 75–180 秒），失敗自動退避 */
    NET.poll("metersLive", function(){
      if (!LIVE.on) { NET.stop("metersLive"); return; }
      return livePull();
    }, {gap: liveGap, min: 60000, max: 300000, visible: true, first: 0});
  }
  function liveStop(){
    if (!LIVE.on) return;
    LIVE.on = false;
    NET.stop("metersLive");
    if (LIVE.timer) { clearTimeout(LIVE.timer); LIVE.timer = null; }
    liveSub();
  }
  function liveNext(){ /* 排程已交 NET.poll，保留空殼兼容舊呼叫點 */ }
  /* 壓縮包：Worker 回一個 20,770 字元狀態串，次序＝data/meters.json 的 spaces，
     所以直接按 index 對位。sig（FNV-1a）對不上＝兩邊 catalogue 版本唔同，即刻回落 CSV。 */
  function meterSig(arr){
    var h = 2166136261, i, k, s;
    for (i = 0; i < arr.length; i++) {
      s = String(arr[i][0]);
      for (k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
    }
    return (h >>> 0).toString(36);
  }
  function liveFast(){
    var arr = ST.meters || [];
    if (!arr.length) return Promise.reject(new Error("no-catalogue"));
    var sig = meterSig(arr);
    return NET.request("metersFast", LIVE.mk + "?t=" + Date.now(), {type:"json", timeout:9000, force:true})
      .then(function(d){
        if (!d || d.sig !== sig || typeof d.s !== "string" || d.s.length !== arr.length) {
          throw new Error("catalogue-mismatch");
        }
        return d;
      });
  }
  function livePull(cb, force){
    if (!LIVE.on && !force) { if (cb) cb(false); return; }
    if (LIVE.busy) { if (cb) LIVE.cbs.push(cb); return; }
    LIVE.busy = true;
    var fin = function(ok){
      LIVE.busy = false; LIVE.ok = ok;
      if (!ok) liveSub();
      liveNext();
      var cbs = LIVE.cbs.splice(0); cbs.forEach(function(f){ f(ok); });
      if (cb) cb(ok);
    };
    return liveFast().then(function(d){
      liveApplyFast(d); fin(true);
    }, function(){
      return NET.request("meters", LIVE.url + "?t=" + Date.now(), {type:"text", timeout:18000, force:true})
        .then(function(txt){ liveApply(txt); fin(true); },
              function(){ fin(false); });
    });
  }
  function liveManual(){
    var btn = document.getElementById("mt-refresh"), fin = false;
    var reset = function(){ if (btn) { btn.disabled = false; btn.textContent = "↻ 更新"; } };
    var done = function(ok){
      if (fin) return;
      fin = true; reset();
      if (ok) {
        toast("已更新 · " + (LIVE.at || "") + " · 空置 " + num(ST.live ? ST.live.vacant : 0) + " 個");
      } else {
        toast("更新失敗，請檢查網絡後再試");
      }
    };
    if (btn) { btn.disabled = true; btn.textContent = "更新中…"; }
    livePull(done);
    setTimeout(function(){ if (!fin) { fin = true; reset(); } }, 20000);
  }
  document.addEventListener("visibilitychange", function(){
    if (LIVE.on && !document.hidden) livePull();
  });
  /* 唔開咪錶面板都會定時更新佔用狀態（GitHub Action 只跑幾次一日，唔夠新） */
  var AMB = {timer: null};
  function ambLoop(){
    /* 唔開咪錶面板時的背景補拉：統一走 NET.poll，分享同一套退避 */
    NET.poll("metersAmb", function(){
      if (LIVE.on) return;            /* 面板開住已有 live 輪詢，唔重複 */
      return livePull(null, true);
    }, {gap: 600000, min: 300000, max: 900000, visible: true, first: 600000});
  }
  /* 壓縮包套用：按 index 逐個位寫入，唔使 parse 716 KB CSV */
  function liveApplyFast(d){
    var arr = ST.meters, s = d.s, j, v, seenVac = 0, seen = 0;
    for (j = 0; j < arr.length; j++) {
      v = s.charCodeAt(j) - 48;
      if (v > 2) { v = -1; } else { seen++; if (v === 0) seenVac++; }
      arr[j][3] = v;
    }
    LIVE.via = "worker";
    LIVE.at = liveHMS(d.at) || liveTime();
    liveTail(seen, seenVac);
  }
  function liveApply(txt){
    var lines = txt.split("\n"), st = {}, i, n = 0, j, seenVac = 0;
    for (i = 1; i < lines.length; i++) {
      var r = lines[i].split(",");
      if (r.length < 3) continue;
      var id = r[0].trim();
      if (!id) continue;
      var oc = (r[2] || "").trim().toUpperCase();
      st[id] = oc === "O" ? 1 : oc === "V" ? 0 : -1;
      n++;
    }
    if (!n) { LIVE.ok = false; liveSub(); return; }
    var arr = ST.meters || [];
    for (j = 0; j < arr.length; j++) {
      var v = st[String(arr[j][0])];
      arr[j][3] = v === undefined ? -1 : v;
      if (arr[j][3] === 0) seenVac++;
    }
    LIVE.via = "csv";
    LIVE.at = liveTime();
    liveTail(n, seenVac);
  }
  /* 兩條路共通尾巴：清快取、寫 ST.live、重畫 */
  function liveTail(n, seenVac){
    MI.cache = null;
    CF.mc = {};
    if (document.getElementById("p-cafe") && document.getElementById("p-cafe").classList.contains("on")) renderCafes();
    ST.live = {at: LIVE.at, rows: n, vacant: seenVac};
    if (ST.mm) ST.mm.last_update = "即時 " + LIVE.at;
    var sm = document.getElementById("s-meter");
    if (sm) hudMeter();
    if (ST.map && ST.meters && ST.meters.length) drawMeters();
    wtCheck(ST.meters || []);
    if (document.getElementById("p-meter").classList.contains("on")) renderMeters();
    else liveSub();
  }

  /* ---------- 背景通知（Web Push，經 Cloudflare Worker） ---------- */
  var PUSH = {
    api: "https://hk-live-push.hklive.workers.dev",
    key: "BFbmewABPMJeUHv7xBwMWgmQE1Kv1narvc1Ad6jV3xu9AZ-PAJ7nrECe97BvsWpogQbx6sAE39eaeS2ZtoMVv-A",
    ep: "", on: false, t: null
  };
  function pushB64u(s){
    var pad = "=".repeat((4 - (s.length % 4) % 4)), b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
    var a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  function pushLabel(){
    var b = document.getElementById("mt-push");
    if (!b) return;
    b.setAttribute("aria-pressed", PUSH.on ? "true" : "false");
    if (!PUSH.api) { b.disabled = true; b.textContent = "🔔 背景通知：伺服器未設定"; return; }
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) &&
      !(window.matchMedia("(display-mode: standalone)").matches || navigator.standalone);
    if (ios && !PUSH.on) { b.disabled = false; b.textContent = "🔔 先加到主畫面，再開背景通知"; return; }
    b.disabled = false;
    b.textContent = PUSH.on ? "🔔 背景通知已開啟（關咗網頁都收到）"
                            : "🔔 開啟背景通知（關咗網頁都收到）";
  }
  function pushScopes(){
    var s = { ids: [], streets: [], districts: [] };
    WT.list.forEach(function(w){
      if (w.dist) s.districts.push(w.dist);
      else if (w.s) s.streets.push(w.s);
      else if (w.id) s.ids.push(String(w.id));
    });
    return s;
  }
  function pushSync(){
    if (!PUSH.api || !PUSH.ep) return;
    clearTimeout(PUSH.t);
    PUSH.t = setTimeout(function(){
      navigator.serviceWorker.getRegistration().then(function(r){
        if (!r) return;
        r.pushManager.getSubscription().then(function(sub){
          if (!sub) return;
          fetch(PUSH.api + "/subscribe", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint, sub: sub.toJSON(), scopes: pushScopes() }) }).catch(function(){});
        });
      });
    }, 900);
  }
  function pushInit(){
    pushLabel();
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("message", function(e){
      if (e.data && e.data.type === "hk-push" && LIVE.on) livePull();
    });
    if (!PUSH.api) return;
    navigator.serviceWorker.getRegistration().then(function(r){
      if (!r) return;
      r.pushManager.getSubscription().then(function(sub){
        if (!sub) return;
        PUSH.ep = sub.endpoint; PUSH.on = true; pushLabel(); pushSync();
      });
    }).catch(function(){});
  }
  function pushToggle(){
    if (!PUSH.api) { toast("背景通知伺服器未設定"); return; }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) { toast("此瀏覽器唔支援背景通知"); return; }
    navigator.serviceWorker.ready.then(function(reg){
      return reg.pushManager.getSubscription().then(function(sub){
        if (sub) {
          return fetch(PUSH.api + "/unsubscribe", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }) }).then(function(){ return sub.unsubscribe(); }).then(function(){
            PUSH.on = false; PUSH.ep = ""; pushLabel(); toast("已關閉背景通知");
          });
        }
        return Notification.requestPermission().then(function(p){
          if (p !== "granted") { toast("未獲通知權限：請喺瀏覽器設定開啟"); return null; }
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushB64u(PUSH.key) });
        }).then(function(ns){
          if (!ns) return;
          return fetch(PUSH.api + "/subscribe", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: ns.endpoint, sub: ns.toJSON(), scopes: pushScopes() }) }).then(function(){
            PUSH.ep = ns.endpoint; PUSH.on = true; pushLabel(); toast("背景通知已開啟");
          });
        });
      });
    }).catch(function(e){ toast("設定失敗：" + e); });
  }

  /* ---------- 全港停車場（香港出行易圖層經 Worker 代理，含非運輸署場） ---------- */
  var PKL = {busy:false, at:0, ts:0, n:0, fee:null, retry:0};
  /* 出行易回傳 UTC（...T08:26:30Z），顯示要轉香港時間 */
  /* 按香港現時時間揀價：夜間時段用夜泊價，星期六日優先週末價 */
  function feeNow(p){
    var d = new Date(Date.now() + 8 * 3600000);
    var hr = d.getUTCHours(), dw = d.getUTCDay(), wk = (dw === 0 || dw === 6);
    var nh = NET.num(p.pnh, 0), ne = NET.num(p.pne, 0), hh = NET.num(p.phh, 0);
    var nt = NET.num(p.nt, 0), ns = NET.num(p.ns, 0), nte = NET.num(p.ne, 0);
    var isNight = nh > 0 && (nh > ne ? (hr >= nh || hr < ne) : (hr >= nh && hr < ne));
    var isNt = ns > 0 && (ns > nte ? (hr >= ns || hr < nte) : (hr >= ns && hr < nte));
    if (isNt && nt > 0) return {v: nt, lab: "夜泊", u: "/晚"};   // 商場夜泊 = 全晚總額
    if (isNight && hh > 0) return {v: hh, lab: "夜泊"};
    if (wk && NET.num(p.fw, 0) > 0) return {v: NET.num(p.fw, 0), lab: "六日"};
    return {v: NET.num(p.fh, 0), lab: "時租"};
  }
  function hkT(s){
    var t = Date.parse(s || "");
    if (!t) return "";
    return new Date(t + 8 * 3600000).toISOString().slice(0, 16).replace("T", " ");
  }
  function pkRows2Parks(rows){
    var o = [], i, r, la, lo, tsv;
    for (i = 0; i < (rows || []).length; i++){
      r = rows[i];
      if (!r) continue;
      /* 座標先驗範圍：NaN / 0 / 跑到深圳嘅一律當壞行 */
      la = NET.num(r[3], NaN); lo = NET.num(r[4], NaN);
      if (!NET.hkCoord(la, lo)) continue;
      tsv = NET.ts(r[8]);
      o.push({id:String(r[0] || ""), n:r[1] || "停車場", a:r[2] || "", d:r[6] || "",
        la:la, lo:lo, v:(r[5] === null || r[5] === undefined ? -1 : Math.max(-1, NET.int(r[5], -1))),
        vd:0, h:NET.num(r[7], 0), u:hkT(tsv ? r[8] : ""),
        f:r[10] || "", fh:NET.num(r[11], 0), fw:NET.num(r[12], 0),
        pnh:NET.num(r[13], 0), pne:NET.num(r[14], 0), phh:NET.num(r[15], 0),
        oldp: !!tsv && Date.now() - tsv > 3600000});
    }
    return o;
  }
  /* 領展等營運商收費（tools/refresh_fees.py 產生），用來補出行易冇價嘅場 */
  function applyFees(){
    var fee = PKL.fee; if (!fee) return;
    var arr = ST.parks || [], i, p, e, n = 0;
    for (i = 0; i < arr.length; i++){
      p = arr[i]; e = fee[p.id];
      if (!e) continue;
      var off = (e.s === "越秀" || e.s === "信和");   // 官網價優先蓋過出行易文字
      var hh = NET.num(e.h, 0), wh = NET.num(e.hh, 0), nt = NET.num(e.nt, 0);
      if (e.t && (off || !p.f)){ p.f = e.t; p.fs = e.s || ""; n++; }
      if (hh > 0 && (off || !NET.num(p.fh, 0))){ p.fh = hh; n++; }
      if (!NET.num(p.fw, 0) && NET.num(e.w, 0) > 0){ p.fw = NET.num(e.w, 0); n++; }
      if (wh > 0 && (off || !NET.num(p.phh, 0))){
        p.phh = wh; p.pnh = NET.num(e.nh, 0); p.pne = NET.num(e.ne, 0); n++;
      }
      if (nt > 0 && !NET.num(p.nt, 0)){ p.nt = nt; p.ns = NET.num(e.ns, 0); p.ne = NET.num(e.ne, 0); n++; }
    }
    if (n) drawParks();
  }
  function loadFees(force){
    return NET.request("fees", "data/park_fees.json", {type:"json", timeout:15000, ttl:1800000, force:!!force})
      .then(function(j){ PKL.fee = (j && j.fees) || {}; applyFees(); })
      .catch(function(){});
  }
  function pkRetry(){
    /* Worker 連唔到又一個場都未有 → 才落靜態 parking.json（正常情況唔會抓） */
    if (!ST.parks || !ST.parks.length) parksFallback();
    if (PKL.t) return;
    /* 只補 3 次（20/40/80 秒）就交返 2 分鐘輪詢，唔會長期每 20 秒打一次 */
    if (PKL.retry >= 3) return;
    PKL.retry = (PKL.retry || 0) + 1;
    PKL.t = setTimeout(function(){ PKL.t = null; pkLive(); }, 20000 * PKL.retry);
  }
  function pkLive(force){
    if (!PUSH.api) return Promise.resolve(false);
    if (PKL.busy) return Promise.resolve(null);
    PKL.busy = true;
    /* 8 秒 timeout（NET 層）；ttl 25 秒內重用結果；stamp=at 擋走舊一輪 */
    return NET.request("parks", PUSH.api + "/parks" + (force ? "?t=" + Date.now() : ""),
        {type:"json", timeout:12000, force:!!force, ttl:25000, stamp:"at"}).then(function(d){
      PKL.busy = false;
      if (!d || !d.rows || !d.rows.length) { pkRetry(); return false; }
      var tsv = NET.ts(d.at);
      if (tsv && PKL.ts && tsv < PKL.ts) return false;   /* 遲到舊數據，唔蓋新 */
      if (tsv) PKL.ts = tsv;
      if (PKL.t) { clearTimeout(PKL.t); PKL.t = null; }
      ST.parks = pkRows2Parks(d.rows); PKL.at = d.at || Date.now(); PKL.n = ST.parks.length; PKL.retry = 0;
      /* 用戶回報收費（KV）蓋上 */
      var uf = d.uf || {}, iu;
      for (iu = 0; iu < ST.parks.length; iu++){
        var u = uf[ST.parks[iu].id];
        if (u && u.h){ ST.parks[iu].uh = u.h; ST.parks[iu].ut = u.at || ""; }
      }
      /* 出行易無讀數嘅場，用返運輸署靜態快照（標記較舊，唔扮即時） */
      var snap = {}, i0, sp = ST.parksStatic || [];
      for (i0 = 0; i0 < sp.length; i0++) snap[sp[i0].id] = sp[i0];
      for (i0 = 0; i0 < ST.parks.length; i0++) {
        var q = ST.parks[i0];
        if (q.v >= 0 || !snap[q.id] || snap[q.id].v < 0) continue;
        q.v = snap[q.id].v; q.u = ST.pm.generated || ST.pm.last_update || ""; q.oldp = 1; q.snap = 1;
      }
      snapFill();
      drawParks();
      CF.pc = {};
      applyFees();
      if (document.getElementById("p-cafe") && document.getElementById("p-cafe").classList.contains("on")) renderCafes();
      var total = 0, open = 0, i, p;
      for (i = 0; i < ST.parks.length; i++){ p = ST.parks[i]; if (NET.num(p.v, 0) > 0){ total += NET.num(p.v, 0); open++; } }
      var sv = document.getElementById("s-vac"), so = document.getElementById("s-open"),
          stt = document.getElementById("s-time"), tb = document.getElementById("tg-parks");
      if (sv) sv.textContent = num(total);
      if (so) so.textContent = open + " / " + ST.parks.length;
      if (stt) stt.textContent = new Date(PKL.at).toLocaleTimeString("zh-HK", {hour12:false});
      if (tb) tb.textContent = "停車場 " + ST.parks.length.toLocaleString();
      return true;
    }).catch(function(){ PKL.busy = false; pkRetry(); return false; });
  }

  /* 手動更新：一次過重拉出行易停車場 + 運輸署咪錶（地圖左上 ↻） */
  var MNR = {busy: false};
  function liveOnce(){
    return new Promise(function(res){
      if (LIVE.busy) { LIVE.cbs.push(res); return; }
      livePull(function(ok){ res(ok); }, true);
    });
  }
  function manualRefresh(btn){
    if (MNR.busy) return;
    MNR.busy = true;
    if (btn) { btn.classList.add("spin"); btn.disabled = true; }
    var done = function(okp, okm){
      MNR.busy = false;
      if (btn) { btn.classList.remove("spin"); btn.disabled = false; }
      var t = new Date().toLocaleTimeString("zh-HK", {hour12: false});
      if (okp !== false && okm !== false) {
        toast("已更新 " + t + " · 停車場 " + num((ST.parks ? ST.parks.length : 0)) + " 個 · 空置咪錶 " + num((ST.live && ST.live.vacant) || 0) + " 個");
      } else if (okm !== false) {
        /* 出行易／Worker 連唔到都唔算全失敗：咪錶已經直連拉到，停車場照用返快照 */
        toast("咪錶已更新 " + t + " · 停車場即時資料連唔到，照用快照 " + num((ST.parks ? ST.parks.length : 0)) + " 個");
      } else if (okp !== false) {
        toast("停車場已更新 · 咪錶直連運輸署失敗，稍後自動再試");
      } else {
        toast("更新失敗，請檢查網絡後再試");
      }
    };
    var fin = false;
    Promise.all([pkLive(true), liveOnce()]).then(function(r){
      if (fin) return; fin = true; done(r[0], r[1]);
    }).catch(function(){ if (!fin) { fin = true; done(false, false); } });
    setTimeout(function(){ if (!fin) { fin = true; done(); } }, 25000);
  }
  function addRefreshCtrl(map){
    var b = document.createElement("button");
    b.type = "button"; b.id = "pk-rf"; b.className = "pk-rf";
    b.setAttribute("aria-label", "立即更新資料");
    b.textContent = "↻";
    b.addEventListener("click", function(){ manualRefresh(b); });
    var c = {
      onAdd: function(){
        var d = document.createElement("div");
        d.className = "maplibregl-ctrl maplibregl-ctrl-group";
        d.appendChild(b);
        return d;
      },
      onRemove: function(){ if (b.parentNode) b.parentNode.removeChild(b); }
    };
    map.addControl(c, "top-left");
  }

  /* ---------- data ---------- */
  var LD = {districts:false, seq:0, live:false, amb:false, worker:false};
  /* 由「現有 ST 狀態」重算 UI，唔依賴今次拉到幾多個檔 — 任何一個先到都可以即刻出畫面 */
  function applyStatics(){
    var pm = ST.pm || {}, mm = ST.mm || {};
    var mb = document.getElementById("open-meter");
    if (mb && ST.meters.length) mb.textContent = "咪錶 " + ST.meters.length.toLocaleString();
    var mdist = document.getElementById("mt-dist");
    if (mdist && !LD.districts) {
      var ds = {}, i2;
      for (i2 = 0; i2 < ST.meters.length; i2++) { var dd = ST.meters[i2][5]; if (dd) ds[dd] = 1; }
      if (Object.keys(ds).length) {
        LD.districts = true;
        Object.keys(ds).sort().forEach(function(d){
          var o = document.createElement("option"); o.value = d; o.textContent = d; mdist.appendChild(o);
        });
      }
    }
    var total = 0, open = 0;
    (ST.parks || []).forEach(function(p){ var vv = NET.num(p.v, 0); if (vv > 0) { total += vv; open++; } });
    var sv = document.getElementById("s-vac"), so = document.getElementById("s-open"),
        sm = document.getElementById("s-meter"), st = document.getElementById("s-time");
    if (sv) sv.textContent = num(total);
    if (so) so.textContent = open + " / " + (ST.parks || []).length;
    if (sm) sm.textContent = num(mm.vacant || 0);
    if (st && (pm.last_update || pm.generated)) st.textContent = pm.last_update || pm.generated;
    hudMeter();
    /* 各自只做一次：咪錶即時、背景補拉、Worker 停車場、收費、輪詢 */
    if (!LD.live && ST.meters.length) { LD.live = true; wtCheck(ST.meters); livePull(null, true); }
    if (!LD.amb) { LD.amb = true; ambLoop(); }
    if (!LD.worker) {
      LD.worker = true;
      pkLive();
      loadFees();
      if (!PKL.timer) {
        PKL.timer = 1;   /* 標記：統一輪詢已啟動 */
        NET.poll("parksPoll", function(){
          if (!TG.parks) return;
          return pkLive();
        }, {gap: 120000, min: 60000, max: 300000, visible: true, first: 120000});
      }
    }
    if (document.getElementById("p-meter") && document.getElementById("p-meter").classList.contains("on")) renderMeters();
    var cf = ST.cafes || [], tr = ST.trails || [];
    var sel = document.getElementById("cf-dist");
    if (sel && sel.options.length < 2) {
      var districts = {};
      cf.forEach(function(c){ if (c.d) districts[c.d] = (districts[c.d]||0)+1; });
      Object.keys(districts).sort().forEach(function(d){
        var o = document.createElement("option");
        o.value = d; o.textContent = d + " (" + districts[d] + ")";
        sel.appendChild(o);
      });
    }
    var cfSub = document.getElementById("cf-sub"), oc = document.getElementById("open-cafe");
    if (cfSub && cf.length) cfSub.textContent = cf.length + " 間咖啡店 · 只列事實欄位 · 不含照片、標誌與原文節錄";
    if (oc && cf.length) oc.textContent = "Cafe " + cf.length;
    var km = 0; tr.forEach(function(t){ km += NET.num(t.len, 0); });
    var tn = document.getElementById("tr-n"); if (tn) tn.textContent = tr.length;
    var tsub = document.getElementById("tr-sub");
    if (tsub && tr.length) tsub.textContent = "漁護署官方圖層 · " + tr.length + " 段 · "
      + num((ST.posts || []).length) + " 支標距柱 · " + Math.round(km) + " km";
    var ot = document.getElementById("open-trail"); if (ot && tr.length) ot.textContent = "山徑 " + tr.length;
    if (ST.map && ST.parks.length) syncLayers(ST.map);
    renderLevels(); renderTrails(); renderCafes();
  }
  /* 逐項到逐項畫：停車場一到就上畫面，唔等 20 萬條咪錶 */
  var applyStaticsSoon = NET.throttle(applyStatics, 120);

  /* meters.json 字典化（街道／地區只寫一次）→ 展開返舊格式，下游全部照舊用 */
  function mxExp(sp, st, di){
    var out = new Array(sp.length), i, s;
    for (i = 0; i < sp.length; i++){
      s = sp[i];
      out[i] = [s[0], s[1], s[2], s[3], st[s[4]] || "", di[s[5]] || "", "A"];
    }
    return out;
  }

  /* 出行易無讀數嘅場用運輸署快照補（park_snap.json 得 ~4 KB，唔使為此拉 60 KB parking.json） */
  function snapFill(){
    var sv = ST.snapV || {}, tt = ST.snapAt || "", arr = ST.parks || [], i, n = 0;
    for (i = 0; i < arr.length; i++){
      var q = arr[i];
      if (NET.num(q.v, 0) >= 0) continue;
      var v = sv[q.id];
      if (v == null || v < 0) continue;
      q.v = v; q.u = tt; q.oldp = 1; q.snap = 1; n++;
    }
    return n;
  }
  /* 靜態快照：只喺 Worker 拉唔到嘅時候才下載（正常情況完全唔抓） */
  var PKS = {busy: false, done: false};
  function parksFallback(){
    if (PKS.busy || PKS.done) return Promise.resolve(false);
    PKS.busy = true;
    return NET.request("parking", "data/parking.json?t=" + Date.now(),
        {type:"json", timeout:15000, ttl:240000}).then(function(d){
      PKS.busy = false;
      if (!d) return false;
      PKS.done = true;
      ST.parks = d.parks || [];
      ST.parksStatic = d.parks || [];
      ST.pm = d;
      var i2, arr = ST.parks;
      for (i2 = 0; i2 < arr.length; i2++) if (NET.num(arr[i2].v, 0) >= 0) { arr[i2].snap = 1; arr[i2].u = d.last_update || ""; }
      drawParks(); CF.pc = {}; applyStaticsSoon();
      return true;
    }).catch(function(){ PKS.busy = false; return false; });
  }

  function loadData(){
    var bust = "?t=" + Date.now();
    /* 靜態檔（cafes／trails／facilities／park_type）用「每小時一個網址」+ 正常 HTTP 快取：
       可以走 304，唔使每次開站／每 5 分鐘輪詢都落 189 KB。 */
    var sbust = "?h=" + Math.floor(Date.now() / 3600000);
    var my = ++LD.seq;
    return NET.batch([
      {key:"meters", url:"data/meters.json"+bust, type:"json", timeout:15000, ttl:240000},
      {key:"snap", url:"data/park_snap.json"+bust, type:"json", timeout:12000, ttl:240000},
      {key:"cafes", url:"data/cafes.json"+sbust, type:"json", timeout:20000, ttl:240000, cache:"default"},
      {key:"trails", url:"data/trails.json"+sbust, type:"json", timeout:15000, ttl:240000, cache:"default"},
      {key:"facilities", url:"data/facilities.json"+sbust, type:"json", timeout:15000, ttl:240000, cache:"default"},
      {key:"parktype", url:"data/park_type.json"+sbust, type:"json", timeout:15000, ttl:1800000, cache:"default"}
    ], {onEach: function(r){
      if (my !== LD.seq) return;            /* 已經有更新一輪，舊結果唔套 */
      var d = r.data;
      if (!d) return;
      if (r.key === "meters"){ ST.meters = mxExp(d.spaces || [], d.st || [], d.di || []); ST.mm = d; }
      else if (r.key === "snap"){ ST.snapV = d.v || {}; ST.snapAt = d.last_update || d.generated || ""; snapFill(); }
      else if (r.key === "cafes"){ ST.cafes = d.cafes || []; ST.cm = d; if (ST.cafes.length) CF.state = "ok"; }
      else if (r.key === "trails"){ ST.trails = d.trails || []; ST.posts = d.posts || []; ST.tm = d; }
      else if (r.key === "facilities"){ ST.fac = d.items || []; ST.fm = d; }
      else if (r.key === "parktype"){ ST.ptype = d.ids || {}; }
      MI.cache = null; CF.pc = {}; CF.mc = {};
      applyStaticsSoon();
    }}).then(function(R){
      /* cafes 一次拉唔到就自動重試一次，唔想成塊咖啡面板靜靜空白 */
      if (R && R.cafes && !R.cafes.ok && !(ST.cafes && ST.cafes.length)) cafeRetryLater();
      return R;
    }).catch(function(){
      document.getElementById("s-time").textContent = "資料載入失敗（請用 http 伺服器開啟）";
      document.getElementById("cf-sub").textContent = "資料載入失敗";
      document.getElementById("tr-sub").textContent = "資料載入失敗";
      CF.state = "fail"; renderCafes();
    });
  }

  /* ---------- routing ---------- */
  function go(h){
    var base = h.split("?")[0];
    if (base === "now") { showTab("tab-now"); return; }
    showTab("tab-map");
    if (base === "cafe") { TG.cafes = true; setBtn("tg-cafes", true); closeSheet("p-trail"); closeSheet("p-meter"); openSheet("p-cafe"); }
    else if (base === "trail" || base === "trails") { TG.trails = true; TG.posts = true; setBtn("tg-trails", true); closeSheet("p-cafe"); closeSheet("p-meter"); openSheet("p-trail"); }
    else if (base === "meter") { TG.meters = true; setBtn("tg-meters", true); closeSheet("p-cafe"); closeSheet("p-trail"); openSheet("p-meter"); if (typeof renderMeters === "function") renderMeters(); }
    else if (base === "park") { TG.parks = true; setBtn("tg-parks", true); closeSheet("p-cafe"); closeSheet("p-trail"); closeSheet("p-meter"); }
    else { closeSheet("p-cafe"); closeSheet("p-trail"); closeSheet("p-meter"); }
    applyToggles();
    try { history.replaceState(null, "", "#" + h); } catch(e){}
  }

  document.addEventListener("DOMContentLoaded", function(){
    wireSearch(); wireCafeUI(); wireTrailUI(); wireMeterUI(); wtLoad();
    var h = (location.hash || "").replace("#", ""), base = h.split("?")[0];
    // 一開 app 一定係地圖，唔會自動彈任何 sheet；只有通知深層連結 #park?mt= 才跟
    go((base === "park" && h.indexOf("mt=") >= 0) ? h : "map");
    if (h.indexOf("?") >= 0) hashJump();
    loadData();
    /* 靜態檔每 5 分鐘重拉，走統一輪詢（隱藏時停、失敗退避） */
    NET.poll("statics", loadData, {gap: 300000, min: 300000, max: 900000, visible: true, first: 300000});
  });

  window.addEventListener("hashchange", function(){
    var h = (location.hash || "").replace("#", ""), base = h.split("?")[0];
    if (["now","map","park","cafe","trail","meter"].indexOf(base) >= 0) go(h);
    hashJump();
  });

  window.__hk = { ST: ST, TG: TG, WT: WT, wtCheck: wtCheck, LIVE: LIVE, livePull: livePull, liveApply: liveApply, parkPopup: parkPopup,
    pkProp: pkProp, NET: NET, health: function(){ return NET.health(); }, fail: function(k){ return NET.failCount(k); } };

  /* 加到主畫面：自己出提示（Chrome 唔一定自動彈），撳 ✕ 就唔再出 */
  var IE = null, INSTALL_OFF = "hk_install_off";
  function standalone(){ return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; }
  function installHint(){
    var sub = document.getElementById("hk-install-sub"), go = document.getElementById("hk-install-go");
    if (!sub || !go) return;
    if (IE) { sub.textContent = "一撳即開，唔使下載"; go.hidden = false; return; }
    go.hidden = true;
    sub.textContent = /iphone|ipad|ipod/i.test(navigator.userAgent)
      ? "撳下面分享 ⤴ 再揀「加入主畫面」" : "瀏覽器選單 →「安裝應用程式」";
  }
  function placeInstall(){
    var el = document.getElementById("hk-install");
    if (!el || el.hidden) return;
    var t = document.querySelector(".pk-tools"), b = 118;
    if (t) {
      var r = t.getBoundingClientRect();
      if (r.height && r.top > 0) b = window.innerHeight - r.top + 8;
    }
    el.style.bottom = Math.round(b) + "px";
  }
  function showInstall(){
    var el = document.getElementById("hk-install");
    if (!el || standalone()) return;
    var off = 0;
    try { off = parseInt(localStorage.getItem(INSTALL_OFF) || "0", 10); } catch(e){}
    if (off && Date.now() - off < 14 * 864e5) return;   // 撳過 ✕ 就 14 日唔再煩
    installHint(); el.hidden = false; placeInstall();
  }
  window.addEventListener("resize", placeInstall);
  window.addEventListener("orientationchange", function(){ setTimeout(placeInstall, 250); });
  window.addEventListener("beforeinstallprompt", function(e){
    e.preventDefault(); IE = e; installHint(); showInstall();
  });
  window.addEventListener("appinstalled", function(){
    var el = document.getElementById("hk-install"); if (el) el.hidden = true;
    try { localStorage.setItem(INSTALL_OFF, String(Date.now())); } catch(e){}
  });
  document.addEventListener("DOMContentLoaded", function(){
    setTimeout(showInstall, 1200);
    var x = document.getElementById("hk-install-x"), go = document.getElementById("hk-install-go");
    if (x) x.addEventListener("click", function(){
      document.getElementById("hk-install").hidden = true;
      try { localStorage.setItem(INSTALL_OFF, String(Date.now())); } catch(e){}
    });
    if (go) go.addEventListener("click", function(){
      if (!IE) { installHint(); return; }
      IE.prompt();
      IE.userChoice.then(function(r){
        if (r && r.outcome === "accepted") { document.getElementById("hk-install").hidden = true; }
        IE = null; installHint();
      });
    });
  });
  /* 加到主畫面：SW 只為安裝資格，不快取任何嘢 */
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").then(function(){ pushInit(); }).catch(function(){ pushLabel(); });
  } else {
    pushLabel();
  }
})();


