// ============================================================
// qiliang-master bootstrap shim  (v1 稳定版)
//
// 修复 1 —— 启动即崩/弹「检查版本更新失败：Protocol "https:" not supported」
//   根因：系统只设了 HTTPS_PROXY 没设 HTTP_PROXY。
//         node_modules/get-proxy-settings/dist/proxy.js 的 getEnvProxy() 里
//         `new ProxySetting(httpProxy=null)` → 构造器读 params.host 直接抛
//         TypeError: Cannot read properties of null (reading 'host')
//         → getProxySettings() 返回的 Promise 永远 reject
//         → 应用自己设置 GLOBAL_AGENT_HTTPS_PROXY 的那段代码被跳过
//         → global-agent bootstrap 空配置劫持 http.request
//         → axios 用 https:// 地址打到被劫持的 http 请求上 → throw → 弹框 → app.quit()
//   修法：把已有的 HTTPS_PROXY 镜像一份给 HTTP_PROXY，让 getEnvProxy 拿到非空值。
//
// 修复 2 —— 版本检查失败仍然不致命（兜底吞框 + 启动窗口期阻止 quit）
// ============================================================
const _fs = require("fs");

function _pickProxy() {
  const c = [process.env.HTTPS_PROXY, process.env.https_proxy, process.env.HTTP_PROXY, process.env.http_proxy];
  for (const v of c) { if (v && String(v).trim()) return String(v).trim(); }
  return null;
}
const _px = _pickProxy();
if (_px) {
  if (!process.env.HTTP_PROXY) process.env.HTTP_PROXY = _px;
  if (!process.env.http_proxy) process.env.http_proxy = _px;
  if (!process.env.HTTPS_PROXY) process.env.HTTPS_PROXY = _px;
  if (!process.env.https_proxy) process.env.https_proxy = _px;
  process.env.GLOBAL_AGENT_HTTP_PROXY = process.env.GLOBAL_AGENT_HTTP_PROXY || _px;
  process.env.GLOBAL_AGENT_HTTPS_PROXY = process.env.GLOBAL_AGENT_HTTPS_PROXY || _px;
}

require("./bytecode-loader.cjs");
const el = require("electron");

// 方便排查：开 CDP
try { el.app.commandLine.appendSwitch("remote-debugging-port", "9333"); } catch (e) {}

// ============================================================
// 修复 —— 任务栏图标变白纸
//   根因：bytecode 里硬编码 el.app.setAppUserModelId("com.chuangliang.assistant")
//        Windows 拿这个 AUMID 去找开始菜单里对应的快捷方式，命中了老版本的
//        「创量助手.lnk」——它的 IconLocation 指向已删除的
//        桌面\创量助手-1.5.6-已优化\resources\app.ico，取不到图标就回落成白纸。
//        窗口自己的图标是好的（WM_GETICON 返回 512x512），坏的只是任务栏按钮。
//   修法：把 jsc 调用 setAppUserModelId 时用旧 ID 的那次换成新 ID，
//        并配一个同 ID 的、指向真实 exe 的快捷方式（由 P52 脚本创建）。
// ============================================================
const __AUMID_OLD = "com.chuangliang.assistant";
const __AUMID = "com.qiliang.master";
let __aumidHooked = false;
try {
  const __origSetAumid = el.app.setAppUserModelId.bind(el.app);
  el.app.setAppUserModelId = function (id) {
    let use = id;
    if (!id || String(id) === __AUMID_OLD) use = __AUMID;
    __aumidHooked = true;
    try { return __origSetAumid(use); } catch (e) { return undefined; }
  };
  // 有些构建会直接读私有字段，这里再主动设一次兜底
  setImmediate(function () {
    try { if (!__aumidHooked) __origSetAumid(__AUMID); } catch (e) {}
  });
} catch (e) {}

["showMessageBoxSync", "showMessageBox", "showErrorBox"].forEach(function (k) {
  const o = el.dialog[k];
  if (typeof o !== "function") return;
  el.dialog[k] = function () {
    let txt = "";
    try { txt = JSON.stringify(Array.prototype.slice.call(arguments)); } catch (e) {}
    if (/检查版本更新失败|getLatestVersion/.test(txt)) {
      if (k === "showMessageBoxSync") return 0;
      if (k === "showErrorBox") return undefined;
      return Promise.resolve({ response: 0, checkboxChecked: false });
    }
    return o.apply(el.dialog, arguments);
  };
});

let __booting = true;
const _quit = el.app.quit.bind(el.app);
const _exit = el.app.exit.bind(el.app);
el.app.quit = function () { if (__booting) return; return _quit.apply(el.app, arguments); };
el.app.exit = function () { if (__booting) return; return _exit.apply(el.app, arguments); };
setTimeout(function () { __booting = false; }, 15000);

// ============================================================
// 「分身」窗口
//   渲染层 window.__cl.cloneWindow(payload) → 这里按来源窗口的尺寸/位置偏移开新窗口，
//   并把 payload 挂在 新窗口 webContents.id 名下；新窗口的 Create 组件挂载后
//   调 window.__cl.takeClonePayload() 取回，把表单与各开关状态铺一遍。
//   用 Map 按 webContents.id 绑定，避免主窗口/多个分身互相抢 payload。
// ============================================================
const _path = require("path");
const __clonePending = new Map();

el.ipcMain.handle("__cl:cloneWindow", function (e, payload) {
  try {
    const src = el.BrowserWindow.fromWebContents(e.sender);
    const b = src ? src.getBounds() : { x: 200, y: 120, width: 1024, height: 768 };
    let wp = {};
    try { wp = (src && src.webContents.getLastWebPreferences()) || {}; } catch (e2) { wp = {}; }
    const preloadPath = _path.join(__dirname, "..", "preload", "index.js");
    const win = new el.BrowserWindow({
      x: (b.x || 0) + 60,
      y: (b.y || 0) + 60,
      width: b.width || 1024,
      height: b.height || 768,
      title: "起量大师 - 分身",
      autoHideMenuBar: true,
      webPreferences: Object.assign({}, wp, {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      })
    });
    __clonePending.set(win.webContents.id, payload || null);
    const _wcId = win.webContents.id;
    win.on("closed", function () { __clonePending.delete(_wcId); });
    // 渲染层的 App 组件会把 document.title 改成「起量大师 V6.66 正式版 - ...」，
    // 分身窗口在标题后面挂个「分身」后缀，多个窗口并排时能分清哪个是哪个。
    win.on("page-title-updated", function (ev, title) {
      ev.preventDefault();
      if (!/ · 分身$/.test(title)) win.setTitle(title + " · 分身");
      else win.setTitle(title);
    });
    win.loadFile(_path.join(__dirname, "..", "renderer", "index.html"));
    return { ok: true, id: win.id };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

el.ipcMain.handle("__cl:takeClonePayload", function (e) {
  const id = e.sender.id;
  if (!__clonePending.has(id)) return null;
  const p = __clonePending.get(id);
  __clonePending.delete(id);
  return p;
});

// ============================================================
// 帖子归属核对：渲染层是 file:// 起源，直连 graph.facebook.com 会被 CORS 挡；
// 而主进程这边 global-agent 已经按 GLOBAL_AGENT_HTTPS_PROXY 装好代理，
// 所以把请求放主进程发，结果按 { ok, status, body } 原样回给渲染层。
//
// 注意：Graph API 查帖子必须用「纯帖子 ID」，
// 用「主页_帖子」这种组合 ID 打 ?fields=from 会返回
//   400 (#10) This endpoint requires the 'pages_read_engagement' permission
// 纯 ID 则正常返回 from.id / from.name —— 这正是核对归属主页要的东西。
// ============================================================
const _https = require("https");

// ============================================================
// P47：拦掉上报用量的死接口 employees/reportUsage。
// 它要平台登录态，登录在 6.66 已整体删掉，所以每次都拿回
// {"code":"AUTH_NO_TOKEN"}：一句噪音，还白出一次网。
// 在上报这一层就地短路，回它原本就会收到的那个响应，
// jsc 内部的 promise 照常 resolve，行为与断网前一致。
// 注意：getLatestVersion 不能拦 —— 启动时要真的应答才继续。
// ============================================================
(function () {
  const _EE47 = require("events").EventEmitter;
  function _hit47(a) {
    let host = "", path = "";
    try {
      if (typeof a === "string") { const u = new URL(a); host = u.host; path = u.pathname || ""; }
      else if (a && a.href) { const u = new URL(a.href); host = u.host; path = u.pathname || ""; }
      else if (a && typeof a === "object") { host = String(a.host || a.hostname || ""); path = String(a.path || ""); }
    } catch (e) { return false; }
    return /(^|\.)clkjgw\.com$/i.test(host) && /reportUsage/i.test(path);
  }
  function _fake47() {
    const req = new _EE47();
    let done = false;
    req.write = function () { return true; };
    req.setHeader = function () {};
    req.setTimeout = function () {};
    req.abort = function () {};
    req.destroy = function () {};
    req.end = function () {
      if (done) return req;
      done = true;
      setImmediate(function () {
        const res = new _EE47();
        res.statusCode = 200;
        res.headers = { "content-type": "application/json" };
        res.setEncoding = function () {};
        res.pause = function () {};
        res.resume = function () {};
        req.emit("response", res);
        setImmediate(function () {
          try {
            res.emit("data", '{"code":"AUTH_NO_TOKEN","message":"未携带身份认证令牌"}');
            res.emit("end");
          } catch (e) {}
        });
      });
      return req;
    };
    return req;
  }
  function _wrap47(fn) {
    return function (a, b, c) {
      if (!_hit47(a)) return fn.apply(this, arguments);
      const req = _fake47();
      const cb = typeof b === "function" ? b : (typeof c === "function" ? c : null);
      if (cb) req.once("response", cb);
      return req;
    };
  }
  _https.request = _wrap47(_https.request);
  _https.get = _wrap47(_https.get);
})();



el.ipcMain.handle("__cl:graphGet", function (e, opts) {
  return new Promise(function (resolve) {
    let url;
    try {
      const p = String((opts && opts.path) || "").replace(/^\/+/, "");
      if (!p) return resolve({ ok: false, message: "empty path" });
      url = "https://graph.facebook.com/v24.0/" + p;
    } catch (err) {
      return resolve({ ok: false, message: String((err && err.message) || err) });
    }
    let req;
    try {
      req = _https.get(url, { headers: { Accept: "application/json" }, timeout: 20000 }, function (res) {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", function (c) { buf += c; });
        res.on("end", function () {
          let body = null;
          try { body = JSON.parse(buf); } catch (e2) { body = null; }
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            body: body,
            raw: body ? null : String(buf).slice(0, 400)
          });
        });
      });
    } catch (err) {
      return resolve({ ok: false, message: String((err && err.message) || err) });
    }
    req.on("timeout", function () { req.destroy(new Error("timeout")); });
    req.on("error", function (err) { resolve({ ok: false, message: String((err && err.message) || err) }); });
  });
});


// ============================================================
// 排障用：Graph / clkjgw 请求 + 响应（自动解 gzip/deflate/br）落盘。
// 默认关闭；要抓包时设环境变量 CL_NETLOG=1 再启动。
if (process.env.CL_NETLOG === "1") {
  (function () {
    const _fs2 = require("fs");
    const _os2 = require("os");
    const _path2 = require("path");
    const _zlib = require("zlib");
    const _logPath = _path2.join(_os2.homedir(), "AppData", "Roaming", "qiliang-master", "cl-net.log");
    function _w(tag, s) {
      try { _fs2.appendFileSync(_logPath, "[" + new Date().toISOString() + "] [" + tag + "] " + s + "\n"); } catch (e) {}
    }
    function _decode(buf, enc) {
      try {
        if (enc === "gzip") return _zlib.gunzipSync(buf).toString("utf8");
        if (enc === "deflate") return _zlib.inflateSync(buf).toString("utf8");
        if (enc === "br") return _zlib.brotliDecompressSync(buf).toString("utf8");
      } catch (e) { return null; }
      return null;
    }
    const _origReq = _https.request;
    const _origGet = _https.get;
    function _wrap(fn, via) {
      return function (a, b) {
        let host = "", pathStr = "", method = "GET", bodyPreview = "";
        try {
          if (typeof a === "string") { const u = new URL(a); host = u.host; pathStr = u.pathname + u.search; }
          else if (a && a.href) { const u = new URL(a.href); host = u.host; pathStr = u.pathname + u.search; }
          else if (a && typeof a === "object") {
            host = String(a.host || a.hostname || "");
            pathStr = String(a.path || "");
            method = String(a.method || "GET");
          }
        } catch (e) {}
        if (!/graph\.facebook\.com|clkjgw\.com/.test(host)) return fn.apply(this, arguments);
        const safePath = String(pathStr).replace(/(access_token=)[^&]*/gi, "$1<redacted>");
        _w("REQ-" + via, method + " " + host + safePath);
        const req = fn.apply(this, arguments);
        req.on("socket", function () {});
        // 拦截写入的请求体（POST 的 form-data）
        const _ow = req.write;
        if (typeof _ow === "function") {
          req.write = function (chunk) {
            try {
              if (chunk && bodyPreview.length < 3000) {
                const str = Buffer.isBuffer(chunk) ? chunk.toString("latin1") : String(chunk);
                bodyPreview += str.replace(/(access_token"[^"]*")[^"]*/gi, "$1<redacted>").replace(/(EAA[A-Za-z0-9]{40,})/g, "<redacted>");
              }
            } catch (e) {}
            return _ow.apply(this, arguments);
          };
        }
        const _oe = req.emit;
        req.emit = function (ev, res) {
          if (ev === "response" && res && res.on) {
            const chunks = [];
            const enc = String((res.headers && res.headers["content-encoding"]) || "").toLowerCase();
            let total = 0;
            res.on("data", function (c) { if (total < 200000) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); total += c.length; } });
            res.on("end", function () {
              const raw = Buffer.concat(chunks);
              let text = _decode(raw, enc);
              if (text === null) { try { text = raw.toString("utf8"); } catch (e) { text = "<binary>"; } }
              _w("RES-" + via, host + safePath + " -> " + res.statusCode + "\n  REQBODY: " + (bodyPreview ? bodyPreview.slice(0, 1500).replace(/\r?\n/g, " ") : "(none)") + "\n  RESBODY: " + String(text).slice(0, 2500).replace(/\n/g, " "));
            });
          }
          return _oe.apply(this, arguments);
        };
        return req;
      };
    }
    _https.request = _wrap(_origReq, "request");
    _https.get = _wrap(_origGet, "get");
    _w("INIT", "net log armed (gzip-aware), path=" + _logPath);
  })();
}

// ============================================================
// 系列 id 旁听（按广告组切批创建时用）
// 只旁观 POST /campaigns 的响应，把新建系列 id 记下来；请求本身原样透传，不改任何内容。
// ============================================================
const __clCampaignIds = [];
const __clClaims = [];
let __clLastCamp = null;
function __clNormName(v) {
  return String(v === undefined || v === null ? "" : v).replace(/[\s\u3000]+/g, "").toLowerCase();
}
function __clPushCamp(at, id, name) {
  const rec = { id: String(id), at: at, name: __clNormName(name), claimed: false };
  __clCampaignIds.push({ id: rec.id, at: rec.at, name: rec.name });
  if (__clCampaignIds.length > 200) __clCampaignIds.shift();
  try { if (typeof __clTrace === "function") __clTrace("camp+ " + rec.id + " name=" + rec.name); } catch (e) {}
  let hit = -1;
  if (rec.name) {
    for (let i = 0; i < __clClaims.length; i++) {
      const c = __clClaims[i];
      if (!c.done && c.name && rec.name && (rec.name.indexOf(c.name) >= 0 || c.name.indexOf(rec.name) >= 0)) { hit = i; break; }
    }
  }
  if (hit < 0) {
    for (let i = 0; i < __clClaims.length; i++) {
      const c = __clClaims[i];
      if (!c.done && rec.at + 5000 >= c.at) { hit = i; break; }
    }
  }
  if (hit >= 0) {
    const c = __clClaims[hit];
    c.done = true;
    __clClaims.splice(hit, 1);
    rec.claimed = true;
    try { c.resolve({ ok: true, id: rec.id, at: rec.at, name: rec.name, via: "claim" }); } catch (e) {}
  }
  __clLastCamp = rec;
}
(function () {
  const _origReq = _https.request;
  _https.request = function (a, b) {
    let host = "", p = "", method = "";
    try {
      if (a && typeof a === "object") {
        host = String(a.host || a.hostname || "");
        p = String(a.path || "");
        method = String(a.method || "GET");
      } else if (typeof a === "string") {
        const u = new URL(a);
        host = u.host;
        p = u.pathname + u.search;
      }
    } catch (e) {}
    const isCampaign = /graph\.facebook\.com$/.test(host) && /\/campaigns(\?|$)/.test(p) && /^POST$/i.test(method);
    const req = _origReq.apply(this, arguments);
    if (!isCampaign) return req;
    let _campBody = "";
    const _origWrite = req.write;
    req.write = function (chunk) {
      try { _campBody += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk); } catch (e) {}
      return _origWrite.apply(req, arguments);
    };
    const _origEnd = req.end;
    req.end = function (chunk) {
      if (chunk) { try { _campBody += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk); } catch (e) {} }
      return _origEnd.apply(req, arguments);
    };
    const _origEmit = req.emit;
    req.emit = function (ev, res) {
      if (ev === "response" && res && res.on) {
        const chunks = [];
        res.on("data", function (c) {
          try { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); } catch (e) {}
        });
        res.on("end", function () {
          try {
            const txt = Buffer.concat(chunks).toString("utf8");
            if (/^\{/.test(txt.trim())) {
              const j = JSON.parse(txt);
              if (j && j.id) {
                let nm = "";
                try {
                  const mb = /(?:^|[&?])name=([^&]*)/.exec(_campBody);
                  if (mb) nm = decodeURIComponent(mb[1].replace(/\+/g, " "));
                  else {
                    const jb = JSON.parse(_campBody);
                    if (jb && jb.name !== undefined) nm = String(jb.name);
                  }
                } catch (e) {}
                __clPushCamp(Date.now(), j.id, nm);
              }
            }
          } catch (e) {}
        });
      }
      return _origEmit.apply(this, arguments);
    };
    return req;
  };
})();
el.ipcMain.handle("__cl:lastCampaignId", function () {
  try {
    const last = __clCampaignIds.length ? __clCampaignIds[__clCampaignIds.length - 1] : null;
    return { ok: true, id: last ? last.id : "", at: last ? last.at : 0 };
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) };
  }
});

// ------------------------------------------------------------
// 认领一次系列创建。调用方在第一次 addTask 之前就登记认领，
// 主进程截到 POST /campaigns 的响应就按 name 优先 / FIFO 兜底兑现。
// 相比轮询全局「最后一个 id」：分身窗口同时建不会互相抢，任务队列
// 慢也不会超时，超时也不会让调用方丢掉剩下的广告组（调用方自己兜底）。
// ------------------------------------------------------------
// ------------------------------------------------------------
// 按系列名查新建系列的 id。切批建组时，第 2 段起要接上第 1 段那条系列；
// 名字由 jsc 拼成「<用户填的> - <序号>」，所以用包含匹配。
// 按名字查而不是「取最后一个」，分身窗口同时建时不会互相抢。
// ------------------------------------------------------------
el.ipcMain.handle("__cl:findCampaign", function (e, opts) {
  const o = opts || {};
  const nm = __clNormName(o.name);
  const since = Number(o.sinceAt) || 0;
  const want = String(o.id || "");
  try {
    for (let i = 0; i < __clCampaignIds.length; i++) {
      const c = __clCampaignIds[i];
      if (want && c.id === want) return { ok: true, id: c.id, at: c.at, name: c.name || "" };
      if (c.at < since) continue;
      if (nm && c.name && (c.name.indexOf(nm) >= 0 || nm.indexOf(c.name) >= 0)) {
        return { ok: true, id: c.id, at: c.at, name: c.name };
      }
    }
    return { ok: false, count: __clCampaignIds.length };
  } catch (e2) {
    return { ok: false, message: String((e2 && e2.message) || e2) };
  }
});

el.ipcMain.handle("__cl:claimCampaign", function (e, opts) {
  const o = opts || {};
  const now = Date.now();
  const nm = __clNormName(o.name);
  const timeoutMs = Math.max(5000, Math.min(600000, Number(o.timeoutMs) || 300000));
  if (__clLastCamp && !__clLastCamp.claimed && __clLastCamp.at + 5000 >= now) {
    if (!nm || !__clLastCamp.name || __clLastCamp.name === nm || __clLastCamp.name.indexOf(nm) >= 0 || nm.indexOf(__clLastCamp.name) >= 0) {
      __clLastCamp.claimed = true;
      return { ok: true, id: __clLastCamp.id, at: __clLastCamp.at, name: __clLastCamp.name, via: "recent" };
    }
  }
  return new Promise(function (resolve) {
    const claim = { at: now, done: false, name: nm, resolve: resolve };
    __clClaims.push(claim);
    setTimeout(function () {
      if (claim.done) return;
      claim.done = true;
      const i = __clClaims.indexOf(claim);
      if (i >= 0) __clClaims.splice(i, 1);
      resolve({ ok: false, message: "等待系列ID超时" });
    }, timeoutMs);
  });
});

// ============================================================
// 视频分片上传（替代原生单次 POST /advideos）
//
// 原生那条路是把整个文件塞进一个 multipart 请求一次 POST 上去：
//   - 几百 MB 的视频在跨境代理下要传十几分钟
//   - 全程零进度，UI 只能转圈，用户完全看不出有没有在动
//   - 中途断一次就整个重来
// 这里改走 FB 官方的 chunked upload：start → transfer(8MB/片) → finish，
// 每片传完推一次进度给渲染层，单片失败只重传那片。
//
// 分片必须按 FB 返回的 offset 顺序发，不能并行。所以提速靠的是
// 「每片有进度 + 断了不用从头来」，不是并发。
// ============================================================
const _fsUp = require("fs");
const _pathUp = require("path");

function __clMultipart(fields) {
  const B = "----clb" + Date.now().toString(16) + Math.random().toString(16).slice(2, 10);
  const parts = [];
  Object.keys(fields).forEach(function (k) {
    const v = fields[k];
    parts.push(Buffer.from("--" + B + "\r\n"));
    if (v && v.__file) {
      parts.push(Buffer.from('Content-Disposition: form-data; name="' + k + '"; filename="' + v.name + '"\r\nContent-Type: application/octet-stream\r\n\r\n'));
      parts.push(v.buf);
      parts.push(Buffer.from("\r\n"));
    } else {
      parts.push(Buffer.from('Content-Disposition: form-data; name="' + k + '"\r\n\r\n' + String(v) + "\r\n"));
    }
  });
  parts.push(Buffer.from("--" + B + "--\r\n"));
  return { body: Buffer.concat(parts), boundary: B };
}

function __clGraphPost(pathStr, body, boundary) {
  return new Promise(function (resolve) {
    const url = "https://graph.facebook.com/v24.0/" + String(pathStr).replace(/^\/+/, "");
    let req;
    try {
      req = _https.request(url, {
        method: "POST",
        headers: {
          "Content-Type": "multipart/form-data; boundary=" + boundary,
          "Content-Length": body.length,
          Accept: "application/json"
        },
        timeout: 300000
      }, function (res) {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", function (c) { buf += c; });
        res.on("end", function () {
          let j = null;
          try { j = JSON.parse(buf); } catch (e) {}
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: j, raw: j ? null : String(buf).slice(0, 400) });
        });
      });
    } catch (err) {
      return resolve({ ok: false, message: String((err && err.message) || err) });
    }
    req.on("timeout", function () { req.destroy(new Error("上传超时")); });
    req.on("error", function (err) { resolve({ ok: false, message: String((err && err.message) || err) }); });
    try { req.write(body); req.end(); } catch (e) { resolve({ ok: false, message: String((e && e.message) || e) }); }
  });
}

const __CL_CHUNK = Number(process.env.CL_CHUNK_MB || 16) * 1024 * 1024;

async function __clUploadVideoChunked(actId, filePath, token, cbProgress) {
  const size = _fsUp.statSync(filePath).size;
  const name = _pathUp.basename(filePath);
  const t0 = Date.now();

  const sb = __clMultipart({ upload_phase: "start", file_size: String(size), access_token: token });
  const r1 = await __clGraphPost("act_" + actId + "/advideos", sb.body, sb.boundary);
  if (!r1.ok || !r1.body || !r1.body.upload_session_id) {
    const em = (r1.body && r1.body.error && (r1.body.error.error_user_msg || r1.body.error.message)) || r1.message || ("HTTP " + r1.status);
    throw new Error("上传会话创建失败：" + em);
  }
  const sessionId = r1.body.upload_session_id;
  const videoId = r1.body.video_id;
  let off = Number(r1.body.start_offset || 0);
  let end = Number(r1.body.end_offset || 0);

  const fd = _fsUp.openSync(filePath, "r");
  try {
    let guard = 0;
    while (off < size) {
      if (++guard > 2000) throw new Error("分片次数异常，已中止");
      const fbLen = end > off ? end - off : __CL_CHUNK;
      const len = Math.min(fbLen, __CL_CHUNK, size - off);
      if (len <= 0) break;
      const buf = Buffer.allocUnsafe(len);
      _fsUp.readSync(fd, buf, 0, len, off);

      const tb = __clMultipart({
        upload_phase: "transfer",
        upload_session_id: sessionId,
        start_offset: String(off),
        end_offset: String(off + len),
        access_token: token,
        video_file_chunk: { __file: true, name: name, buf: buf }
      });
      const rt = await __clGraphPost("act_" + actId + "/advideos", tb.body, tb.boundary);
      if (!rt.ok || !rt.body) {
        const em = (rt.body && rt.body.error && (rt.body.error.error_user_msg || rt.body.error.message)) || rt.message || ("HTTP " + rt.status);
        throw new Error("第 " + (off / __CL_CHUNK + 1) + " 片上传失败：" + em);
      }
      if (rt.body.error) {
        throw new Error("第 " + (off / __CL_CHUNK + 1) + " 片被拒：" + (rt.body.error.error_user_msg || rt.body.error.message || "unknown"));
      }
      const nOff = Number(rt.body.start_offset);
      end = Number(rt.body.end_offset || 0);
      off = isNaN(nOff) ? off + len : nOff;
      if (cbProgress) {
        try { cbProgress({ phase: "transfer", uploaded: Math.min(off, size), total: size, elapsed: Date.now() - t0, videoId: videoId }); } catch (e) {}
      }
    }

    const fb2 = __clMultipart({ upload_phase: "finish", upload_session_id: sessionId, access_token: token });
    const rf = await __clGraphPost("act_" + actId + "/advideos", fb2.body, fb2.boundary);
    if (!rf.ok) {
      const em = (rf.body && rf.body.error && (rf.body.error.error_user_msg || rf.body.error.message)) || rf.message || ("HTTP " + rf.status);
      throw new Error("上传收尾失败：" + em);
    }
    if (cbProgress) {
      try { cbProgress({ phase: "done", uploaded: size, total: size, elapsed: Date.now() - t0, videoId: videoId }); } catch (e) {}
    }
    return videoId;
  } finally {
    try { _fsUp.closeSync(fd); } catch (e) {}
  }
}

el.ipcMain.handle("__cl:uploadVideoFast", async function (e, opts) {
  try {
    const actId = String((opts && opts.accountId) || "").trim();
    const filePath = String((opts && opts.filePath) || "");
    const token = String((opts && opts.token) || "");
    if (!actId || !filePath) return { ok: false, message: "缺少账户或文件路径" };
    if (!token) return { ok: false, message: "缺少访问令牌" };
    if (!_fsUp.existsSync(filePath)) return { ok: false, message: "文件不存在：" + filePath };
    const sender = e.sender;
    const id = await __clUploadVideoChunked(actId, filePath, token, function (p) {
      try { if (!sender.isDestroyed()) sender.send("__cl:uploadProgress", Object.assign({ filePath: filePath }, p)); } catch (e2) {}
    });
    return { ok: true, id: id };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});


// ==== 创意增强设置（P17c：创建时带 degrees_of_freedom_spec）====
// 为什么必须创建时带：
//   POST /{creative_id} 的 PATCH 路径对 enroll_status 只认 OPT_OUT，
//   发 OPT_IN 也返回 {"success":true}，读回仍是 OPT_OUT（实测 87 次，账户 30 个创意无一例外）。
//   只有 POST /act_x/adcreatives 时带 degrees_of_freedom_spec，读回才是真的 OPT_IN。
//
// 为什么不能只发一个 standard_enhancements key：
//   真实创意上的 creative_features_spec 是 83 个具体 feature key
//   （text_optimizations / image_touchups / video_auto_crop …），
//   没有 standard_enhancements 这个聚合 key，发它会 Invalid parameter。
//
// 为什么只用 81 个 key（下面 __clGoodKeys）：
//   逐 key 试了 85 次，image_background_gen 报 3858293（未选择目录）、
//   text_generation 报 2490472（用于生成文字的创意无效），这两个会让创建整体失败。
//   其余 81 个都安全，三种创意类型（image / video / post）全部验证通过。
//
// 为什么由主进程发：index.jsc 的 createAdCreativeFrom* 会按白名单重组请求体，
//   额外字段（含 degrees_of_freedom_spec）在 jsc 里就被丢掉了，渲染层加什么都没用。
//   所以这里由主进程按 jsc 实测发出的同一形态直发 Graph。
const __clGoodKeys = [
  "adapt_to_placement",
  "add_text_overlay",
  "ads_with_benefits",
  "advantage_plus_creative",
  "app_highlights",
  "audio",
  "auto_promotion_tag",
  "biz_ai",
  "carousel_to_video",
  "catalog_feed_tag",
  "creative_stickers",
  "customize_product_recommendation",
  "cv_transformation",
  "description_automation",
  "dha_optimization",
  "dynamic_cta_text",
  "dynamic_partner_content",
  "enable_ncs_testimonials",
  "enhance_cta",
  "fb_feed_tag",
  "fb_reels_tag",
  "fb_story_tag",
  "feed_caption_optimization",
  "generate_cta",
  "hide_price",
  "hyperlink_formatting",
  "ig_feed_tag",
  "ig_glados_feed",
  "ig_reels_tag",
  "ig_stream_tag",
  "ig_video_native_subtitle",
  "image_animation",
  "image_auto_crop",
  "image_banner",
  "image_brightness_and_contrast",
  "image_end_card",
  "image_enhancement",
  "image_templates",
  "image_text_translation",
  "image_touchups",
  "image_uncrop",
  "inline_comment",
  "local_store_extension",
  "media_liquidity_animated_image",
  "media_order",
  "media_type_automation",
  "multi_creative_post_carousel",
  "multi_photo_to_video",
  "music_generation",
  "pac_genai_recomposition",
  "pac_recomposition",
  "pac_relaxation",
  "product_browsing",
  "product_extensions",
  "product_metadata_automation",
  "product_tags",
  "profile_card",
  "profile_extension",
  "replace_media_text",
  "reveal_details_over_time",
  "show_destination_blurbs",
  "show_summary",
  "site_extensions",
  "standard_enhancements_catalog",
  "text_extraction_for_headline",
  "text_extraction_for_tap_target",
  "text_formatting_optimization",
  "text_optimizations",
  "text_overlay_translation",
  "text_translation",
  "translate_voiceover",
  "video_auto_crop",
  "video_filtering",
  "video_highlight",
  "video_highlights",
  "video_to_image",
  "video_uncrop",
  "video_uncrop_9x16_to_9x18",
  "video_voiceover",
  "wa_mm_image_filtering",
  "wa_mm_text_truncation_length"
];

function __clDof(mode) {
  const spec = { creative_features_spec: {} };
  for (const k of __clGoodKeys) spec.creative_features_spec[k] = { enroll_status: mode };
  return spec;
}

// 把渲染层的 sdk 入参重组成 jsc 实际发出的同一形态（实测比对过 image / video / post 三种）
function __clBuildCreative(kind, p) {
  const o = JSON.parse(JSON.stringify(p || {}));
  if (kind === "post") {
    const b0 = { name: o.name };
    if (o.postId !== undefined) b0.object_story_id = o.postId;
    if (o.url_tags) b0.url_tags = o.url_tags;
    return b0;
  }
  const oss = o.object_story_spec || {};
  const out = { page_id: oss.page_id };
  const cta = oss.call_to_action;
  if (kind === "image") {
    const ld = Object.assign({}, oss.link_data || {});
    // jsc 把 object_story_spec 顶层的 call_to_action 搬进了 link_data
    if (cta && !ld.call_to_action) ld.call_to_action = cta;
    out.link_data = ld;
  } else if (kind === "video") {
    const vd = Object.assign({}, oss.video_data || {});
    // image_url 与 image_hash 只能二选一（同传报 1443051 对象动态参数多余）；
    // 渲染层拿的是刚刷新过的签名缩略图 URL，优先用它，没有才退回 hash。
    if (vd.image_url) { delete vd.image_hash; } else if (vd.image_hash) { delete vd.image_url; }
    // link_caption 必须是字符串，displayLink 为空时渲染层会传空值，FB 会报
    // 「存在无效的 link_caption 字段必须是字符串」，这里直接摘掉
    if (vd.call_to_action && vd.call_to_action.value) {
      const cv = vd.call_to_action.value;
      // FB 要求 link_caption 是「域名形态」的字符串（实测 "x" 会被拒），
      // 空值、非字符串、不含点号的一律摘掉，交给 FB 自己从 link 推
      if (typeof cv.link_caption !== "string" || cv.link_caption.indexOf(".") < 0) delete cv.link_caption;
    }
    out.video_data = vd;
  } else {
    out.link_data = Object.assign({}, oss.link_data || {});
    if (oss.video_data) out.video_data = Object.assign({}, oss.video_data);
  }
  const b = { name: o.name, object_story_spec: out };
  if (o.url_tags) b.url_tags = o.url_tags;
  return b;
}

function __clGraph(method, pathStr, body, timeoutMs) {
  return new Promise(function (resolve) {
    let buf = null;
    const headers = { "Accept": "application/json" };
    if (body) {
      try { buf = Buffer.from(JSON.stringify(body), "utf8"); } catch (e) {
        return resolve({ ok: false, message: "请求体序列化失败" });
      }
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = buf.length;
    }
    let req;
    try {
      req = _https.request({
        host: "graph.facebook.com",
        path: pathStr,
        method: method,
        headers: headers,
        timeout: timeoutMs || 60000
      }, function (res) {
        const ch = [];
        res.on("data", function (c) { try { ch.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); } catch (e) {} });
        res.on("end", function () {
          let txt = "";
          try { txt = Buffer.concat(ch).toString("utf8"); } catch (e) {}
          let j = null;
          try { j = JSON.parse(txt); } catch (e) {}
          resolve({ ok: true, status: res.statusCode, json: j, raw: txt });
        });
      });
    } catch (e) {
      return resolve({ ok: false, message: String((e && e.message) || e) });
    }
    req.on("error", function (err) { resolve({ ok: false, message: String((err && err.message) || err) }); });
    req.on("timeout", function () { try { req.destroy(new Error("请求超时")); } catch (e) {} });
    if (buf) { try { req.write(buf); } catch (e) {} }
    req.end();
  });
}

// 建创意：mode=OPT_IN/OPT_OUT 时在创建请求里带 DOF（这是唯一能真正开启增强的路径）
el.ipcMain.handle("__cl:createCreative", async function (e, opts) {
  try {
    const o = opts || {};
    const actId = String(o.accountId || "").replace(/^act_/i, "");
    const token = String(o.token || "");
    const kind = String(o.kind || "");
    const mode = String(o.mode || "");
    const multiMode = String(o.multiMode || "");
    if (!actId) return { code: "FAILED", message: "缺少广告账户 ID" };
    if (!token) return { code: "FAILED", message: "缺少访问令牌" };
    if (!o.body || typeof o.body !== "object") return { code: "FAILED", message: "缺少创意内容" };
    if (kind !== "image" && kind !== "video" && kind !== "post") return { code: "FAILED", message: "未知的创意类型" };

    const b = __clBuildCreative(kind, o.body);
    if (mode === "OPT_IN" || mode === "OPT_OUT") b.degrees_of_freedom_spec = __clDof(mode);
    // 多广告主广告（Multi-advertiser ads / DHA）：
    // 字段名是 contextual_multi_ads.enroll_status，和 DOF 一样只能在创建时写入，
    // 事后 PATCH 会报 1815573 并被忽略（实测过）。
    if (multiMode === "OPT_IN" || multiMode === "OPT_OUT") b.contextual_multi_ads = { enroll_status: multiMode };

    const p = await __clGraph(
      "POST",
      "/v24.0/act_" + encodeURIComponent(actId) + "/adcreatives?access_token=" + encodeURIComponent(token),
      b,
      120000
    );
    const pj = p && p.json;
    if (p.ok && pj && pj.id) return { code: "SUCCESS", id: String(pj.id) };
    const m = (pj && pj.error && (pj.error.error_user_msg || pj.error.message))
      ? (pj.error.error_user_msg || pj.error.message)
      : (p.message || ("HTTP " + p.status));
    return { code: "FAILED", message: String(m).slice(0, 400) };
  } catch (err) {
    return { code: "FAILED", message: String((err && err.message) || err) };
  }
});

// 事后改增强（只对 OPT_OUT 有效，保留给「关闭增强」兜底 / 老创意用）
el.ipcMain.handle("__cl:setCreativeEnhance", async function (e, opts) {
  try {
    const o = opts || {};
    const ids = Array.isArray(o.ids) ? o.ids : (o.id ? [o.id] : []);
    const token = String(o.token || "");
    const mode = String(o.mode || "");
    if (!ids.length) return { code: "FAILED", message: "缺少创意 ID" };
    if (!token) return { code: "FAILED", message: "缺少访问令牌" };
    if (mode !== "OPT_OUT" && mode !== "OPT_IN") return { code: "FAILED", message: "未知的增强模式" };

    const done = [];
    const failed = [];
    const q = "?access_token=" + encodeURIComponent(token);

    for (const rawId of ids) {
      const id = String(rawId || "").trim();
      if (!id) continue;
      const g = await __clGraph("GET", "/v24.0/" + encodeURIComponent(id) + "?fields=name,degrees_of_freedom_spec" + "&access_token=" + encodeURIComponent(token), null, 60000);
      const gj = g && g.json;
      if (!g.ok || !gj || gj.error) {
        const m1 = (gj && gj.error && gj.error.message) ? gj.error.message : (g.message || ("HTTP " + g.status));
        failed.push({ id: id, message: String(m1).slice(0, 300) });
        continue;
      }
      const name = String(gj.name || "");
      const cfs = (gj.degrees_of_freedom_spec && gj.degrees_of_freedom_spec.creative_features_spec) || {};
      const keys = Object.keys(cfs);
      if (!keys.length) {
        failed.push({ id: id, message: "该创意没有可设置的增强项" });
        continue;
      }
      const spec = { creative_features_spec: {} };
      for (const k of keys) spec.creative_features_spec[k] = { enroll_status: mode };
      const body = { name: name, degrees_of_freedom_spec: spec };
      const p = await __clGraph("POST", "/v24.0/" + encodeURIComponent(id) + q, body, 60000);
      const pj = p && p.json;
      if (p.ok && pj && !pj.error && (pj.success !== false)) { done.push(id); continue; }
      const m2 = (pj && pj.error && (pj.error.error_user_msg || pj.error.message))
        ? (pj.error.error_user_msg || pj.error.message)
        : (p.message || ("HTTP " + p.status));
      failed.push({ id: id, message: String(m2).slice(0, 300) });
    }
    return { code: failed.length ? (done.length ? "PARTIAL" : "FAILED") : "SUCCESS", done: done, failed: failed };
  } catch (err) {
    return { code: "FAILED", message: String((err && err.message) || err) };
  }
});












// ==== 并发数可配置（QCONC）====
// 为什么要在这里动手：
//   index.jsc 里两个 PQueue 的并发是写死的 —— taskQueue({concurrency:3})、
//   subTaskQueue({concurrency:50})。%APPDATA%\qiliang-master\app.json 里
//   的 taskConcurrency / subTaskConcurrency 根本没被读取（实测改成 1 / 7 / 8，
//   两个队列还是 3 和 50）。做法：p-queue 构造时（node_modules\p-queue\dist\
//   index.js 里挂了一行 globalThis.__clOnQueue 回调）按构造参数认出队列，
//   再用 setter 把并发改成配置值。
const __qFile = _path.join(process.env.APPDATA || process.env.HOME || ".", "qiliang-master", "app.json");
// 默认值刻意取 index.jsc 里的硬编码值（3 / 50），保证「没配置过」时行为跟旧版
// 一模一样。只认 clConcurrency 这个新键；app.json 里原有的 taskConcurrency /
// subTaskConcurrency 是从来没被读取过的遗留字段，不能拿来做默认 —— 那里写的是 2，
// 一读就会把 subTaskQueue 从 50 拖到 2，反而更慢。
const _os = require("os");

// P58: 按本机能力算并发。返回 { task, sub, why, cpu, mem, disk }，
// why 是给界面看的一句话理由，出问题时能直接看出是哪个条件把值压下来的。
function __clAutoConc() {
  const out = { task: 3, sub: 10, why: "", cpu: {}, mem: {}, disk: null };
  try { out.cpu = { cores: Math.max(1, _os.cpus().length) }; } catch (e) { out.cpu = { cores: 4 }; }
  try {
    out.mem = {
      totalGB: Math.round((_os.totalmem() / 1073741824) * 10) / 10,
      freeGB: Math.round((_os.freemem() / 1073741824) * 10) / 10
    };
  } catch (e) { out.mem = { totalGB: 8, freeGB: 4 }; }
  try {
    const st = _fs.statfsSync(process.env.APPDATA || process.env.HOME || ".");
    out.disk = Math.round(((st.bavail * st.bsize) / 1073741824) * 10) / 10;
  } catch (e) { out.disk = null; }

  const cores = out.cpu.cores;
  const freeGB = out.mem.freeGB;

  // task 并发：同时推进多少条「建 adset + 建 ad」的链路。
  let task = Math.floor(cores / 2);
  if (task < 2) task = 2;
  let taskWhy = "CPU " + cores + " 核";
  // 每条链路峰值约 60MB，另留 1.5GB 给系统和 Electron 自己
  const byMemTask = Math.floor((freeGB - 1.5) / 0.06);
  if (byMemTask < task) { task = byMemTask; taskWhy = "可用内存仅 " + freeGB + " GB"; }
  // 磁盘紧就少开，避免日志/缓存写爆盘
  if (out.disk !== null && out.disk < 2 && task > 2) { task = 2; taskWhy = "磁盘仅剩 " + out.disk + " GB"; }
  if (task > 8) { task = 8; taskWhy = "CPU " + cores + " 核（上限 8，再高会被 Meta 限流）"; }
  if (task < 2) { task = 2; taskWhy = "保底 2"; }

  // sub 并发：单个任务内并行建 adset/ad 的数量
  let sub = cores * 4;
  if (sub < 8) sub = 8;
  let subWhy = "CPU " + cores + " 核";
  const byMemSub = Math.floor((freeGB - 1.5) / 0.02);
  if (byMemSub < sub) { sub = byMemSub; subWhy = "可用内存仅 " + freeGB + " GB"; }
  if (sub > 30) { sub = 30; subWhy = "上限 30（Meta 实测安全值）"; }
  if (sub < 4) { sub = 4; subWhy = "保底 4"; }

  out.task = task;
  out.sub = sub;
  out.why = "大任务按" + taskWhy + "；子任务按" + subWhy;
  return out;
}

const __qAuto = __clAutoConc();
const __qCfg = { taskConcurrency: __qAuto.task, subTaskConcurrency: __qAuto.sub, auto: true };
try {
  const j0 = JSON.parse(_fs.readFileSync(__qFile, "utf8"));
  const cc = j0 && j0.clConcurrency;
  // 没存过 clConcurrency -> 用自动值（新用户、升级用户都走这条）
  // 存了但 auto !== false -> 也是自动值（上次就是自动的，可能有更新的机器状态）
  // 只有 auto === false 才是用户亲手定的，一直尊重
  if (cc && cc.auto === false) {
    const t0 = Number(cc.task);
    const s0 = Number(cc.sub);
    if (t0 >= 1 && t0 <= 50) __qCfg.taskConcurrency = Math.floor(t0);
    if (s0 >= 1 && s0 <= 30) __qCfg.subTaskConcurrency = Math.floor(s0);
    else if (s0 > 30) __qCfg.subTaskConcurrency = 30;
    __qCfg.auto = false;
  }
} catch (e) {}

const __qList = [];
globalThis.__clOnQueue = function (inst, options) {
  try {
    const c = options && Number(options.concurrency);
    if (c === 3) {
      __qList.push({ kind: "task", inst: inst });
      setImmediate(function () { try { inst.concurrency = __qCfg.taskConcurrency; } catch (e) {} });
    } else if (c >= 40) {
      __qList.push({ kind: "sub", inst: inst });
      setImmediate(function () { try { inst.concurrency = __qCfg.subTaskConcurrency; } catch (e) {} });
    }
  } catch (e) {}
};

// ===== P34: 带 token 的素材上传，不依赖 sdk.init 的全局状态 =====
el.ipcMain.handle("__cl:uploadImageTok", async function (e, o) {
  const acc = String((o && o.accountId) || "").trim().replace(/^act_/, "");
  const tk = String((o && o.token) || "");
  const fp = String((o && o.filePath) || "");
  if (!acc) return { ok: false, message: "缺少广告账户ID" };
  if (!tk) return { ok: false, message: "缺少访问令牌" };
  if (!fp) return { ok: false, message: "缺少文件路径" };
  let buf;
  try { buf = _fs.readFileSync(fp); } catch (err) { return { ok: false, message: "读取文件失败：" + String((err && err.message) || err) }; }
  let name = "image";
  try { name = _path.basename(fp) || "image"; } catch (e0) { name = "image"; }
  let m;
  try { const f = {}; f.access_token = tk; f[name] = { __file: true, name: name, buf: buf }; m = __clMultipart(f); } catch (err) { return { ok: false, message: "构造请求失败：" + String((err && err.message) || err) }; }
  const r = await __clGraphPost("act_" + acc + "/adimages", m.body, m.boundary);
  if (!r || !r.ok) return { ok: false, message: (r && r.message) || "上传失败", raw: (r && r.raw) || null };
  const body = r.body || {};
  let hash = "";
  try {
    const imgs = body.images || {};
    const keys = Object.keys(imgs);
    if (keys.length) hash = String((imgs[keys[0]] || {}).hash || "");
    if (!hash && body.hash) hash = String(body.hash);
  } catch (e1) {}
  if (!hash) return { ok: false, message: "上传返回里没有 image hash", raw: r.raw };
  return { ok: true, hash: hash };
});

el.ipcMain.handle("__cl:getVideoThumbTok", async function (e, o) {
  const vid = String((o && o.videoId) || "").trim();
  const tk = String((o && o.token) || "");
  if (!vid) return { ok: false, message: "缺少视频ID" };
  if (!tk) return { ok: false, message: "缺少访问令牌" };
  const pathStr = encodeURIComponent(vid) + "?fields=picture&access_token=" + encodeURIComponent(tk);
  const url = "https://graph.facebook.com/v24.0/" + pathStr;
  return await new Promise(function (resolve) {
    let req;
    try {
      req = _https.request(url, { method: "GET", timeout: 30000 }, function (res) {
        let b = "";
        res.setEncoding("utf8");
        res.on("data", function (c) { b += c; });
        res.on("end", function () {
          let j = null;
          try { j = JSON.parse(b); } catch (e2) {}
          if (!j) return resolve({ ok: false, status: res.statusCode, message: "返回不是 JSON", raw: String(b).slice(0, 300) });
          if (j.error) return resolve({ ok: false, status: res.statusCode, message: String(j.error.message || "请求失败"), code: j.error.code || null });
          resolve({ ok: true, status: res.statusCode, picture: j.picture ? String(j.picture) : "" });
        });
      });
    } catch (err) { return resolve({ ok: false, message: String((err && err.message) || err) }); }
    req.on("timeout", function () { req.destroy(new Error("取缩略图超时")); });
    req.on("error", function (err) { resolve({ ok: false, message: String((err && err.message) || err) }); });
    req.end();
  });
});
// ===== /P34 =====

el.ipcMain.handle("__cl:getConc", function () {
  return {
    task: __qCfg.taskConcurrency,
    sub: __qCfg.subTaskConcurrency,
    auto: !!__qCfg.auto,
    autoTask: __qAuto.task,
    autoSub: __qAuto.sub,
    why: __qAuto.why,
    live: __qList.map(function (x) { return { kind: x.kind, c: x.inst.concurrency, pending: x.inst.pending, size: x.inst.size }; })
  };
});

// P58: 单独问一次本机能力算出来的值，界面上的「自动」按钮用它。
// 每次重新算，内存占用是实时变化的。
el.ipcMain.handle("__cl:getAutoConc", function () {
  const a = __clAutoConc();
  return { ok: true, task: a.task, sub: a.sub, why: a.why, cpu: a.cpu, mem: a.mem, disk: a.disk };
});

el.ipcMain.handle("__cl:setConc", function (e, o) {
  const t = Math.max(1, Math.min(50, Math.floor(Number(o && o.task) || __qCfg.taskConcurrency)));
  const u = Math.max(1, Math.min(30, Math.floor(Number(o && o.sub) || __qCfg.subTaskConcurrency)));
  // auto=true 表示这次是「按本机自动」，下次启动仍然自动算；否则是用户手定的
  const asAuto = !!(o && o.auto);
  __qCfg.taskConcurrency = t;
  __qCfg.subTaskConcurrency = u;
  __qCfg.auto = asAuto;
  let wrote = false;
  try {
    let j = {};
    try { j = JSON.parse(_fs.readFileSync(__qFile, "utf8")) || {}; } catch (e0) {}
    // 写新键 clConcurrency；遗留的 taskConcurrency / subTaskConcurrency 原样留着不动
    j.clConcurrency = { task: t, sub: u, auto: asAuto };
    if (j.updateEnabled === undefined) j.updateEnabled = false;
    _fs.writeFileSync(__qFile, JSON.stringify(j, null, 2), "utf8");
    wrote = true;
  } catch (e) {}
  for (const x of __qList) {
    try { x.inst.concurrency = x.kind === "task" ? t : u; } catch (e) {}
  }
  return { ok: wrote, task: t, sub: u, auto: asAuto };
});
// ==== 本地多账户库（P44）====
// 为什么：登录体系已删（P26），但「添加账户」还在打平台接口
// POST /facebook-accounts/add，它校验 localStorage.accessToken，必然报
// 「添加失败：未携带身份认证令牌」。改成：前端从粘贴的回跳链接里抠出
// access_token，主进程用 Graph /me 验一下，通过就写本地账户库。
// 为什么不复用 config.json 的 facebook.account：那里只放得下单个账户对象，
// 多账户要自己维护数组，所以另起 cl-accounts.json。
const __acFile = _path.join(process.env.APPDATA || process.env.HOME || ".", "qiliang-master", "cl-accounts.json");

function __acRead() {
  let list = [];
  try {
    const j = JSON.parse(_fs.readFileSync(__acFile, "utf8"));
    if (j && Array.isArray(j.accounts)) list = j.accounts;
    if (j && typeof j.defaultId === "number") __acDefaultId = j.defaultId;
  } catch (e) {}
  if (!list.length) {
    // 首次运行：把 config.json 里那个单账户迁移过来，不然老用户看不到自己的号
    try {
      const c = JSON.parse(_fs.readFileSync(_path.join(process.env.APPDATA || process.env.HOME || ".", "qiliang-master", "config.json"), "utf8"));
      const a = c && c.facebook && c.facebook.account;
      if (a && a.accountId && a.accessToken) {
        list = [Object.assign({}, a, { id: Number(a.id) || 1 })];
        __acDefaultId = list[0].id;
      }
    } catch (e) {}
  }
  return list;
}

let __acDefaultId = null;

function __acWrite(list, defaultId) {
  const out = { accounts: list.map(function (a) {
    const c = Object.assign({}, a, { accessToken: String(a.accessToken || "") });
    delete c.isDefault;
    return c;
  }), defaultId: defaultId === null || typeof defaultId === "undefined" ? null : Number(defaultId) };
  try {
    _fs.mkdirSync(_path.dirname(__acFile), { recursive: true });
    _fs.writeFileSync(__acFile, JSON.stringify(out, null, 2), "utf8");
    return true;
  } catch (e) { return false; }
}

function __acPublic(list, defaultId) {
  return {
    accounts: list.map(function (a) { return Object.assign({}, a, { isDefault: Number(a.id) === Number(defaultId) }); }),
    defaultId: defaultId === null || typeof defaultId === "undefined" ? null : Number(defaultId)
  };
}

function __acNextId(list) {
  let m = 0;
  for (const a of list) m = Math.max(m, Number(a.id) || 0);
  return m + 1;
}

el.ipcMain.handle("__cl:listAccounts", function () {
  const list = __acRead();
  let def = __acDefaultId;
  if (!list.length) def = null;
  if (def !== null && !list.some(function (a) { return Number(a.id) === Number(def); })) def = list.length ? list[0].id : null;
  return __acPublic(list, def);
});

el.ipcMain.handle("__cl:addAccount", function (e, o) {
  const acc = (o && o.account) || {};
  if (!acc.accountId || !acc.accessToken) return { ok: false, message: "缺少 act 编号或 token" };
  const list = __acRead();
  let def = __acDefaultId;
  const hit = list.findIndex(function (a) { return String(a.accountId) === String(acc.accountId); });
  const now = Date.now();
  if (hit >= 0) {
    list[hit] = Object.assign({}, list[hit], acc, { id: list[hit].id, updatedAt: now });
  } else {
    list.push(Object.assign({}, acc, { id: __acNextId(list), createdAt: now, updatedAt: now, deletedAt: null }));
  }
  if (def === null || typeof def === "undefined") def = (hit >= 0 ? list[hit] : list[list.length - 1]).id;
  const ok = __acWrite(list, def);
  return { ok: ok, account: hit >= 0 ? list[hit] : list[list.length - 1], list: __acPublic(list, def) };
});

el.ipcMain.handle("__cl:removeAccount", function (e, o) {
  const id = Number(o && o.id);
  let list = __acRead().filter(function (a) { return Number(a.id) !== id; });
  let def = __acDefaultId;
  if (Number(def) === id) def = list.length ? list[0].id : null;
  const ok = __acWrite(list, def);
  return { ok: ok, list: __acPublic(list, def) };
});

el.ipcMain.handle("__cl:setDefaultAccount", function (e, o) {
  const id = Number(o && o.id);
  const list = __acRead();
  if (!list.some(function (a) { return Number(a.id) === id; })) return { ok: false, message: "账户不存在" };
  const ok = __acWrite(list, id);
  return { ok: ok, list: __acPublic(list, id) };
});

el.ipcMain.handle("__cl:updateAccount", function (e, o) {
  const id = Number(o && o.id);
  const patch = (o && o.patch) || {};
  const list = __acRead();
  const i = list.findIndex(function (a) { return Number(a.id) === id; });
  if (i < 0) return { ok: false, message: "账户不存在" };
  const w = Object.assign({}, patch);
  delete w.id;
  delete w.accessToken;
  delete w.accountId;
  list[i] = Object.assign({}, list[i], w, { updatedAt: Date.now() });
  const ok = __acWrite(list, __acDefaultId);
  return { ok: ok, account: list[i], list: __acPublic(list, __acDefaultId) };
});
// ==== /本地多账户库（P44）====

// ==== 帖子主页反查（P51）====
// 纯帖子号没法直接问 Meta 要所属主页（裸 id 会撞 (#12) singular statuses API is deprecated）。
// 复合 id 是合法对象，但用 user token 查会撞 (#10) pages_read_engagement——
// 必须换成"每个候选主页自己的 page token"去问，才解得开。
const __ppCache = new Map();
const __ppPages = { list: null, at: 0 };

function __clPageList(token, cb) {
  const now = Date.now();
  if (__ppPages.list && now - __ppPages.at < 600000) return cb(__ppPages.list);
  __clGraph("GET", "/me/accounts?fields=id,name,access_token&limit=100&access_token=" + encodeURIComponent(token), null, 20000).then(function (r) {
    let arr = [];
    try {
      if (r && r.ok && r.json && Array.isArray(r.json.data)) {
        arr = r.json.data.map(function (p) {
          return { id: String(p.id), name: String(p.name || ""), token: String(p.access_token || "") };
        });
      }
    } catch (e) {}
    if (arr.length) { __ppPages.list = arr; __ppPages.at = now; }
    cb(arr);
  });
}

el.ipcMain.handle("__cl:resolvePostPage", function (e, opts) {
  return new Promise(function (resolve) {
    let postId = "";
    let token = "";
    try {
      postId = String((opts && opts.postId) || "").trim().replace(/^.*_/, "");
      token = String((opts && opts.token) || "");
    } catch (err) {}
    if (!/^\d{5,}$/.test(postId)) return resolve({ ok: false, message: "帖子号格式不对" });
    if (!token) return resolve({ ok: false, message: "没有可用的 access_token" });
    if (__ppCache.has(postId)) return resolve(__ppCache.get(postId));

    __clPageList(token, function (pages) {
      if (!pages.length) return resolve({ ok: false, message: "这个账户下没有可用的公共主页" });
      let i = 0;
      const tried = [];
      const step = function () {
        if (i >= pages.length) {
          return resolve({ ok: false, message: "在账户名下 " + pages.length + " 个主页里都没找到这个帖子", tried: tried });
        }
        const pg = pages[i++];
        const pid = pg.id + "_" + postId;
        const ptk = pg.token || token;
        __clGraph("GET", "/" + pid + "?fields=id,from&access_token=" + encodeURIComponent(ptk), null, 15000).then(function (r) {
          let hit = null;
          try {
            if (r && r.ok && r.json && r.json.id) {
              const f = r.json.from || null;
              hit = { pageId: (f && f.id) ? String(f.id) : pg.id, pageName: (f && f.name) ? String(f.name) : pg.name, postId: pid };
            }
          } catch (err) {}
          if (hit) {
            const out = { ok: true, pageId: hit.pageId, pageName: hit.pageName, postId: hit.postId };
            __ppCache.set(postId, out);
            return resolve(out);
          }
          tried.push(pg.id);
          setImmediate(step);
        });
      };
      step();
    });
  });
});
// ==== /帖子主页反查 =====


// ============================================================
// P54: 同一次点击切出的多个系列 / 多个分段 → 任务列表显示成一条
//
// 原生 tasks.addTask 一次只能描述「一组创意 × N 个广告组」，按序分配时
// 1-40 组归创意 A、41-80 归创意 B，天生就是多次调用、多条任务记录。
// jsc 不可改，所以执行侧仍是多条；这里做的是给每条原生记录挂上
// 「它属于哪次点击、哪个系列、哪一段、覆盖哪些组」，让界面能可靠地折成一行。
//
// 关联键用 sender.id + batchId（batchId 是渲染层每次点击生成的 UUID）：
//   - 不按名字猜：同名两次提交是两行
//   - 不按时间窗猜：跑超过半小时也不会拆开
//   - 按窗口隔离：主窗和分身同时提交同名系列不会串
//
// 拦截方式是包一层 el.ipcMain.handle，在 jsc 注册 listener 之前生效，
// 每次仍调用原 listener 一次，不改 jsc、不碰 TaskManager 内部记录。
// ============================================================
const __cl61Batches = new Map();
const __cl61TaskMeta = new Map();
const __cl61Handle = el.ipcMain.handle.bind(el.ipcMain);
let __cl61NativeAdd = null;
let __cl61NativeList = null;
let __cl61Seq = 0;

function __cl61Summary(b) {
  let seriesDone = 0;
  for (const sr of b.series.values()) {
    if (sr.submitted.size >= sr.expected) seriesDone += 1;
  }
  return {
    key: b.key,
    accountId: b.accountId,
    name: b.name,
    seriesExpected: b.seriesExpected,
    seriesSeen: b.series.size,
    seriesDone: seriesDone,
    plannedGroups: b.plannedGroups,
    state: b.state,
    message: b.message
  };
}

function __cl61Drop(b) {
  for (const id of Array.from(__cl61TaskMeta.keys())) {
    if (__cl61TaskMeta.get(id).key === b.key) __cl61TaskMeta.delete(id);
  }
  __cl61Batches.delete(b.key);
}

el.ipcMain.handle = function (channel, listener) {
  if (channel === "tasks:addTask") {
    __cl61NativeAdd = listener;
    return __cl61Handle(channel, listener);
  }
  if (channel === "tasks:listTask") {
    __cl61NativeList = listener;
    return __cl61Handle(channel, async function (event) {
      const rows = await listener(event);
      if (!Array.isArray(rows)) return rows;
      const out = new Array(rows.length);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const m = row && __cl61TaskMeta.get(String(row.id));
        const b = m && __cl61Batches.get(m.key);
        if (!b) { out[i] = row; continue; }
        out[i] = Object.assign({}, row, {
          __cl61: Object.assign({}, __cl61Summary(b), {
            seriesIndex: m.si, segIndex: m.seg, from: m.from, to: m.to
          })
        });
      }
      return out;
    });
  }
  if (channel === "tasks:clearTask") {
    return __cl61Handle(channel, async function (event) {
      const result = await listener(event);
      try {
        if (__cl61NativeList) {
          const rows = (await __cl61NativeList(event)) || [];
          const live = new Set();
          for (const row of rows) live.add(String(row && row.id));
          for (const id of Array.from(__cl61TaskMeta.keys())) {
            if (!live.has(id)) __cl61TaskMeta.delete(id);
          }
          const used = new Set();
          for (const m of __cl61TaskMeta.values()) used.add(m.key);
          for (const b of Array.from(__cl61Batches.values())) {
            if (b.state !== "open" && !used.has(b.key)) __cl61Batches.delete(b.key);
          }
        }
      } catch (e0) {}
      return result;
    });
  }
  return __cl61Handle(channel, listener);
};

__cl61Handle("__cl:taskSeries61", async function (event, input) {
  const o = input || {};
  const sid = event && event.sender ? event.sender.id : 0;

  if (o.op === "begin") {
    const bid = String(o.batchId || "");
    if (!/^[A-Za-z0-9-]{16,80}$/.test(bid)) throw new Error("批次号格式异常");
    if (!Number.isSafeInteger(o.seriesExpected) || o.seriesExpected < 1 || o.seriesExpected > 200) {
      throw new Error("系列数异常");
    }
    if (!Number.isSafeInteger(o.plannedGroups) || o.plannedGroups < 1) throw new Error("组数异常");
    const accId = String(o.accountId || "").trim();
    if (!accId) throw new Error("缺少广告账户ID");
    const key = sid + ":" + bid;
    if (__cl61Batches.has(key)) {
      return __cl61Summary(__cl61Batches.get(key));
    }
    const b = {
      key: key,
      owner: sid,
      accountId: accId,
      name: String(o.name || ""),
      seriesExpected: o.seriesExpected,
      plannedGroups: o.plannedGroups,
      series: new Map(),
      state: "open",
      message: ""
    };
    __cl61Batches.set(key, b);
    __cl61Seq += 1;
    if (__cl61Seq % 16 === 1) {
      // 只清丢掉已结束且没有任务挂靠的旧批次，避免长期运行越攒越多。
      const used = new Set();
      for (const m of __cl61TaskMeta.values()) used.add(m.key);
      for (const old of Array.from(__cl61Batches.values())) {
        if (old.state !== "open" && !used.has(old.key)) __cl61Batches.delete(old.key);
      }
    }
    try {
      event.sender.once("destroyed", function () {
        for (const cur of __cl61Batches.values()) {
          if (cur.owner === sid && cur.state === "open") {
            cur.state = "stopped";
            cur.message = "提交窗口已关闭";
          }
        }
      });
    } catch (e1) {}
    return __cl61Summary(b);
  }

  const key2 = String(o.key || "");
  const b2 = __cl61Batches.get(key2);
  if (!b2) throw new Error("批次登记不存在（可能已被清空或程序重启）");
  if (b2.owner !== sid) throw new Error("批次登记不属于当前窗口");

  if (o.op === "series") {
    if (!Number.isSafeInteger(o.seriesIndex) || o.seriesIndex < 0 || o.seriesIndex >= b2.seriesExpected) {
      throw new Error("系列序号越界");
    }
    if (!Number.isSafeInteger(o.expected) || o.expected < 1 || o.expected > 1000) throw new Error("段数异常");
    let sr = b2.series.get(o.seriesIndex);
    if (!sr) {
      sr = { expected: o.expected, reserved: new Set(), submitted: new Set() };
      b2.series.set(o.seriesIndex, sr);
    } else if (sr.expected !== o.expected) {
      throw new Error("同一系列的段数前后不一致");
    }
    return __cl61Summary(b2);
  }

  if (o.op === "end") {
    const allOk = b2.series.size === b2.seriesExpected && (function () {
      for (const sr of b2.series.values()) if (sr.submitted.size !== sr.expected) return false;
      return true;
    })();
    b2.state = (o.ok && allOk) ? "closed" : "stopped";
    b2.message = String(o.message || "");
    return __cl61Summary(b2);
  }

  if (o.op !== "submit") throw new Error("未知操作");
  if (b2.state !== "open") throw new Error("该批次已结束提交，不再接受新分段");
  if (typeof __cl61NativeAdd !== "function") throw new Error("原生 addTask 尚未就绪，本次未提交任何广告组");

  const sr2 = b2.series.get(o.seriesIndex);
  if (!sr2) throw new Error("该系列尚未登记");
  if (!Number.isSafeInteger(o.segIndex) || o.segIndex < 0 || o.segIndex >= sr2.expected) {
    throw new Error("分段序号越界");
  }
  if (!Number.isSafeInteger(o.from) || !Number.isSafeInteger(o.to) || o.from < 1 || o.to < o.from) {
    throw new Error("分段组区间异常");
  }
  const a = o.args;
  if (!Array.isArray(a) || a.length !== 7) throw new Error("addTask 参数异常");
  const creativeIds = a[0];
  const values = a[1];
  if (!Array.isArray(creativeIds) || !creativeIds.length) throw new Error("创意列表为空");
  if (!values || String(values.accountId || "").trim() !== b2.accountId) throw new Error("分段账户与本批次不一致");
  if (Number(values.adsetCount) !== o.to - o.from + 1) throw new Error("分段组数与 adsetCount 不一致");
  if (sr2.reserved.has(o.segIndex)) throw new Error("该分段已提交过");

  // 一旦调用过原生入口，结果未知也不再放行同一段——宁可在任务列表核对，不重复建对象。
  sr2.reserved.add(o.segIndex);
  try {
    const task = await __cl61NativeAdd(event, creativeIds, values, a[2], a[3], a[4], a[5], a[6]);
    if (!task || typeof task.id !== "string" || !task.id) {
      throw new Error("入队结果缺少任务 ID，请到任务列表核对");
    }
    __cl61TaskMeta.set(task.id, {
      key: b2.key, si: o.seriesIndex, seg: o.segIndex, from: o.from, to: o.to
    });
    sr2.submitted.add(o.segIndex);
    return Object.assign({}, task, { __cl61Key: b2.key });
  } catch (err) {
    b2.state = "stopped";
    b2.message = String((err && err.message) || err);
    throw err;
  }
});
// ===== /P54 =====

require("./index.jsc");
